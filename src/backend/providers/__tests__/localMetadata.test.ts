import { dirSync, type DirResult } from 'tmp'
import type {
  GameDetail,
  GameSummary,
  LibraryEntry,
  LocalGameCandidate,
  LocalGameInfo,
  LocalSource
} from 'common/types/ember'
import {
  loadIndexedSteamGame,
  loadLocalCatalog,
  searchLocalCatalog
} from '../localCatalog'
import { LocalCache } from '../localCache'
import { localCompatibility } from '../localCompatibility'
import { localIgn } from '../localIgn'
import { LocalMetadata } from '../localMetadata'

// Keep the real title matching, DRM interpretation, disk cache and queue.
// Only the three network adapters are replaced.
jest.mock('../localCatalog', () => ({
  ...jest.requireActual<typeof import('../localCatalog')>('../localCatalog'),
  searchLocalCatalog: jest.fn(),
  loadIndexedSteamGame: jest.fn(),
  loadLocalCatalog: jest.fn()
}))
jest.mock('../localCompatibility', () => ({ localCompatibility: jest.fn() }))
jest.mock('../localIgn', () => ({ localIgn: jest.fn() }))

const game: GameSummary = {
  id: '90c1f7d3-d1e1-45b8-89c8-aa67eec0dc11',
  provider: 'local',
  title: 'Portal2',
  tags: [],
  installed: true,
  owned: true,
  playtimeMinutes: 81
}
const detail: GameDetail = {
  ...game,
  description: '',
  gallery: [],
  developers: [],
  publishers: [],
  genres: [],
  languages: [],
  sessions: [{ date: 123, durationMinutes: 81 }]
}
const entry: LibraryEntry = {
  gameId: game.id,
  provider: 'local',
  installed: true,
  installPath: '/home/private-user/Games/Portal',
  playtimeMinutes: 81,
  favorite: true,
  collections: ['Favorites'],
  updateAvailable: false
}
const steam: LocalGameCandidate = {
  source: 'steam',
  id: '620',
  title: 'Portal 2',
  url: 'https://store.steampowered.com/app/620/',
  coverUrl:
    'https://shared.akamai.steamstatic.com/store_item_assets/steam/apps/620/library_600x900.jpg',
  linux: true
}
const gog: LocalGameCandidate = {
  source: 'gog',
  id: '12345',
  title: 'A Different Game',
  url: 'https://www.gog.com/en/game/a_different_game',
  linux: false
}
const ign = {
  url: 'https://www.ign.com/games/portal-2',
  reviewUrl: 'https://www.ign.com/articles/portal-2-review',
  wikidataUrl: 'https://www.wikidata.org/wiki/Q279446',
  score: '9/10'
}
const search = jest.mocked(searchLocalCatalog)
const load = jest.mocked(loadLocalCatalog)
const indexed = jest.mocked(loadIndexedSteamGame)
const changed = jest.fn()
let temp: DirResult
let metadata: LocalMetadata

beforeEach(() => {
  temp = dirSync({ unsafeCleanup: true })
  metadata = new LocalMetadata(temp.name, changed)
  search.mockResolvedValue([steam])
  load.mockImplementation((candidate) =>
    Promise.resolve({
      ...candidate,
      fields: {
        coverUrl: candidate.coverUrl,
        description: 'A catalog description.',
        tags: ['Puzzle'],
        developers: ['Example developer']
      },
      drmNotice:
        candidate.source === 'steam' ? 'Publisher disclosure' : undefined
    })
  )
  jest.mocked(localCompatibility).mockResolvedValue({
    steamDeck: 'verified',
    protonTier: 'platinum',
    protonReports: 7
  })
  jest.mocked(localIgn).mockResolvedValue(ign)
})

afterEach(async () => {
  metadata.close()
  // A renderer notification can precede completion of the atomic disk write.
  // Read through the same per-ID queue before removing our temporary folder.
  await new LocalCache(temp.name).read(game.id)
  temp.removeCallback()
})

async function start(enabled = true, online = true) {
  metadata.configure(enabled, online)
  await metadata.reconcile([game], [entry])
}

function indexHint(appId = steam.id) {
  return new Map([[game.id, { source: 'index' as const, appId }]])
}

