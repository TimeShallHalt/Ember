import type {
  Account,
  Capability,
  DownloadState,
  GameDetail,
  GameSummary,
  LibraryEntry,
  ProviderId
} from 'common/types/ember'

export interface InstallOptions {
  path: string
  platform: 'windows' | 'linux'
  components?: string[]
}

export type InstallEvent =
  | {
      type: 'progress'
      bytesDone: number
      bytesTotal: number
      speedBps: number
    }
  | { type: 'phase'; phase: DownloadState }
  | { type: 'log'; line: string }
  | { type: 'done'; installPath: string; executable?: string }
  | { type: 'error'; message: string; retryable: boolean }

/** Providers and their credentials live exclusively in the main process. */
export interface Provider {
  readonly id: ProviderId
  readonly displayName: string
  readonly capabilities: ReadonlySet<Capability>

  authenticate(): Promise<Account>
  refreshAccount(): Promise<Account>
  disconnect(): Promise<void>
  sync?(): Promise<void>

  listLibrary(): Promise<GameSummary[]>
  listCachedLibrary?(): Promise<GameSummary[]>
  listEntries?(): Promise<LibraryEntry[]>
  /** Main-process only. Used for offline game identification. */
  localExecutable?(gameId: string): string | undefined
  search(
    query: string,
    page?: number,
    signal?: AbortSignal
  ): Promise<GameSummary[]>
  getDetail(gameId: string): Promise<GameDetail>
  buy?(gameId: string): Promise<void>

  install(gameId: string, opts: InstallOptions): AsyncIterable<InstallEvent>
  update(gameId: string): AsyncIterable<InstallEvent>
  uninstall(gameId: string): Promise<void>
  launch(gameId: string, args?: string[]): Promise<number>

  getLibraryEntry(gameId: string): Promise<LibraryEntry | undefined>
}
