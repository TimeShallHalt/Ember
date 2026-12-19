import type { DatabaseUpdateState } from 'common/types/ember'
import { DatabaseCache } from './databaseCache'
import { fetchIndex, getIndexInfo } from './databaseSource'
import { buildIndex } from './databaseWorker'
import bundled from './bundledIndex.json'

const hour = 60 * 60 * 1000
const day = 24 * hour
const failure =
  'Could not refresh the game database. Ember will keep using the previous index.'

export class GameDatabase {
  state: DatabaseUpdateState = { phase: 'idle', count: bundled.count }
  private readonly cache: DatabaseCache
  private blob = bundled.blob
  private initialized?: Promise<void>
  private seed?: readonly unknown[]
  private enabled = false
  private online = false
  private closed = false
  private timer?: NodeJS.Timeout
  private active?: AbortController
  private pending?: Promise<string | undefined>

  constructor(
    root: string,
    private readonly publicDir: string,
    private readonly changed: () => void,
    private readonly apply: (
      rows: readonly unknown[],
      persist: () => Promise<void>
    ) => Promise<void>,
    private readonly revisit?: () => void
  ) {
    this.cache = new DatabaseCache(root)
  }

  private update(patch: Partial<DatabaseUpdateState>) {
    if (this.closed) return
    this.state = { ...this.state, message: undefined, ...patch }
    this.changed()
  }

  private async load() {
    const saved = await this.cache.read()
    if (saved) {
      this.blob = saved.blob
      this.seed = saved.rows
      this.update({
        count: saved.rows.length,
        checkedAt: saved.checkedAt,
        updatedAt: saved.updatedAt
      })
    } else {
      const checkedAt = await this.cache.lastCheck(this.blob)
      if (checkedAt) this.update({ checkedAt })
    }
  }

  private ready() {
    return (this.initialized ??= this.load())
  }

  /** The detector consumes this once when it builds its in-memory lookup. */
  async readCached() {
    await this.ready()
    const rows = this.seed
    this.seed = undefined
    return rows
  }

  configure(enabled: boolean, online: boolean) {
    if (this.closed) return
    if (
      enabled === this.enabled &&
      online === this.online &&
      (enabled || this.state.phase === 'disabled')
    )
      return
    this.enabled = enabled
    this.online = online
    if (!enabled || !online) {
      this.stop()
      this.update({ phase: enabled ? 'idle' : 'disabled' })
      return
    }
    this.update({ phase: 'idle' })
    void this.ready().then(() => {
      if (this.pending || !this.enabled || !this.online || this.closed) return
      const remaining = (this.state.checkedAt ?? 0) + day - Date.now()
      if (remaining > 0) this.update({ phase: 'current' })
      this.schedule(Math.max(30_000, remaining))
    })
  }

  private schedule(delay: number) {
    clearTimeout(this.timer)
    if (this.closed || !this.enabled || !this.online) return
    this.timer = setTimeout(() => void this.refresh(), delay)
    this.timer.unref()
  }

  async refresh(): Promise<string | undefined> {
    if (this.closed || !this.enabled) return
    if (!this.online)
      return 'Connect to the internet to refresh the game database.'
    if (this.pending) return this.pending
    clearTimeout(this.timer)
    const controller = new AbortController()
    this.active = controller
    this.pending = this.run(controller.signal).finally(() => {
      if (this.active !== controller) return
      this.active = undefined
      this.pending = undefined
      this.schedule(this.state.phase === 'error' ? hour : day)
    })
    return this.pending
  }

  private async run(signal: AbortSignal): Promise<string | undefined> {
    this.update({ phase: 'checking' })
    try {
      await this.ready()
      signal.throwIfAborted()
      const info = await getIndexInfo(this.blob, signal)
      signal.throwIfAborted()
      if (!info) {
        const checkedAt = Date.now()
        await this.cache.touch(this.blob, checkedAt)
        signal.throwIfAborted()
        this.update({ phase: 'current', checkedAt })
        this.revisit?.()
        return
      }
      this.update({ phase: 'downloading' })
      const bytes = await fetchIndex(info, signal)
      signal.throwIfAborted()
      const { json, count } = await buildIndex(
        this.publicDir,
        bytes,
        info.blob,
        signal
      )
      signal.throwIfAborted()
      const rows: unknown = JSON.parse(json)
      if (!Array.isArray(rows) || rows.length !== count)
        throw new Error(failure)
      const checkedAt = Date.now()
      // Prepare both lookups first. The detector serializes this commit with
      // custom-list edits and swaps only after the cache rename succeeds.
      await this.apply(rows, async () => {
        signal.throwIfAborted()
        await this.cache.save(json, info.blob, checkedAt, checkedAt, signal)
      })
      this.blob = info.blob
      this.seed = undefined
      // An atomic rename already in progress can finish after opt-out.
      // Keep the displayed count accurate without starting new work.
      this.update({
        phase: signal.aborted ? this.state.phase : 'current',
        count,
        checkedAt,
        updatedAt: checkedAt
      })
      if (!signal.aborted) this.revisit?.()
    } catch {
      if (!signal.aborted) this.update({ phase: 'error', message: failure })
    }
    return undefined
  }

  private stop() {
    clearTimeout(this.timer)
    this.active?.abort()
    this.active = undefined
    this.pending = undefined
  }

  close() {
    this.closed = true
    this.stop()
    this.seed = undefined
  }
}