function seedMatch(age = 0) {
  return new LocalCache(temp.name).write(game.id, {
    info: {
      status: 'matched',
      match: steam,
      revision: 1,
      updatedAt: Date.now() - age
    },
    fields: { description: 'Earlier edition' }
  })
}

// The initial reconcile deliberately returns before network access completes.
// Subscribe to the same updates as the renderer instead of sleeping.
async function until(ready: () => boolean) {
  if (ready()) return
  await new Promise<void>((resolve) => {
    changed.mockImplementation(() => {
      if (ready()) resolve()
    })
  })
}

async function status(expected: LocalGameInfo['status']) {
  const current = () => metadata.summary(game).localInfo?.status
  await until(() => current() !== 'pending')
  expect(current()).toBe(expected)
}

it('uses only the known app ID for opaque executables and preserves the match offline', async () => {
  const opaque = { ...game, title: 'Game' }
  const hint = new Map([[game.id, { source: 'index' as const, appId: '620' }]])
  jest.mocked(loadIndexedSteamGame).mockResolvedValueOnce({
    ...steam,
    fields: { description: 'Indexed game' }
  })
  metadata.configure(true, true)
  await metadata.reconcile([opaque], [entry], hint)
  await status('matched')
  expect(search).not.toHaveBeenCalled()
  expect(load).not.toHaveBeenCalled()
  expect(jest.mocked(loadIndexedSteamGame).mock.calls[0][0]).toBe('620')
  expect(metadata.summary(opaque)).toMatchObject({
    title: 'Game',
    localInfo: { identifiedBy: 'index', match: steam, ign }
  })
  metadata.close()
  metadata = new LocalMetadata(temp.name, changed)
  metadata.configure(true, false)
  await metadata.reconcile([opaque], [entry], hint)
  expect(metadata.detail(detail).description).toBe('Indexed game')
})

it('looks up only the recognized game title from an imported detection list', async () => {
  const imported = { ...game, title: 'game' }
  metadata.configure(true, true)
  await metadata.reconcile(
    [imported],
    [entry],
    new Map([[game.id, { source: 'discord', title: 'Portal 2' }]])
  )
  await status('matched')
  expect(search.mock.calls[0][0]).toBe('Portal 2')
  expect(metadata.summary(imported).localInfo?.identifiedBy).toBe('discord')
  await metadata.choose(game.id, 'clear')
  await metadata.reconcile(
    [imported],
    [entry],
    new Map([[game.id, { source: 'index', appId: '620' }]])
  )
  expect(metadata.summary(imported).localInfo?.status).toBe('ignored')
})

it('promotes a fresh title match when confirmed by the new index, without another fetch', async () => {
  await seedMatch()
  await start()
  await metadata.reconcile([game], [entry], indexHint())
  expect(metadata.summary(game).localInfo).toMatchObject({
    identifiedBy: 'index',
    match: steam
  })
  expect(metadata.detail(detail).description).toBe('Earlier edition')
  expect(search).not.toHaveBeenCalled()
  expect(indexed).not.toHaveBeenCalled()
})

it('immediately reapplies a changed indexed ID and drops unsupported hints for generic names', async () => {
  await seedMatch()
  const opaque = { ...game, title: 'Launcher' }
  metadata.configure(true, true)
  await metadata.reconcile([opaque], [entry], indexHint())
  indexed.mockResolvedValueOnce({
    source: 'steam',
    id: '400',
    title: 'Portal',
    url: 'https://store.steampowered.com/app/400/',
    fields: { description: 'New edition' }
  })
  await metadata.reconcile([opaque], [entry], indexHint('400'))
  await status('matched')
  expect(indexed.mock.calls[0][0]).toBe('400')
  expect(metadata.detail(detail).description).toBe('New edition')
  await metadata.reconcile([opaque], [entry])
  expect(metadata.summary(opaque).localInfo?.status).toBe('unmatched')
  expect(metadata.detail(detail).description).toBe('')
  expect(search).not.toHaveBeenCalled()
})

