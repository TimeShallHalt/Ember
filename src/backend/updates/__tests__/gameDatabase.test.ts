import { GameDatabase } from '../gameDatabase'
import type { DatabaseCache } from '../databaseCache'
import { fetchIndex, getIndexInfo } from '../databaseSource'
import { buildIndex } from '../databaseWorker'

type Cache = Pick<DatabaseCache, 'read' | 'save' | 'touch' | 'lastCheck'>
const mockCache: jest.Mocked<Cache> = {
  read: jest.fn(),
  save: jest.fn(),
  touch: jest.fn(),
  lastCheck: jest.fn()
}

// Leave the real scheduler and cancellation boundaries intact. No filesystem,
// worker or release service participates in these tests.
jest.mock('../databaseCache', () => ({
  DatabaseCache: class {
    read = mockCache.read
    save = mockCache.save
    touch = mockCache.touch
    lastCheck = mockCache.lastCheck
  }
}))
jest.mock('../databaseSource', () => ({
  getIndexInfo: jest.fn(),
  fetchIndex: jest.fn()
}))
jest.mock('../databaseWorker', () => ({ buildIndex: jest.fn() }))

const start = Date.UTC(2026, 11, 18)
const delay = 30_000
const hour = 3_600_000
const day = 24 * hour
const tick = (ms: number) => jest.advanceTimersByTimeAsync(ms)
const existing = {
  rows: [['620', 'Portal 2', 'portal2.exe']],
  checkedAt: start - 2 * day,
  updatedAt: start - 3 * day,
  blob: 'a'.repeat(40)
}
const source = { blob: 'b'.repeat(40), size: 3 }
const bytes = Uint8Array.of(1, 2, 3)
const rows = [...existing.rows, ['400', 'Portal', 'portal.exe']]
const built = { json: JSON.stringify(rows), count: rows.length }
const info = jest.mocked(getIndexInfo)
const download = jest.mocked(fetchIndex)
const build = jest.mocked(buildIndex)

