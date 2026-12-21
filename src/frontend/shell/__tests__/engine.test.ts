import type {
  Account,
  DownloadState,
  DownloadTask,
  GameSummary,
  LibraryEntry
} from 'common/types/ember'
import {
  emptyPreferences,
  emptySnapshot,
  indexLibrary,
  resolveInstallState
} from '../engine'

const game: GameSummary = {
  provider: 'epic',
  id: 'a',
  title: 'Test A',
  tags: [],
  owned: true,
  installed: false
}
const account: Account = {
  provider: 'epic',
  connected: true,
  capabilities: ['launch', 'install', 'update', 'store']
}
const installed: LibraryEntry = {
  gameId: game.id,
  provider: game.provider,
  installed: true,
  collections: ['A'],
  favorite: false,
  playtimeMinutes: 10,
  updateAvailable: false
}
const task = (state: DownloadState, updating = false): DownloadTask => ({
  id: 'q1',
  gameId: game.id,
  provider: game.provider,
  state,
  updating,
  bytesDone: 0,
  bytesTotal: 100,
  speedBps: 0,
  queuePosition: 1
})
describe('primary game action', () => {
  test.each([
    'queued',
    'preparing',
    'downloading',
    'paused',
    'verifying',
    'installing',
    'error'
  ] as const)('represents %s consistently in every view', (state) => {
    expect(
      resolveInstallState(game, account, undefined, task(state), false)
    ).toBe(state)
  })
  test('reflects the current install after completion, cancellation, update, or game exit', () => {
    expect(
      resolveInstallState(game, account, undefined, task('cancelled'), false)
    ).toBe('owned')
    expect(
      resolveInstallState(game, account, installed, task('complete'), false)
    ).toBe('installed')
    expect(
      resolveInstallState(
        game,
        account,
        installed,
        task('cancelled', true),
        false
      )
    ).toBe('installed')
    expect(
      resolveInstallState(
        game,
        account,
        installed,
        task('downloading', true),
        false
      )
    ).toBe('updating')
    expect(
      resolveInstallState(game, account, installed, task('extracting'), false)
    ).toBe('installing')
    expect(
      resolveInstallState(
        game,
        account,
        { ...installed, updateAvailable: true },
        undefined,
        false
      )
    ).toBe('update-available')
    expect(resolveInstallState(game, account, installed, undefined, true)).toBe(
      'running'
    )
    expect(
      resolveInstallState(game, account, installed, undefined, false)
    ).toBe('installed')
  })
  test('requires the provider to support the action', () => {
    expect(
      resolveInstallState(game, undefined, undefined, undefined, false)
    ).toBe('unavailable')
    expect(
      resolveInstallState(
        game,
        { ...account, capabilities: ['library'] },
        undefined,
        undefined,
        false
      )
    ).toBe('unavailable')
    expect(
      resolveInstallState(
        { ...game, owned: false },
        account,
        undefined,
        undefined,
        false
      )
    ).toBe('not-owned')
    expect(
      resolveInstallState(
        { ...game, owned: false },
        { ...account, capabilities: ['install'] },
        undefined,
        undefined,
        false
      )
    ).toBe('unavailable')
  })
  test('locally installed Steam titles can hand off to Steam without inferring ownership', () => {
    const app: GameSummary = {
      ...game,
      provider: 'steam',
      owned: false,
      installed: true
    }
    const steam: Account = {
      provider: 'steam',
      connected: false,
      capabilities: ['library', 'launch']
    }
    expect(resolveInstallState(app, steam, undefined, undefined, false)).toBe(
      'installed'
    )
    expect(
      resolveInstallState(
        { ...app, installed: false },
        steam,
        undefined,
        undefined,
        false
      )
    ).toBe('unavailable')
  })
  test('games with the same id from different stores keep separate preferences, tasks and session states', () => {
    const second: GameSummary = { ...game, provider: 'gog' }
    const library = indexLibrary(
      {
        ...emptySnapshot,
        games: [game, second],
        accounts: [account, { ...account, provider: 'gog' }],
        entries: [installed],
        downloads: [task('paused')],
        running: [{ gameId: 'a', provider: 'gog' }]
      },
      {
        ...emptyPreferences,
        membership: { 'epic:a': ['RPG'] },
        favorites: { 'gog:a': true },
        wishlist: ['epic:a']
      }
    )
    expect(library.installState(game)).toBe('paused')
    expect(library.installState(second)).toBe('running')
    expect(library.task(second)).toBeUndefined()
    expect(library.entry(game)?.collections).toEqual(['RPG'])
    expect(library.entry(second)?.collections).toEqual([])
    expect(library.entry(game)?.favorite).toBe(false)
    expect(library.entry(second)?.favorite).toBe(true)
    expect(library.wishlisted(game)).toBe(true)
    expect(library.wishlisted(second)).toBe(false)
  })
})

test('library edits survive refresh, stay provider-specific and preserve the source', () => {
  const snapshot = {
    ...emptySnapshot,
    games: [
      { ...game, logoUrl: 'logo' },
      { ...game, provider: 'steam' as const }
    ]
  }
  const prefs = {
    ...emptyPreferences,
    edits: {
      'epic:a': {
        title: 'Custom',
        coverUrl: 'https://example.com/art.jpg',
        tags: ['New'],
        installed: true
      }
    }
  }
  const result = indexLibrary(
    snapshot,
    JSON.parse(JSON.stringify(prefs)) as typeof prefs
  )
  expect(result.games[0]).toMatchObject({
    title: 'Custom',
    tags: ['New'],
    coverUrl: 'https://example.com/art.jpg',
    logoUrl: undefined,
    installed: false
  })
  expect(result.games[1]).toEqual(snapshot.games[1])
  expect(indexLibrary(snapshot, emptyPreferences).games[0]).toEqual({
    ...game,
    logoUrl: 'logo'
  })
})