it('refreshes expired indexed listings by ID even if the store title changed', async () => {
  await seedMatch(86_400_001)
  indexed.mockResolvedValueOnce({
    ...steam,
    title: 'Renamed Listing',
    fields: { description: 'Fresh details' }
  })
  metadata.configure(true, true)
  await metadata.reconcile([game], [entry], indexHint())
  expect(indexed.mock.calls[0][0]).toBe(steam.id)
  await until(
    () => metadata.summary(game).localInfo?.match?.title === 'Renamed Listing'
  )
  expect(metadata.summary(game).localInfo?.match?.title).toBe('Renamed Listing')
  expect(metadata.detail(detail).description).toBe('Fresh details')
  expect(load).not.toHaveBeenCalled()
})

it('keeps good metadata and backs off after a failed refresh of the same ID', async () => {
  await seedMatch(86_400_001)
  indexed.mockRejectedValueOnce(new Error('Store offline'))
  metadata.configure(true, true)
  await metadata.reconcile([game], [entry], indexHint())
  await metadata.reconcile([game], [entry], indexHint())
  expect(indexed).toHaveBeenCalledTimes(1)
  expect(metadata.detail(detail).description).toBe('Earlier edition')
  expect(metadata.summary(game).localInfo?.match).toEqual(steam)
})

it('reuses a negative lookup after restart only while the identity is unchanged', async () => {
  indexed.mockRejectedValueOnce(new Error('Temporarily unavailable'))
  metadata.configure(true, true)
  await metadata.reconcile([game], [entry], indexHint('400'))
  await status('error')
  metadata.close()
  metadata = new LocalMetadata(temp.name, changed)
  metadata.configure(true, true)
  await metadata.reconcile([game], [entry], indexHint('400'))
  expect(indexed).toHaveBeenCalledTimes(1)
  indexed.mockResolvedValueOnce({
    ...steam,
    fields: { description: 'Available' }
  })
  await metadata.reconcile([game], [entry], indexHint())
  await status('matched')
  expect(indexed.mock.calls[1][0]).toBe(steam.id)
})

it('retries an unmatched game as soon as an index ID becomes available', async () => {
  search.mockResolvedValueOnce([])
  await start()
  await status('unmatched')
  metadata.close()
  metadata = new LocalMetadata(temp.name, changed)
  await start()
  expect(search).toHaveBeenCalledTimes(1)
  indexed.mockResolvedValueOnce({ ...steam, fields: {} })
  await metadata.reconcile([game], [entry], indexHint())
  await status('matched')
  expect(metadata.summary(game).localInfo?.identifiedBy).toBe('index')
})

it('does not interrupt or overwrite a manual choice when the index changes', async () => {
  await seedMatch()
  await start()
  search.mockResolvedValueOnce([gog])
  await metadata.candidates(game.id, gog.title)
  let finish!: () => void
  load.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finish = () => resolve({ ...gog, fields: {} })
      })
  )
  const selecting = metadata.choose(game.id, { source: 'gog', id: gog.id })
  await metadata.reconcile([game], [entry], indexHint('400'))
  finish()
  await selecting
  await metadata.reconcile([game], [entry], indexHint())
  expect(metadata.summary(game).localInfo).toMatchObject({
    manual: true,
    match: gog
  })
  expect(indexed).not.toHaveBeenCalled()
})

it('automatically decorates the local game without changing its identity or history', async () => {
  search.mockResolvedValue([{ ...gog, title: steam.title }, steam])
  await start()
  await status('matched')
  expect(changed).toHaveBeenCalled()
  expect(search).toHaveBeenCalledTimes(1)
  expect(search.mock.calls[0][0]).toBe('Portal 2')
  expect(load.mock.calls[0][0]).toEqual(steam)
  expect(jest.mocked(localCompatibility).mock.calls[0][0]).toBe('620')
  expect(jest.mocked(localIgn).mock.calls[0][0]).toBe('620')
  expect(metadata.summary(game)).toMatchObject({
    ...game,
    coverUrl: steam.coverUrl,
    tags: ['Puzzle'],
    localInfo: {
      match: { source: 'steam', id: '620', title: 'Portal 2', linux: true },
      drm: { status: 'reported', notice: 'Publisher disclosure' },
      compatibility: {
        steamDeck: 'verified',
        protonTier: 'platinum',
        protonReports: 7
      },
      ign
    }
  })
  expect(metadata.detail(detail)).toMatchObject({
    id: game.id,
    provider: 'local',
    title: game.title,
    sessions: detail.sessions,
    description: 'A catalog description.',
    developers: ['Example developer']
  })
  expect(metadata.source(game.id, 'store')).toBe(steam.url)
  expect(metadata.source(game.id, 'protondb')).toBe(
    'https://www.protondb.com/app/620'
  )
  expect(metadata.source(game.id, 'ign')).toBe(ign.url)
  expect(metadata.source(game.id, 'wikidata')).toBe(ign.wikidataUrl)
  expect(metadata.source(game.id, 'review')).toBe(ign.reviewUrl)
  expect(game.localInfo).toBeUndefined()
  expect(detail.description).toBe('')
  expect(
    metadata.detail({ ...detail, description: 'My own description.' })
      .description
  ).toBe('My own description.')
  await metadata.reconcile([game], [entry])
  expect(search).toHaveBeenCalledTimes(1)
})

