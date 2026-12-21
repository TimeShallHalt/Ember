import { shell } from 'electron'
import { z } from 'zod'
import type {
  Account,
  Capability,
  GameSummary,
  LibraryEntry
} from 'common/types/ember'
import type { Provider } from './types'
import { signInToSteam } from './steamAuth'
import { SteamSyncError } from './steamErrors'
import { isAppId, scanSteamGames, type SteamInstall } from './steamLibrary'
import { steamDetail } from './steamMetadata'
import {
  steamStoreCatalog,
  steamStoreDetail,
  steamStoreSearch
} from './steamStore'
import {
  forgetData,
  readData,
  readSteamKey,
  saveData,
  saveSteamKey
} from './steamStorage'

export {
  getSteamLibraryFolders,
  rememberSteamFolder,
  scanSteamGames
} from './steamLibrary'
export { hasSteamKey, saveSteamKey } from './steamStorage'

const profileFile = 'account.json'
const optionalCount = z
  .number()
  .int()
  .nonnegative()
  .max(0xffffffff)
  .optional()
  .catch(undefined)
const ownedGame = z.object({
  appid: z.number().int().positive().max(0xffffffff),
  name: z.string().trim().min(1).optional().catch(undefined),
  playtime_forever: optionalCount,
  rtime_last_played: optionalCount
})
type OwnedGame = z.infer<typeof ownedGame>

function readGames(rows: unknown[]): OwnedGame[] {
  const games = new Map<number, OwnedGame>()
  for (const row of rows) {
    const parsed = ownedGame.safeParse(row)
    if (parsed.success) games.set(parsed.data.appid, parsed.data)
  }
  return [...games.values()]
}

const profileSchema = z.object({
  steamId: z.string().regex(/^\d{17}$/),
  lastSync: z.number().nonnegative().optional().catch(undefined),
  games: z.array(z.unknown()).transform(readGames)
})
type Profile = z.infer<typeof profileSchema>
const apiResponse = z.object({
  response: z.object({
    game_count: z.number().int().nonnegative().optional(),
    games: z.array(z.unknown()).optional()
  })
})

async function loadProfile(): Promise<Profile | undefined> {
  const saved = profileSchema.safeParse(await readData(profileFile))
  return saved.success ? saved.data : undefined
}

function parseLibrary(data: unknown): OwnedGame[] {
  const parsed = apiResponse.safeParse(data)
  if (!parsed.success) throw new SteamSyncError('malformed')
  const { games, game_count: count } = parsed.data.response
  if (!games && count === undefined) throw new SteamSyncError('private')

  // The app ID establishes ownership. Discard malformed optional metadata
  // without letting an incomplete list replace a previously verified cache.
  const rows = games ?? []
  const complete = readGames(rows)
  if (
    complete.length !== (count ?? rows.length) ||
    (!complete.length && (count !== 0 || rows.length > 0))
  )
    throw new SteamSyncError('malformed')
  return complete
}

async function ownedGames(steamId: string, key: string) {
  const url = new URL(
    'https://api.steampowered.com/IPlayerService/GetOwnedGames/v1/'
  )
  url.search = new URLSearchParams({
    steamid: steamId,
    include_appinfo: '1',
    include_played_free_games: '1'
  }).toString()
  const signal = AbortSignal.timeout(10000)
  try {
    const result = await fetch(url, {
      headers: { 'x-webapi-key': key },
      redirect: 'error',
      credentials: 'omit',
      signal
    })
    if (!result.ok) {
      void result.body?.cancel().catch(() => undefined)
      if (result.status === 401 || result.status === 403)
        throw new SteamSyncError('key')
      if (result.status === 429) throw new SteamSyncError('rate')
      if (result.status === 408 || result.status === 504)
        throw new SteamSyncError('timeout')
      throw new SteamSyncError('unavailable')
    }
    return parseLibrary(await result.json())
  } catch (error) {
    if (error instanceof SteamSyncError) throw error
    // Fetch errors can come from a different JavaScript realm.
    const name =
      error && typeof error === 'object' && 'name' in error
        ? error.name
        : undefined
    if (signal.aborted || name === 'TimeoutError' || name === 'AbortError')
      throw new SteamSyncError('timeout')
    if (name === 'SyntaxError') throw new SteamSyncError('malformed')
    throw new SteamSyncError('offline')
  }
}

function mergeLibrary(owned: OwnedGame[], local: SteamInstall[]) {
  const games = new Map<string, GameSummary>()
  const entries = new Map<string, LibraryEntry>()
  const remote = new Map(owned.map((game) => [String(game.appid), game]))
  const installed = new Map(local.map((entry) => [entry.gameId, entry]))
  for (const id of new Set([...remote.keys(), ...installed.keys()])) {
    const record = remote.get(id)
    const install = installed.get(id)
    const base =
      'https://shared.akamai.steamstatic.com/store_item_assets/steam/apps/' + id
    const lastPlayed =
      Math.max(
        install?.lastPlayed || 0,
        (record?.rtime_last_played || 0) * 1000
      ) || undefined
    const playtimeMinutes = record?.playtime_forever || 0
    games.set(id, {
      id,
      provider: 'steam',
      title: record?.name || install?.title || 'Steam ' + id,
      tags: [],
      owned: Boolean(record),
      installed: Boolean(install),
      coverUrl: base + '/library_600x900.jpg',
      capsuleUrl: base + '/capsule_616x353.jpg',
      heroUrl: base + '/library_hero.jpg',
      lastPlayed,
      playtimeMinutes,
      sizeBytes: install?.sizeOnDisk
    })
    entries.set(id, {
      gameId: id,
      provider: 'steam',
      installed: Boolean(install),
      sizeOnDisk: install?.sizeOnDisk,
      installPath: install?.installPath,
      lastPlayed,
      playtimeMinutes,
      favorite: false,
      collections: [],
      updateAvailable: false
    })
  }
  return { games, entries }
}

