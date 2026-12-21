import type { GameEdits } from './engine'
import { createContext, useContext } from 'react'
import type {
  Account,
  AppUpdateState,
  Capability,
  DatabaseUpdateState,
  DownloadAction,
  DownloadTask,
  EmberBridge,
  GameAction,
  GameDetail,
  GameSummary,
  LaunchSettings,
  LibraryEntry,
  NativeAction,
  NativeInfo,
  ProviderId,
  Settings
} from 'common/types/ember'

export type InstallState =
  | 'unavailable'
  | 'not-owned'
  | 'owned'
  | 'queued'
  | 'preparing'
  | 'downloading'
  | 'verifying'
  | 'installing'
  | 'installed'
  | 'update-available'
  | 'updating'
  | 'running'
  | 'error'
  | 'paused'
export type ViewState = 'ready' | 'loading' | 'empty' | 'error' | 'offline'

export interface EmberState {
  edits: (game: GameSummary) => GameEdits | undefined
  editGame: (game: GameSummary, edits: GameEdits) => void
  appUpdate?: AppUpdateState
  databaseUpdate?: DatabaseUpdateState
  localCandidates: EmberBridge['localCandidates']
  localMatch: EmberBridge['localMatch']
  localSource: EmberBridge['localSource']
  games: GameSummary[]
  accounts: Account[]
  downloads: DownloadTask[]
  entries: LibraryEntry[]
  collections: string[]
  settings: Settings
  status: ViewState
  offline: boolean
  isDemo: boolean
  entry: (game: GameSummary) => LibraryEntry | undefined
  task: (game: GameSummary) => DownloadTask | undefined
  can: (provider: ProviderId, capability: Capability) => boolean
  providerName: (provider: ProviderId) => string
  installState: (game: GameSummary) => InstallState
  primary: (game: GameSummary) => Promise<void>
  action: (game: GameSummary, action: GameAction) => Promise<void>
  download: (id: string, action: DownloadAction) => Promise<void>
  detail: (game: Pick<GameSummary, 'provider' | 'id'>) => Promise<GameDetail>
  prefetch: (game: GameSummary) => void
  search: (
    query: string,
    signal?: AbortSignal,
    provider?: ProviderId
  ) => Promise<GameSummary[]>
  toggleFavorite: (game: GameSummary) => void
  wishlisted: (game: GameSummary) => boolean
  toggleWishlist: (game: GameSummary) => void
  createCollection: (name: string) => void
  setCollection: (game: GameSummary, name: string, include: boolean) => void
  updateSettings: (patch: Partial<Settings>) => Promise<void>
  connect: (provider: ProviderId) => Promise<void>
  disconnect: (provider: ProviderId) => Promise<void>
  refresh: (provider?: ProviderId) => Promise<void>
  toast: (message: string, error?: boolean) => void
  native: (action: NativeAction) => Promise<string | undefined>
  info: () => Promise<NativeInfo>
  pickFolder: () => Promise<string | undefined>
  scan: (paths: string[]) => Promise<Record<string, number>>
  gameSettings: (game: GameSummary) => Promise<Partial<LaunchSettings>>
  saveGameSettings: (
    game: GameSummary,
    patch: Partial<LaunchSettings>
  ) => Promise<void>
}

export const EmberContext = createContext<EmberState | null>(null)
export function useEmber(): EmberState {
  const state = useContext(EmberContext)
  if (!state) throw new Error('Missing Ember context')
  return state
}

export function gameKey(game: Pick<GameSummary, 'id' | 'provider'>): string {
  return game.provider + ':' + game.id
}
export function gamePath(game: Pick<GameSummary, 'id' | 'provider'>): string {
  return '/store/' + game.provider + '/' + encodeURIComponent(game.id)
}