it('never sends paths, generic launchers or managed-store titles to the catalog', async () => {
  const foreign: GameSummary = { ...game, provider: 'epic', id: 'foreign' }
  const launcher = { ...game, title: 'Launcher' }
  metadata.configure(true, true)
  await metadata.reconcile([foreign, launcher], [entry])
  expect(metadata.summary(foreign)).toEqual(foreign)
  expect(metadata.summary(launcher).localInfo?.status).toBe('unmatched')
  await expect(metadata.candidates(foreign.id, 'Portal')).rejects.toThrow()
  await expect(
    metadata.candidates(game.id, '/home/private-user/Game.exe')
  ).rejects.toThrow()
  expect(search).not.toHaveBeenCalled()
})

it('suppresses automatic and manual network lookups while disabled', async () => {
  await start(false)
  expect(metadata.summary(game).localInfo?.status).toBe('disabled')
  await expect(metadata.candidates(game.id, 'Portal')).rejects.toThrow()
  await expect(metadata.choose(game.id, 'retry')).rejects.toThrow()
  expect(search).not.toHaveBeenCalled()
  expect(load).not.toHaveBeenCalled()
})

it('restores the selected edition offline after a restart without making requests', async () => {
  await start()
  await status('matched')
  metadata.close()
  metadata = new LocalMetadata(temp.name, changed)
  search.mockClear()
  load.mockClear()
  await start(true, false)
  expect(metadata.summary(game).localInfo).toMatchObject({
    status: 'matched',
    match: { id: steam.id },
    compatibility: { steamDeck: 'verified' }
  })
  expect(metadata.detail(detail).description).toBe('A catalog description.')
  await expect(metadata.candidates(game.id, 'Portal')).rejects.toThrow()
  metadata.configure(false, true)
  expect(metadata.summary(game).localInfo?.status).toBe('matched')
  expect(search).not.toHaveBeenCalled()
  expect(load).not.toHaveBeenCalled()
})

it('leaves duplicate catalog titles unmatched instead of choosing the first result', async () => {
  search.mockResolvedValue([
    steam,
    { ...gog, title: steam.title },
    {
      ...steam,
      title: 'Portal™ 2',
      id: '621',
      url: 'https://store.steampowered.com/app/621/'
    }
  ])
  await start()
  await status('unmatched')
  expect(load).not.toHaveBeenCalled()
  expect(metadata.summary(game).coverUrl).toBeUndefined()
  expect(metadata.detail(detail).description).toBe('')
})

it('automatically applies a unique GOG game when Steam only returns a sequel', async () => {
  search.mockResolvedValue([
    { ...steam, title: 'Portal 3' },
    { ...gog, title: steam.title }
  ])
  await start()
  await status('matched')
  expect(metadata.summary(game).localInfo).toMatchObject({
    match: { source: 'gog', id: gog.id },
    drm: { status: 'drm-free' }
  })
  expect(localCompatibility).not.toHaveBeenCalled()
  expect(localIgn).not.toHaveBeenCalled()
})

