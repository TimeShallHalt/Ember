export type ProviderId =
  | 'epic'
  | 'gog'
  | 'amazon'
  | 'steam'
  | 'manifests'
  | 'itchio'
  | 'humble'
  | `plugin-${string}`
  | 'local'

export type Capability =
  | 'library'
  | 'store'
  | 'search'
  | 'install'
  | 'update'
  | 'uninstall'
  | 'launch'
  | 'cloud-saves'
  | 'achievements'

export interface Account {
  providerName?: string
  syncing?: boolean
  /** A library refresh failed. Existing games can still be used. */
  syncError?: string
  /** A store listing failed independently of the saved library. */
  catalogError?: string
  provider: ProviderId
  connected: boolean
  displayName?: string
  avatarUrl?: string
  lastSync?: number
  capabilities: Capability[]
  /** False for public storefronts that have no account to sign out of. */
  disconnectable?: boolean
}

export interface LocalGameCandidate {
  source: 'steam' | 'gog'
  id: string
  title: string
  url: string
  coverUrl?: string
  linux?: boolean
}

export interface LocalCompatibility {
  protonTier?: 'platinum' | 'gold' | 'silver' | 'bronze' | 'borked' | 'pending'
  protonReports?: number
  steamDeck?: 'unknown' | 'unsupported' | 'playable' | 'verified'
  steamOs?: 'unknown' | 'unsupported' | 'compatible'
}

export interface LocalDrm {
  status: 'reported' | 'drm-free' | 'unknown'
  notice?: string
}

export interface LocalIgn {
  url?: string
  score?: string
  reviewUrl?: string
  wikidataUrl: string
}

export interface LocalGameInfo {
  status: 'pending' | 'matched' | 'unmatched' | 'error' | 'disabled' | 'ignored'
  revision: number
  match?: LocalGameCandidate
  updatedAt?: number
  manual?: boolean
  identifiedBy?: 'index' | 'discord'
  compatibility?: LocalCompatibility
  drm?: LocalDrm
  ign?: LocalIgn
}
export type LocalMatchChoice =
  | 'retry'
  | 'clear'
  | Pick<LocalGameCandidate, 'source' | 'id'>
export type LocalSource = 'store' | 'protondb' | 'ign' | 'review' | 'wikidata'

export interface GameSummary {
  localInfo?: LocalGameInfo
  heroUrl?: string
  tagline?: string
  featured?: boolean
  trending?: boolean
  addedAt?: number
  id: string
  provider: ProviderId
  title: string
  coverUrl?: string // 3:4
  capsuleUrl?: string // 16:9
  logoUrl?: string // transparent wordmark
  tags: string[]
  owned: boolean
  installed: boolean
  sizeBytes?: number
  price?: PriceInfo
  playtimeMinutes?: number
  lastPlayed?: number
}

export interface PriceInfo {
  currency: string
  finalCents: number
  originalCents?: number
  discountPercent?: number
  available: boolean
}

export interface GameDetail extends GameSummary {
  features?: string[]
  sessions?: { date: number; durationMinutes: number }[]
  events?: { date: number; label: string }[]
  description: string
  gallery: { url: string; kind: 'image' | 'video' }[]
  developers: string[]
  publishers: string[]
  releaseDate?: string
  genres: string[]
  languages: string[]
  requirements?: { windows?: ReqTier[]; linux?: ReqTier[] }
  editions?: Edition[]
  dlc?: GameSummary[]
  achievements?: { total: number; earned: number; recent?: Achievement[] }
  reviewSummary?: { score: number; count: number; label: string }
}

export interface LibraryEntry {
  gameId: string
  provider: ProviderId
  installed: boolean
  installPath?: string
  sizeOnDisk?: number
  playtimeMinutes: number
  lastPlayed?: number
  favorite: boolean
  collections: string[]
  updateAvailable: boolean
}

export type DownloadState =
  | 'queued'
  | 'preparing'
  | 'downloading'
  | 'verifying'
  | 'installing'
  | 'extracting'
  | 'complete'
  | 'paused'
  | 'error'
  | 'cancelled'

export interface DownloadTask {
  log?: string[]
  startedAt?: number
  finishedAt?: number
  diskFreeBytes?: number
  updating?: boolean
  id: string
  gameId: string
  provider: ProviderId
  state: DownloadState
  bytesDone: number
  bytesTotal: number
  speedBps: number
  etaSeconds?: number
  queuePosition: number
  error?: string
}

