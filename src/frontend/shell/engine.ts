import type {
  Account,
  DownloadTask,
  EmberSnapshot,
  GameSummary,
  LibraryEntry,
  ProviderId,
  Settings
} from 'common/types/ember'
import type { EmberState, InstallState } from './useEmber'
import { publicStores } from 'common/stores'
import { gameKey } from './useEmber'

export const defaultSettings: Settings = {
  localMetadata: true,
  theme: 'dark',
  accent: 'ember',
  cardSize: 'standard',
  libraryView: 'grid',
  reduceMotion: false,
  uiScale: 100,
  downloadPathByProvider: {},
  concurrentDownloads: 1,
  autoUpdatePolicy: 'notify',
  onboardingComplete: false,
  defaultView: 'home',
  minimiseToTray: false,
  closeBehaviour: 'quit',
  language: 'en',
  logLevel: 'info'
}

export const names: Partial<Record<ProviderId, string>> = {
  epic: 'Epic Games',
  steam: 'Steam',
  manifests: 'Manifests',
  gog: 'GOG',
  amazon: 'Amazon Games',
  itchio: 'itch.io',
  humble: 'Humble Bundle',
  local: 'Local'
}

export type GameEdits = Partial<
  Pick<
    GameSummary,
    'title' | 'tags' | 'heroUrl' | 'coverUrl' | 'capsuleUrl' | 'logoUrl'
  >
>

export function customizeGame<T extends GameSummary>(
  game: T,
  edits?: GameEdits
): T {
  if (!edits) return game
  // Only presentation fields can be overridden, even from old or modified storage.
  const result = { ...game }
  if (edits.title) {
    result.title = edits.title
    result.logoUrl = undefined
  }
  if (edits.tags) result.tags = edits.tags
  for (const field of [
    'coverUrl',
    'heroUrl',
    'capsuleUrl',
    'logoUrl'
  ] as const) {
    if (edits[field]) result[field] = edits[field]
  }
  return result
}

export type Preferences = {
  edits?: Record<string, GameEdits>
  favorites: Record<string, boolean>
  wishlist: string[]
  collections: string[]
  membership: Record<string, string[]>
}
export const emptyPreferences: Preferences = {
  favorites: {},
  wishlist: [],
  collections: [],
  membership: {}
}

type GameRef = { provider: ProviderId; gameId: string }
const key = ({ provider, gameId }: GameRef) => provider + ':' + gameId

/** Public storefronts work before account linking. */
export function canBrowseStore(account: Account) {
  return (
    account.capabilities.includes('store') &&
    (account.connected || publicStores.has(account.provider))
  )
}

export function isLibraryGame(game: GameSummary) {
  return game.installed || game.owned
}

export function resolveInstallState(
  game: GameSummary,
  account: Account | undefined,
  entry: LibraryEntry | undefined,
  task: DownloadTask | undefined,
  running: boolean
): InstallState {
  if (running) return 'running'
  if (task && task.state !== 'cancelled' && task.state !== 'complete') {
    if (task.state === 'extracting') return 'installing'
    if (task.state === 'downloading' && task.updating) return 'updating'
    return task.state
  }
  const publicStore = account && canBrowseStore(account)
  if (
    !account ||
    (!account.connected &&
      !(entry?.installed ?? game.installed) &&
      !(publicStore && !game.owned))
  )
    return 'unavailable'
  if (entry?.installed ?? game.installed) {
    if (entry?.updateAvailable && account.capabilities.includes('update'))
      return 'update-available'
    return account.capabilities.includes('launch') ? 'installed' : 'unavailable'
  }
  if (!game.owned)
    return account.capabilities.includes('store') &&
      game.price?.available !== false
      ? 'not-owned'
      : 'unavailable'
  return account.capabilities.includes('install') ? 'owned' : 'unavailable'
}

// The UI asks for entry, task and primary action on every visible game card.
// Index once per snapshot so a 10k library never incurs a per-card scan.
export function indexLibrary(snapshot: EmberSnapshot, prefs: Preferences) {
  const { accounts } = snapshot
  const games = prefs.edits
    ? snapshot.games.map((game) =>
        customizeGame(game, prefs.edits?.[gameKey(game)])
      )
    : snapshot.games
  const providers = new Map(
    accounts.map((account) => [account.provider, account])
  )
  const byId = new Map(snapshot.entries.map((entry) => [key(entry), entry]))
  const collections = new Set(prefs.collections)
  const running = new Set(snapshot.running.map(key))
  const downloads = [...snapshot.downloads].sort(
    (a, b) => a.queuePosition - b.queuePosition
  )
  const tasks = new Map<string, DownloadTask>()
  for (const job of downloads) {
    const old = tasks.get(key(job))
    if (!old || ['cancelled', 'complete'].includes(old.state))
      tasks.set(key(job), job)
  }
  for (const game of games) {
    const id = gameKey(game)
    if (!byId.has(id) && isLibraryGame(game))
      byId.set(id, {
        gameId: game.id,
        provider: game.provider,
        installed: game.installed,
        playtimeMinutes: game.playtimeMinutes ?? 0,
        lastPlayed: game.lastPlayed,
        favorite: false,
        collections: [],
        updateAvailable: false
      })
  }
  for (const [id, item] of byId) {
    const membership = prefs.membership[id] ?? item.collections
    for (const name of item.collections) collections.add(name)
    for (const name of membership) collections.add(name)
    if (prefs.favorites[id] != null || prefs.membership[id]) {
      byId.set(id, {
        ...item,
        favorite: prefs.favorites[id] ?? item.favorite,
        collections: membership
      })
    }
  }
  const entry = (game: GameSummary) => byId.get(gameKey(game))
  const task = (game: GameSummary) => tasks.get(gameKey(game))
  const can: EmberState['can'] = (id, cap) =>
    providers.get(id)?.capabilities.includes(cap) ?? false
  const installState = (game: GameSummary) =>
    resolveInstallState(
      game,
      providers.get(game.provider),
      entry(game),
      task(game),
      running.has(gameKey(game))
    )
  return {
    games,
    accounts,
    downloads,
    entry,
    task,
    can,
    installState,
    entries: [...byId.values()],
    collections: [...collections],
    wishlisted: (game: GameSummary) => prefs.wishlist.includes(gameKey(game)),
    providerName: (provider: ProviderId) =>
      providers.get(provider)?.providerName ?? names[provider] ?? provider
  }
}

export const emptySnapshot: EmberSnapshot = {
  accounts: [],
  games: [],
  entries: [],
  downloads: [],
  settings: {},
  running: []
}