it('retains the same edition’s reports during a temporary evidence outage', async () => {
  await start()
  await status('matched')
  jest.mocked(localIgn).mockRejectedValueOnce(new Error('Unavailable'))
  jest.mocked(localCompatibility).mockResolvedValueOnce({})
  await metadata.choose(game.id, 'retry')
  expect(metadata.summary(game).localInfo).toMatchObject({
    match: { source: steam.source, id: steam.id },
    compatibility: { steamDeck: 'verified', protonReports: 7 },
    ign
  })
})

it('recovers from a catalog outage without requiring another import', async () => {
  search.mockRejectedValueOnce(new Error('Catalog unavailable'))
  await start()
  await status('error')
  expect(metadata.summary(game).installed).toBe(true)
  expect(metadata.detail(detail).sessions).toEqual(detail.sessions)
  expect(load).not.toHaveBeenCalled()
  await metadata.choose(game.id, 'retry')
  await status('matched')
  expect(search).toHaveBeenCalledTimes(2)
  expect(metadata.summary(game).coverUrl).toBe(steam.coverUrl)
})

it('allows only offered manual choices and clears the old edition evidence on replacement', async () => {
  await start()
  await status('matched')
  search.mockResolvedValue([gog])
  const choices = await metadata.candidates(game.id, gog.title)
  expect(choices).toEqual([gog])
  choices[0].id = '1'
  await expect(
    metadata.choose(game.id, { source: 'gog', id: '1' })
  ).rejects.toThrow()
  await metadata.choose(game.id, { source: 'gog', id: gog.id })
  await status('matched')
  const info = metadata.summary(game).localInfo
  expect(info).toMatchObject({
    manual: true,
    match: { source: 'gog', id: gog.id, linux: false },
    drm: { status: 'drm-free' }
  })
  expect(info?.ign).toBeUndefined()
  expect(info?.compatibility?.protonTier).toBeUndefined()
  expect(metadata.source(game.id, 'store')).toBe(gog.url)
  expect(() => metadata.source(game.id, 'protondb')).toThrow()
  expect(localIgn).toHaveBeenCalledTimes(1)
  expect(localCompatibility).toHaveBeenCalledTimes(1)
})

it('keeps a cleared match ignored across restarts until an explicit retry', async () => {
  await start()
  await status('matched')
  metadata.configure(true, false)
  await metadata.choose(game.id, 'clear')
  expect(metadata.summary(game).localInfo?.status).toBe('ignored')
  expect(metadata.summary(game).coverUrl).toBeUndefined()
  expect(metadata.detail(detail).description).toBe('')
  expect(() => metadata.source(game.id, 'store')).toThrow()
  metadata.close()
  metadata = new LocalMetadata(temp.name, changed)
  await start()
  expect(metadata.summary(game).localInfo?.status).toBe('ignored')
  expect(search).toHaveBeenCalledTimes(1)
  await metadata.choose(game.id, 'retry')
  await status('matched')
  expect(search).toHaveBeenCalledTimes(2)
})

it('never opens arbitrary renderer URLs or links for removed local games', async () => {
  await start()
  await status('matched')
  expect(() =>
    metadata.source(game.id, 'https://example.org/' as LocalSource)
  ).toThrow()
  expect(() => metadata.source('unknown-id', 'store')).toThrow()
  await metadata.reconcile([], [])
  expect(() => metadata.source(game.id, 'store')).toThrow()
  await expect(metadata.candidates(game.id, 'Portal')).rejects.toThrow()
})

it('rejects a forged IGN destination even if a network adapter returns it', async () => {
  jest.mocked(localIgn).mockResolvedValueOnce({
    ...ign,
    url: 'https://www.ign.com.example.org/games/portal-2'
  })
  await start()
  await status('error')
  expect(() => metadata.source(game.id, 'ign')).toThrow()
})

it('discards late search responses after the user clears the match', async () => {
  let finish!: (results: LocalGameCandidate[]) => void
  const pending = new Promise<LocalGameCandidate[]>((resolve) => {
    finish = resolve
  })
  const started = new Promise<void>((resolve) => {
    search.mockImplementationOnce(() => {
      resolve()
      return pending
    })
  })
  await start()
  await started
  await metadata.choose(game.id, 'clear')
  finish([steam])
  await new Promise<void>((resolve) => setImmediate(resolve))
  expect(metadata.summary(game).localInfo?.status).toBe('ignored')
  expect(load).not.toHaveBeenCalled()
})