export interface Settings {
  localMetadata?: boolean
  language?: string
  startOnBoot?: boolean
  minimiseToTray?: boolean
  closeBehaviour?: 'quit' | 'minimise'
  defaultView?: 'home' | 'library'
  bandwidthSchedule?: {
    enabled: boolean
    start: string
    end: string
    limitBps: number
  }
  logLevel?: 'error' | 'warn' | 'info' | 'debug'
  steamApiKeySaved?: boolean
  theme: 'dark' | 'midnight' | 'contrast'
  accent: 'ember' | 'mint' | 'azure' | 'magenta' | 'amber'
  cardSize: 'compact' | 'standard' | 'large'
  libraryView: 'grid' | 'list'
  reduceMotion: boolean
  uiScale: number
  downloadPathByProvider: Partial<Record<ProviderId, string>>
  concurrentDownloads: number
  speedLimitBps?: number
  autoUpdatePolicy: 'off' | 'notify' | 'auto'
  steamApiKey?: string
  onboardingComplete: boolean
}

export interface ReqTier {
  tier: 'minimum' | 'recommended' | 'high'
  specs: Record<string, string>
}

export interface Edition {
  id: string
  name: string
  price?: PriceInfo
}
export interface Achievement {
  id: string
  name: string
  description?: string
  iconUrl?: string
  unlocked: boolean
  unlockedAt?: number
}

export interface LaunchSettings {
  executable: string
  arguments: string
  wineVersion: string
  prefix: string
  environment: Record<string, string>
  mangoHud: boolean
  gameMode: boolean
  gamescope: boolean
  resolution: string
  fullscreen: boolean
}

export type GameAction =
  | 'install'
  | 'update'
  | 'play'
  | 'focus'
  | 'buy'
  | 'uninstall'
  | 'show-folder'
  | 'retry'
export type DownloadAction =
  | 'pause'
  | 'resume'
  | 'cancel'
  | 'top'
  | 'retry'
  | 'open'
export type NativeAction =
  | 'refresh-database'
  | 'restart-update'
  | 'import-detection'
  | 'remove-detection'
  | 'open-config'
  | 'open-downloads'
  | 'export'
  | 'import'
  | 'clear-cache'
  | 'cleanup'
  | 'license'
  | 'check-updates'
  | 'steam-key'
  | 'add-local'
  | 'browse-steam'
  | 'browse-epic'
  | 'import-heroic'
export interface NativeInfo {
  detectionCount?: number
  folders: string[]
  diskFreeBytes?: number
  diskTotalBytes?: number
  orphans: string[]
  version: string
  platform: string
}

export interface AppUpdateState {
  phase:
    | 'idle'
    | 'checking'
    | 'current'
    | 'downloading'
    | 'ready'
    | 'installing'
    | 'unsupported'
    | 'error'
  version?: string
  percent?: number
  message?: string
  checkedAt?: number
}

export interface DatabaseUpdateState {
  phase: 'idle' | 'checking' | 'downloading' | 'current' | 'disabled' | 'error'
  checkedAt?: number
  updatedAt?: number
  count?: number
  message?: string
}

export interface EmberSnapshot {
  appUpdate?: AppUpdateState
  databaseUpdate?: DatabaseUpdateState
  accounts: Account[]
  games: GameSummary[]
  entries: LibraryEntry[]
  downloads: DownloadTask[]
  settings: Partial<Settings>
  running: { provider: ProviderId; gameId: string }[]
  offline?: boolean
  errors?: string[]
}

export interface EmberBridge {
  localCandidates(id: string, query: string): Promise<LocalGameCandidate[]>
  localMatch(id: string, choice: LocalMatchChoice): Promise<void>
  localSource(id: string, link: LocalSource): Promise<void>
  snapshot(): Promise<EmberSnapshot>
  refresh(provider?: ProviderId): Promise<void>
  connect(provider: ProviderId): Promise<void>
  disconnect(provider: ProviderId): Promise<void>
  detail(provider: ProviderId, id: string): Promise<GameDetail>
  search(query: string, provider?: ProviderId): Promise<GameSummary[]>
  action(provider: ProviderId, id: string, action: GameAction): Promise<void>
  download(id: string, action: DownloadAction): Promise<void>
  settings(patch: Partial<Settings>): Promise<void>
  gameSettings(
    provider: ProviderId,
    id: string
  ): Promise<Partial<LaunchSettings>>
  saveGameSettings(
    provider: ProviderId,
    id: string,
    patch: Partial<LaunchSettings>
  ): Promise<void>
  pickFolder(): Promise<string | undefined>
  scan(paths: string[]): Promise<Record<string, number>>
  info(): Promise<NativeInfo>
  native(action: NativeAction): Promise<string | undefined>
  onChange(listener: (snapshot: EmberSnapshot) => void): () => void
}

declare global {
  interface Window {
    ember?: EmberBridge
  }
}
