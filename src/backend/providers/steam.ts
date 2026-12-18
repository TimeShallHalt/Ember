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
import { isAppId, scanSteamGames, type SteamInstall } from './steamLibrary'
import { steamDetail } from './steamMetadata'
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
const ownedGame = z.object({
  appid: z.number().int().positive().max(0xffffffff),
  name: z.string().optional(),
  playtime_forever: z.number().nonnegative().optional(),
  rtime_last_played: z.number().nonnegative().optional()
})
type OwnedGame = z.infer<typeof ownedGame>
const profileSchema = z.object({
  steamId: z.string().regex(/^\d{17}$/),
  lastSync: z.number().optional(),
  games: z.array(ownedGame)
})
type Profile = z.infer<typeof profileSchema>
const apiResponse = z.object({
  response: z.object({
    game_count: z.number().int().nonnegative().optional(),
    games: z.array(ownedGame).optional()
  })
})

async function loadProfile(): Promise<Profile | undefined> {
  const saved = profileSchema.safeParse(await readData(profileFile))
  return saved.success ? saved.data : undefined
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
  const result = await fetch(url, {
    headers: { 'x-webapi-key': key },
    redirect: 'error',
    signal: AbortSignal.timeout(10000)
  })
  if (!result.ok)
    throw new Error('Steam library sync failed. Check your Web API key.')
  const { response } = apiResponse.parse(await result.json())
  if (!response.games && response.game_count !== 0) {
    throw new Error(
      'Set your Steam profile and game details to public to sync your library.'
    )
  }
  return response.games ?? []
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
  const capabilities = new Set<Capability>(['library', 'launch', 'search'])
  let index: ReturnType<typeof mergeLibrary> | undefined
  let generation = 0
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
    const [profile, local] = await Promise.all([
      loadProfile(),
      scanSteamGames()
    ])
    const key = profile && sync ? await readSteamKey() : undefined
    if (profile && key && active === generation) {
      try {
        profile.games = await ownedGames(profile.steamId, key)
        profile.lastSync = Date.now()
        await serialize(() =>
          active === generation
            ? saveData(profileFile, profile)
            : Promise.resolve()
        )
      } catch (error) {
        if (!profile.lastSync) throw error
      }
    }
    // A completed request from a previous login must not repopulate an account.
    if (active !== generation) return mergeLibrary([], local)
    index = mergeLibrary(profile?.games || [], local)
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
        if (active !== generation) throw new Error('Steam sign-in cancelled.')
        const profile = await loadProfile()
        if (profile?.steamId !== steamId) {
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
      const db = await cached()
      signal?.throwIfAborted()
      const term = query.trim().toLowerCase()
      const start = Math.max(0, page - 1) * 50
      return [...db.games.values()]
        .filter((game) => game.title.toLowerCase().includes(term))
        .slice(start, start + 50)
    },
    async getLibraryEntry(id) {
      return (await cached()).entries.get(id)
    },
    async getDetail(id) {
      const game = (await cached()).games.get(id)
      if (!game)
        throw new Error('This game is missing from your Steam library.')
      return steamDetail(game)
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