function unsupported(): never {
  throw new Error('Manage Steam installations in the Steam client.')
}

/** This provider never starts a game executable or modifies the Steam library. */
export function createSteamProvider(): Provider {
  const capabilities = new Set<Capability>([
    'library',
    'launch',
    'search',
    'store'
  ])
  let index: ReturnType<typeof mergeLibrary> | undefined
  let generation = 0
  let latestSync = 0
  let mutation = Promise.resolve()
  function serialize(job: () => Promise<void>) {
    const pending = mutation.then(job)
    mutation = pending.catch(() => undefined)
    return pending
  }

  async function refreshAccount(): Promise<Account> {
    const profile = await loadProfile()
    return {
      provider: 'steam',
      providerName: 'Steam',
      capabilities: [...capabilities],
      connected: Boolean(profile),
      displayName: profile?.steamId,
      lastSync: profile?.lastSync
    }
  }

  async function library(sync: boolean) {
    const active = generation
    const request = sync ? ++latestSync : latestSync
    const previous = index
    const current = () => active === generation && request === latestSync
    // In particular, a read started during disconnect must wait for deletion.
    await mutation
    const [profile, local] = await Promise.all([
      loadProfile(),
      scanSteamGames()
    ])
    let games = profile?.games ?? []
    if (profile && sync && current()) {
      try {
        const key = await readSteamKey()
        if (key && current()) {
          const fresh = await ownedGames(profile.steamId, key)
          await serialize(async () => {
            if (!current()) return
            await saveData(profileFile, {
              steamId: profile.steamId,
              games: fresh,
              lastSync: Date.now()
            })
          })
          if (current()) games = fresh
        }
      } catch (error) {
        if (current()) {
          index = mergeLibrary(profile.games, local)
          throw error instanceof SteamSyncError
            ? error
            : new SteamSyncError('storage')
        }
      }
    }
    // A completed request from a previous login must not repopulate an account.
    if (active !== generation) return mergeLibrary([], local)
    if (!current() || (!sync && previous !== index))
      return index ?? mergeLibrary(games, local)
    index = mergeLibrary(games, local)
    return index
  }
  const cached = () => index || library(false)
  return {
    id: 'steam',
    displayName: 'Steam',
    capabilities,
    refreshAccount,
    async authenticate() {
      const active = ++generation
      const steamId = await signInToSteam()
      await serialize(async () => {
        const profile = await loadProfile()
        if (active !== generation) throw new Error('Steam sign-in cancelled.')
        if (profile?.steamId !== steamId) {
          // Invalidate any sync that began while the sign-in window was open.
          generation++
          if (profile) await saveSteamKey('')
          await saveData(profileFile, { steamId, games: [] })
          index = undefined
        }
      })
      return refreshAccount()
    },
    disconnect() {
      generation++
      index = undefined
      return serialize(async () => {
        await Promise.all([forgetData(profileFile), saveSteamKey('')])
        index = undefined
      })
    },
    async listLibrary() {
      return [...(await library(true)).games.values()]
    },
    async listCachedLibrary() {
      return [...(await library(false)).games.values()]
    },
    async listEntries() {
      return [...(await cached()).entries.values()]
    },
    async search(query, page = 1, signal) {
      signal?.throwIfAborted()
      const term = query.trim()
      if (!term) return page > 1 ? [] : steamStoreCatalog()
      const db = await cached()
      const lower = term.toLowerCase()
      const local = [...db.games.values()]
        .filter((game) => game.title.toLowerCase().includes(lower))
        .slice(0, 50)
      try {
        const results = await steamStoreSearch(term, page, signal)
        const mapped = results.map((game) => {
          const saved = db.games.get(game.id)
          return saved
            ? { ...game, owned: saved.owned, installed: saved.installed }
            : game
        })
        if (page > 1) return mapped
        const ids = new Set(mapped.map((game) => game.id))
        return [...mapped, ...local.filter((game) => !ids.has(game.id))]
      } catch (error) {
        if (page === 1 && local.length) return local
        throw error
      }
    },
    async getLibraryEntry(id) {
      return (await cached()).entries.get(id)
    },
    async getDetail(id) {
      const game = (await cached()).games.get(id)
      if (game) return steamDetail(game)
      if (!isAppId(id))
        throw new Error('This game is missing from your Steam library.')
      return steamStoreDetail(id)
    },
    async buy(id) {
      if (!isAppId(id)) throw new Error('Invalid Steam game ID.')
      await shell.openExternal('https://store.steampowered.com/app/' + id + '/')
    },
    async launch(id) {
      if (!isAppId(id) || !(await cached()).entries.get(id)?.installed) {
        throw new Error('This Steam game is not installed.')
      }
      await shell.openExternal('steam://rungameid/' + id)
      // Protocol dispatch supplies no process ID or exit event.
      return 0
    },
    install: unsupported,
    update: unsupported,
    uninstall: unsupported
  }
}