describe('automatic game database updates', () => {
  let database: GameDatabase
  const changed = jest.fn()
  const revisit = jest.fn()
  const apply = jest.fn<
    Promise<void>,
    [readonly unknown[], () => Promise<void>]
  >()

  beforeEach(() => {
    jest.useFakeTimers({ now: start })
    mockCache.read.mockResolvedValue(existing)
    mockCache.lastCheck.mockResolvedValue(undefined)
    mockCache.save.mockResolvedValue(undefined)
    mockCache.touch.mockResolvedValue(undefined)
    info.mockResolvedValue(undefined)
    download.mockResolvedValue(bytes)
    build.mockResolvedValue(built)
    apply.mockImplementation(async (_rows, persist) => persist())
    database = new GameDatabase('profile', 'public', changed, apply, revisit)
  })

  afterEach(() => {
    database.close()
    jest.useRealTimers()
  })

  it('loads the current index locally and checks an unchanged source once per day', async () => {
    expect(await database.readCached()).toEqual(existing.rows)
    expect(await database.readCached()).toBeUndefined()
    expect(mockCache.read).toHaveBeenCalledTimes(1)
    database.configure(true, true)
    await tick(delay - 1)
    expect(info).not.toHaveBeenCalled()
    await tick(1)
    expect(info).toHaveBeenCalledWith(existing.blob, expect.any(AbortSignal))
    expect(mockCache.touch).toHaveBeenCalledWith(existing.blob, Date.now())
    expect(revisit).toHaveBeenCalledTimes(1)
    expect(database.state).toMatchObject({
      phase: 'current',
      checkedAt: Date.now(),
      updatedAt: existing.updatedAt,
      count: 1
    })
    await tick(day - 1)
    expect(info).toHaveBeenCalledTimes(1)
    await tick(1)
    expect(info).toHaveBeenCalledTimes(2)
    expect(revisit).toHaveBeenCalledTimes(2)
    expect(download).not.toHaveBeenCalled()
    expect(mockCache.save).not.toHaveBeenCalled()
    expect(apply).not.toHaveBeenCalled()
  })

  it('honors the last successful check across application restarts', async () => {
    mockCache.read.mockResolvedValue({ ...existing, checkedAt: start - hour })
    await database.readCached()
    database.configure(true, true)
    await tick(day - hour - 1)
    expect(info).not.toHaveBeenCalled()
    await tick(1)
    expect(info).toHaveBeenCalledTimes(1)
  })

  it('uses the bundled index and its check timestamp before the first download', async () => {
    mockCache.read.mockResolvedValue(undefined)
    mockCache.lastCheck.mockResolvedValue(start - hour)
    expect(await database.readCached()).toBeUndefined()
    expect(mockCache.lastCheck).toHaveBeenCalledWith(
      expect.stringMatching(/^[0-9a-f]{40}$/)
    )
    database.configure(true, true)
    await tick(day - hour - 1)
    expect(info).not.toHaveBeenCalled()
    await tick(1)
    const [bundledBlob] = mockCache.lastCheck.mock.calls[0]
    expect(info).toHaveBeenCalledWith(bundledBlob, expect.any(AbortSignal))
    expect(mockCache.touch).toHaveBeenCalledWith(bundledBlob, Date.now())
    expect(apply).not.toHaveBeenCalled()
  })

  it('defers both manual and scheduled checks until enabled and online', async () => {
    await database.readCached()
    database.configure(false, true)
    await database.refresh()
    await tick(day)
    expect(database.state.phase).toBe('disabled')
    database.configure(true, false)
    await database.refresh()
    await tick(day)
    expect(info).not.toHaveBeenCalled()
    database.configure(true, true)
    await tick(delay)
    expect(info).toHaveBeenCalledTimes(1)
  })

  it('downloads, builds and applies one update for concurrent manual requests', async () => {
    let deliver!: (bytes: Uint8Array) => void
    download.mockReturnValueOnce(
      new Promise((resolve) => {
        deliver = resolve
      })
    )
    info.mockResolvedValueOnce(source)
    await database.readCached()
    database.configure(true, true)
    const pending = [database.refresh(), database.refresh()]
    await tick(0)
    expect(database.state.phase).toBe('downloading')
    expect(info).toHaveBeenCalledTimes(1)
    expect(download).toHaveBeenCalledWith(source, expect.any(AbortSignal))
    expect(apply).not.toHaveBeenCalled()
    deliver(bytes)
    await Promise.all(pending)
    expect(build).toHaveBeenCalledWith(
      'public',
      bytes,
      source.blob,
      expect.any(AbortSignal)
    )
    expect(mockCache.save).toHaveBeenCalledWith(
      built.json,
      source.blob,
      start,
      start,
      info.mock.calls[0][1]
    )
    expect(apply).toHaveBeenCalledTimes(1)
    expect(apply).toHaveBeenCalledWith(rows, expect.any(Function))
    expect(mockCache.save).toHaveBeenCalledTimes(1)
    expect(revisit).toHaveBeenCalledTimes(1)
    expect(database.state).toMatchObject({
      phase: 'current',
      checkedAt: start,
      updatedAt: start,
      count: rows.length
    })
    expect(changed).toHaveBeenCalled()
    await tick(delay)
    expect(info).toHaveBeenCalledTimes(1)
  })

  it('preserves the previous index on failure and retries after an hour', async () => {
    info.mockResolvedValueOnce(source)
    build.mockRejectedValueOnce(new Error('Invalid game index'))
    await database.readCached()
    database.configure(true, true)
    await tick(delay)
    expect(database.state).toMatchObject({
      phase: 'error',
      count: 1,
      updatedAt: existing.updatedAt
    })
    expect(apply).not.toHaveBeenCalled()
    expect(mockCache.save).not.toHaveBeenCalled()
    expect(mockCache.touch).not.toHaveBeenCalled()
    await tick(hour - 1)
    expect(info).toHaveBeenCalledTimes(1)
    await tick(1)
    expect(info).toHaveBeenCalledTimes(2)
    expect(database.state.phase).toBe('current')
  })

  it('rejects a worker result with missing rows before replacing the index', async () => {
    info.mockResolvedValueOnce(source)
    build.mockResolvedValueOnce({ ...built, count: rows.length + 1 })
    database.configure(true, true)
    await database.refresh()
    expect(database.state).toMatchObject({ phase: 'error', count: 1 })
    expect(mockCache.save).not.toHaveBeenCalled()
    expect(apply).not.toHaveBeenCalled()
  })

  it('does not replace the cache when the detector rejects the new lookup', async () => {
    info.mockResolvedValueOnce(source)
    apply.mockRejectedValueOnce(new Error('Invalid game lookup'))
    await database.readCached()
    database.configure(true, true)
    await database.refresh()
    expect(apply).toHaveBeenCalledWith(rows, expect.any(Function))
    expect(mockCache.save).not.toHaveBeenCalled()
    expect(mockCache.touch).not.toHaveBeenCalled()
    expect(revisit).not.toHaveBeenCalled()
    expect(database.state).toMatchObject({
      phase: 'error',
      count: existing.rows.length,
      checkedAt: existing.checkedAt,
      updatedAt: existing.updatedAt
    })
  })

  it('keeps the previous index active when the cache cannot be replaced', async () => {
    info.mockResolvedValueOnce(source)
    mockCache.save.mockRejectedValueOnce(new Error('Storage full'))
    await database.readCached()
    database.configure(true, true)
    await database.refresh()
    expect(database.state).toMatchObject({
      phase: 'error',
      count: 1,
      checkedAt: existing.checkedAt,
      updatedAt: existing.updatedAt
    })
    expect(apply).toHaveBeenCalledTimes(1)
    expect(mockCache.save).toHaveBeenCalledTimes(1)
    expect(revisit).not.toHaveBeenCalled()
    await database.refresh()
    expect(info).toHaveBeenLastCalledWith(
      existing.blob,
      expect.any(AbortSignal)
    )
    expect(database.state.phase).toBe('current')
  })

  it.each(['opt-out', 'offline', 'close'])(
    'cancels work on %s and ignores a late worker result',
    async (reason) => {
      let finish!: (result: typeof built) => void
      info.mockResolvedValueOnce(source)
      build.mockReturnValueOnce(
        new Promise((resolve) => {
          finish = resolve
        })
      )
      await database.readCached()
      database.configure(true, true)
      const pending = database.refresh()
      await tick(0)
      const signal = build.mock.calls[0][3]
      expect(signal.aborted).toBe(false)
      if (reason === 'close') database.close()
      else database.configure(reason !== 'opt-out', reason !== 'offline')
      expect(signal.aborted).toBe(true)
      finish(built)
      await pending
      await tick(day)
      expect(info).toHaveBeenCalledTimes(1)
      expect(apply).not.toHaveBeenCalled()
      expect(mockCache.save).not.toHaveBeenCalled()
    }
  )

  it('ignores a late response after reconnecting and installing a new index', async () => {
    let finish!: (result: typeof source) => void
    info.mockReturnValueOnce(
      new Promise((resolve) => {
        finish = resolve
      })
    )
    database.configure(true, true)
    const first = database.refresh()
    await tick(0)
    expect(database.state.phase).toBe('checking')
    database.configure(true, false)
    database.configure(true, true)
    info.mockResolvedValueOnce(source)
    await database.refresh()
    finish({ ...source, blob: 'c'.repeat(40) })
    await first
    expect(download).toHaveBeenCalledTimes(1)
    expect(apply).toHaveBeenCalledTimes(1)
    expect(database.state).toMatchObject({
      phase: 'current',
      count: rows.length
    })
    await tick(day)
    expect(info).toHaveBeenLastCalledWith(source.blob, expect.any(AbortSignal))
  })

  it('rejects persistence if the user opts out while the detector prepares a lookup', async () => {
    let complete!: () => void
    const prepared = new Promise<void>((resolve) => {
      complete = resolve
    })
    let persistence!: Promise<void>
    apply.mockImplementationOnce((_rows, persist) => {
      persistence = prepared.then(persist)
      return persistence
    })
    info.mockResolvedValueOnce(source)
    await database.readCached()
    database.configure(true, true)
    const first = database.refresh()
    await tick(0)
    expect(apply).toHaveBeenCalledWith(rows, expect.any(Function))
    expect(mockCache.save).not.toHaveBeenCalled()
    database.configure(false, true)
    complete()
    await expect(persistence).rejects.toMatchObject({ name: 'AbortError' })
    await first
    expect(mockCache.save).not.toHaveBeenCalled()
    expect(revisit).not.toHaveBeenCalled()
    expect(database.state).toMatchObject({
      phase: 'disabled',
      count: existing.rows.length,
      updatedAt: existing.updatedAt
    })
    // The next check must compare against the index Ember still reports.
    database.configure(true, true)
    await database.refresh()
    expect(info).toHaveBeenLastCalledWith(
      existing.blob,
      expect.any(AbortSignal)
    )
  })

  it('reports an atomic replacement completed after opt-out without triggering new lookups', async () => {
    let renamed!: () => void
    mockCache.save.mockReturnValueOnce(
      new Promise((resolve) => {
        renamed = resolve
      })
    )
    info.mockResolvedValueOnce(source)
    database.configure(true, true)
    const pending = database.refresh()
    await tick(0)
    const signal = mockCache.save.mock.calls[0][4]
    expect(signal?.aborted).toBe(false)
    database.configure(false, true)
    expect(signal?.aborted).toBe(true)
    // An OS rename already in progress can succeed despite cancellation.
    renamed()
    await pending
    expect(database.state).toMatchObject({
      phase: 'disabled',
      count: rows.length,
      updatedAt: start
    })
    await tick(day)
    expect(info).toHaveBeenCalledTimes(1)
    expect(revisit).not.toHaveBeenCalled()
    database.configure(true, true)
    await database.refresh()
    expect(info).toHaveBeenLastCalledWith(source.blob, expect.any(AbortSignal))
  })
})
