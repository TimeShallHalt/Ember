import type {
  DownloadTask,
  GameSummary,
  LibraryEntry
} from 'common/types/ember'
import {
  bytes,
  duration,
  progress,
  selectGames,
  type Selection
} from '../model'
import { gridColumns, rowWindow } from '../window'

describe('windowed games and downloads', () => {
  it.each([
    [900, 2],
    [1024, 3],
    [1280, 4],
    [1440, 5],
    [1680, 6]
  ])('selects the standard column count at %ipx', (width, columns) => {
    expect(gridColumns(width, 'standard')).toBe(columns)
    expect(gridColumns(width, 'compact')).toBe(columns + 1)
    expect(gridColumns(width, 'large')).toBe(Math.max(2, columns - 1))
  })

  it('maintains a bounded number of mounted cells and the entire scroll range for 10k games', () => {
    const count = 10_000
    const step = 390
    const columns = 6
    const rows = Math.ceil(count / columns)
    for (const offset of [
      -120,
      0,
      580,
      94_000,
      step * rows - 710,
      step * rows + 10
    ]) {
      const { start, end, before, after } = rowWindow(
        count,
        columns,
        step,
        offset,
        710
      )
      expect(start % columns).toBe(0)
      expect(end).toBeLessThanOrEqual(count)
      expect(end - start).toBeLessThanOrEqual(7 * columns)
      expect(before + Math.ceil((end - start) / columns) * step + after).toBe(
        rows * step
      )
      expect(before).toBeLessThanOrEqual(Math.max(offset, 0))
      expect(Math.ceil(end / columns) * step).toBeGreaterThanOrEqual(
        Math.min(rows * step, offset + 710)
      )
    }
  })

  it('includes the final incomplete grid row and works with 88px single-column rows', () => {
    expect(rowWindow(103, 6, 400, 6800, 800)).toEqual({
      start: 90,
      end: 103,
      before: 6000,
      after: 0
    })
    expect(rowWindow(200, 1, 88, 880, 264)).toEqual({
      start: 8,
      end: 15,
      before: 704,
      after: 16280
    })
    expect(rowWindow(0, 1, 88, 0, 0)).toEqual({
      start: 0,
      end: 0,
      before: 0,
      after: 0
    })
  })
})

describe('library filters and sorting', () => {
  const games: GameSummary[] = [
    {
      id: '1',
      title: 'Game 10',
      provider: 'gog',
      owned: true,
      installed: true,
      sizeBytes: 4,
      addedAt: 9,
      tags: []
    },
    {
      id: '1',
      title: 'Game 2',
      provider: 'epic',
      owned: true,
      installed: true,
      sizeBytes: 8,
      addedAt: 3,
      tags: []
    },
    {
      id: '3',
      title: 'Other',
      provider: 'epic',
      owned: true,
      installed: false,
      sizeBytes: 20,
      addedAt: 1,
      tags: []
    }
  ]
  const entry = (game: GameSummary): LibraryEntry | undefined =>
    game.provider === 'gog'
      ? {
          gameId: game.id,
          provider: game.provider,
          installed: true,
          playtimeMinutes: 70,
          favorite: true,
          collections: ['Couch co-op'],
          updateAvailable: true,
          lastPlayed: 100
        }
      : undefined
  function titles(selection: Partial<Selection> = {}) {
    return selectGames(games, entry, {
      query: '',
      sort: 'title',
      filter: 'all',
      reverse: false,
      ...selection
    }).map((game) => game.title)
  }

  it('composes provider, text, collection and state filters without colliding on shared game IDs', () => {
    expect(
      titles({ query: '  GAME ', provider: 'epic', filter: 'installed' })
    ).toEqual(['Game 2'])
    expect(titles({ collection: 'Couch co-op', filter: 'favourites' })).toEqual(
      ['Game 10']
    )
    expect(
      titles({ collection: 'Couch co-op', filter: 'not-installed' })
    ).toEqual([])
    expect(titles({ filter: 'updates' })).toEqual(['Game 10'])
    expect(titles({ filter: 'not-installed' })).toEqual(['Other'])
  })

  it('compares numeric titles naturally and leaves the provider snapshot untouched', () => {
    expect(titles()).toEqual(['Game 2', 'Game 10', 'Other'])
    expect(titles({ reverse: true })).toEqual(['Other', 'Game 10', 'Game 2'])
    expect(titles({ sort: 'size' })).toEqual(['Game 2', 'Game 10', 'Other'])
    for (const sort of ['added', 'recent', 'playtime'] as const) {
      expect(titles({ sort })[0]).toBe('Game 10')
    }
    expect(games[0].title).toBe('Game 10')
  })
})

describe('download labels', () => {
  it('bounds uncertain totals and completed downloads', () => {
    const task: DownloadTask = {
      id: 'task',
      provider: 'gog',
      gameId: '1',
      state: 'downloading',
      speedBps: 0,
      bytesDone: 42,
      bytesTotal: 100,
      queuePosition: 1
    }
    expect(progress(task)).toBe(42)
    expect(progress({ ...task, bytesTotal: 0 })).toBe(0)
    expect(progress({ ...task, bytesTotal: 10 })).toBe(100)
    expect(progress({ ...task, bytesTotal: 0, state: 'complete' })).toBe(100)
    expect(duration(3661)).toBe('1h 1m')
    expect(duration(63)).toBe('1m 3s')
    expect(duration()).toBe('—')
    expect(bytes(10_000_000)).toBe('10 MB')
    expect(bytes()).toBe('—')
  })
})
