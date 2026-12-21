import { shell } from 'electron'
import type {
  Account,
  Capability,
  GameDetail,
  GameSummary,
  LibraryEntry,
  PriceInfo
} from 'common/types/ember'
import type { InstallEvent, Provider } from './types'
import { provisionManifest, readProvisioned } from './manifestStore'
import { isAppId, scanSteamGames, type SteamInstall } from './steamLibrary'
import {
  steamStoreCatalog,
  steamStoreDetail,
  steamStoreSearch
} from './steamStore'

export { getSteamLibraryFolders, rememberSteamFolder } from './steamLibrary'

const freePrice: PriceInfo = {
  currency: 'USD',
  finalCents: 0,
  originalCents: 0,
  discountPercent: 0,
  available: true
}

function unsupported(): never {
  throw new Error('Manage installations in the Steam client.')
}

function assetBase(id: string) {
  return (
    'https://shared.akamai.steamstatic.com/store_item_assets/steam/apps/' + id
  )
}

function freeSummary(game: GameSummary): GameSummary {
  return {
    ...game,
    provider: 'manifests',
    owned: false,
    installed: false,
    price: { ...freePrice }
  }
}

/**
 * Public storefront backed by Steam manifest provisioning. It owns no account
 * and never downloads game files; Steam's own client installs and launches
 * from the Lua unlock files this provider writes into SteamTools.
 */
export function createSteamManifestsProvider(): Provider {
  const capabilities = new Set<Capability>([
    'library',
    'store',
    'search',
    'install',
    'launch'
  ])
  let generation = 0

  const account = (): Promise<Account> =>
    Promise.resolve({
      provider: 'manifests',
      providerName: 'Manifests',
      capabilities: [...capabilities],
      connected: true,
      disconnectable: false
    })

  type Library = {
    games: Map<string, GameSummary>
    entries: Map<string, LibraryEntry>
  }

  async function loadLibrary(): Promise<Library> {
    const provisioned = await readProvisioned()
    let installs: SteamInstall[] = []
    try {
      installs = await scanSteamGames()
    } catch {
      // Without a readable Steam library provisioned games stay uninstalled.
    }
    const installed = new Map(installs.map((entry) => [entry.gameId, entry]))
    const games = new Map<string, GameSummary>()
    const entries = new Map<string, LibraryEntry>()
    for (const record of provisioned.values()) {
      const id = record.id
      const install = installed.get(id)
      const base = assetBase(id)
      games.set(id, {
        id,
        provider: 'manifests',
        title: record.title,
        tags: [],
        owned: true,
        installed: Boolean(install),
        coverUrl: base + '/library_600x900.jpg',
        capsuleUrl: base + '/capsule_616x353.jpg',
        heroUrl: base + '/library_hero.jpg',
        lastPlayed: install?.lastPlayed,
        playtimeMinutes: 0,
        sizeBytes: install?.sizeOnDisk,
        price: { ...freePrice }
      })
      entries.set(id, {
        gameId: id,
        provider: 'manifests',
        installed: Boolean(install),
        sizeOnDisk: install?.sizeOnDisk,
        installPath: install?.installPath,
        lastPlayed: install?.lastPlayed,
        playtimeMinutes: 0,
        favorite: false,
        collections: [],
        updateAvailable: false
      })
    }
    return { games, entries }
  }

  let cache:
    | { library: Library; generation: number; expires: number }
    | undefined
  const cacheTtl = 10_000

  async function library(): Promise<Library> {
    const now = Date.now()
    if (cache && cache.generation === generation && cache.expires > now)
      return cache.library
    const loaded = await loadLibrary()
    cache = { library: loaded, generation, expires: now + cacheTtl }
    return loaded
  }

  function invalidate() {
    generation++
    cache = undefined
  }

  return {
    id: 'manifests',
    displayName: 'Manifests',
    capabilities,

    authenticate: account,
    refreshAccount: account,
    disconnect() {
      return Promise.reject(
        new Error('This store has no account to disconnect.')
      )
    },

    async listLibrary() {
      return [...(await library()).games.values()]
    },
    async listCachedLibrary() {
      return [...(await library()).games.values()]
    },
    async listEntries() {
      return [...(await library()).entries.values()]
    },
    async getLibraryEntry(id) {
      return (await library()).entries.get(id)
    },

    async search(query, page = 1, signal) {
      if (!query.trim()) {
        if (page > 1) return []
        const catalog = await steamStoreCatalog('manifests')
        return catalog.map(freeSummary)
      }
      const results = await steamStoreSearch(query, page, signal, 'manifests')
      return results.map(freeSummary)
    },

    async getDetail(id) {
      if (!isAppId(id)) throw new Error('Invalid Steam App ID.')
      const game = (await library()).games.get(id)
      if (game) {
        const detail = await steamStoreDetail(id)
        return {
          ...detail,
          ...game,
          owned: true,
          installed: game.installed,
          price: { ...freePrice }
        } satisfies GameDetail
      }
      const detail = await steamStoreDetail(id)
      return {
        ...detail,
        provider: 'manifests',
        owned: false,
        installed: false,
        price: { ...freePrice }
      }
    },

    async buy(id) {
      if (!isAppId(id)) throw new Error('Invalid Steam App ID.')
      const existing = await readProvisioned()
      if (existing.has(id)) return
      await provisionManifest(id)
      invalidate()
    },

    async *install(id: string): AsyncGenerator<InstallEvent> {
      if (!isAppId(id)) throw new Error('Invalid Steam App ID.')
      const current = await library()
      if (current.entries.get(id)?.installed)
        throw new Error('This game is already installed.')
      const record = await provisionManifest(id)
      invalidate()
      yield { type: 'log', line: 'Manifest written to ' + record.luaPath }
      await shell.openExternal('steam://install/' + id)
      yield {
        type: 'log',
        line: 'Opened the Steam install dialog for ' + record.title + '.'
      }
      // Steam performs the download itself; the next library scan picks it up.
    },

    async launch(id) {
      if (!isAppId(id)) throw new Error('Invalid Steam App ID.')
      const installed = await library()
      if (!installed.entries.get(id)?.installed)
        throw new Error('This game is not installed.')
      await shell.openExternal('steam://rungameid/' + id)
      return 0
    },

    update: unsupported,
    uninstall: unsupported
  }
}
