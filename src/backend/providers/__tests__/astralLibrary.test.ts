import { readFile, readdir, rename, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { dirSync, type DirResult } from 'tmp'
import type { AstralGame, astralGame, astralSearch } from '../astralApi'
import type { Provider } from '../types'

// Use only synthetic profile records. No remote requests or installed games.
jest.mock('electron', () => ({ app: { getPath: () => mockProfile.name } }))
jest.mock('../astralApi', () => ({
  ...jest.requireActual<typeof import('../astralApi')>('../astralApi'),
  astralSearch: jest.fn(),
  astralGame: jest.fn()
}))

let mockProfile: DirResult
let file: string
let provider: Provider
let search: jest.MockedFunction<typeof astralSearch>
let detail: jest.MockedFunction<typeof astralGame>

const installed = (gameId: string) => ({
  gameId,
  title: 'Saved ' + gameId,
  installPath: join(mockProfile.name, 'games', gameId),
  installedAt: 1234,
  steamId: '123',
  coverUrl: 'https://example.invalid/cover.jpg',
  capsuleUrl: 'https://example.invalid/header.jpg',
  sizeBytes: 42,
  platforms: ['windows', 'linux']
})

const listing = (slug: string): AstralGame => ({
  slug,
  title: 'Listing ' + slug,
  containerId: '',
  platforms: ['windows']
})

function save(data: unknown) {
  return writeFile(file, JSON.stringify(data))
}

beforeEach(async () => {
  jest.resetModules()
  mockProfile = dirSync({ unsafeCleanup: true })
  file = join(mockProfile.name, 'astral-games.json')
  jest.spyOn(global, 'fetch').mockRejectedValue(new Error('Offline'))
  const api = await import('../astralApi')
  search = jest.mocked(api.astralSearch).mockResolvedValue([])
  detail = jest.mocked(api.astralGame).mockRejectedValue(new Error('Offline'))
  provider = (await import('../astral')).createAstralProvider()
})

afterEach(() => {
  jest.restoreAllMocks()
  mockProfile.removeCallback()
})

it('loads installed details, both library views and entries offline at cold start', async () => {
  const record = installed('one')
  await save({ one: record })
  const game = await provider.getDetail('one')
  expect(game).toMatchObject({
    id: 'one',
    title: record.title,
    provider: 'astral',
    coverUrl: record.coverUrl,
    capsuleUrl: record.capsuleUrl,
    tags: ['AstralGames', 'Linux'],
    sizeBytes: 42,
    owned: true,
    installed: true
  })
  expect(game.description).toContain('Steam app 123')
  const cached = await provider.listCachedLibrary?.()
  await provider.sync?.()
  expect(await provider.listLibrary()).toEqual(cached)
  expect(cached).toMatchObject([{ id: 'one', coverUrl: record.coverUrl }])
  expect(await provider.listEntries?.()).toMatchObject([
    { gameId: 'one', installed: true, installPath: record.installPath }
  ])
  expect(search).not.toHaveBeenCalled()
  expect(detail).not.toHaveBeenCalled()
  expect(global.fetch).not.toHaveBeenCalled()
})

it('isolates malformed entries and optional metadata without rewriting the profile', async () => {
  const data = {
    broken: null,
    wrongKey: installed('other'),
    relative: { ...installed('relative'), installPath: '../invalid' },
    legacy: {
      ...installed('legacy'),
      steamId: undefined,
      coverUrl: 'file:///private/image.jpg',
      platforms: 7
    },
    good: installed('good')
  }
  await save(data)
  await provider.sync?.()
  expect(await provider.listLibrary()).toMatchObject([
    { id: 'legacy', coverUrl: undefined, tags: ['AstralGames'] },
    { id: 'good', title: 'Saved good' }
  ])
  expect(await provider.listEntries?.()).toHaveLength(2)
  expect(await provider.getLibraryEntry('other')).toBeUndefined()
  expect((await provider.getDetail('legacy')).description).not.toContain(
    'Steam app'
  )
  expect(detail).not.toHaveBeenCalled()
  expect(await readFile(file, 'utf8')).toBe(JSON.stringify(data))
})

it('reloads external changes and keeps the last valid snapshot through read failures', async () => {
  expect(await provider.listCachedLibrary?.()).toEqual([])
  await save({ added: installed('added') })
  await provider.sync?.()
  const before = await provider.listLibrary()
  expect(before).toMatchObject([{ id: 'added' }])
  await rename(file, file + '.bak')
  await expect(provider.sync?.()).rejects.toThrow('Could not read')
  await writeFile(file, '{')
  await expect(provider.sync?.()).rejects.toThrow('Could not read')
  expect(await provider.listCachedLibrary?.()).toEqual(before)
  await save({ replacement: installed('replacement') })
  await provider.sync?.()
  expect(await provider.listLibrary()).toMatchObject([{ id: 'replacement' }])
  await save({})
  await provider.sync?.()
  expect(await provider.listLibrary()).toEqual([])
})

it('keeps a single malformed row from blocking the first catalog load', async () => {
  await save({ invalid: null })
  expect(await provider.listCachedLibrary?.()).toEqual([])
  search.mockResolvedValue([listing('one')])
  expect(await provider.search('')).toMatchObject([{ id: 'one' }])
})

it('keeps browsing available when the saved file is damaged at startup', async () => {
  await writeFile(file, '{')
  expect(await provider.listCachedLibrary?.()).toEqual([])
  await expect(provider.sync?.()).rejects.toThrow('Could not read')
  search.mockResolvedValue([listing('two')])
  expect(await provider.search('')).toMatchObject([{ id: 'two' }])
  expect(await provider.getDetail('two')).toMatchObject({
    title: 'Listing two'
  })
  expect(detail).not.toHaveBeenCalled()
  expect(await readFile(file, 'utf8')).toBe('{')
})

it('refuses a pending removal when its saved folder changed outside Ember', async () => {
  const one = installed('one')
  await save({ one })
  await provider.sync?.()
  const changed = {
    one: { ...one, installPath: join(mockProfile.name, 'other') }
  }
  await save(changed)
  await expect(provider.uninstall('one')).rejects.toThrow(
    'installation changed'
  )
  expect(await readFile(file, 'utf8')).toBe(JSON.stringify(changed))
  await provider.sync?.()
  expect((await provider.getLibraryEntry('one'))?.installPath).toBe(
    changed.one.installPath
  )
})

it('orders concurrent edits and reloads without losing unrelated records', async () => {
  const one = installed('one')
  const two = installed('two')
  const three = installed('three')
  await save({ one, two })
  await provider.sync?.()
  await save({ one, two, three })
  // These synthetic entries have no files or game directories.
  await Promise.all([
    provider.uninstall('one'),
    provider.sync?.(),
    provider.uninstall('two'),
    provider.sync?.()
  ])
  expect(await provider.listLibrary()).toMatchObject([{ id: 'three' }])
  expect(JSON.parse(await readFile(file, 'utf8'))).toEqual({ three })
  expect(await readdir(mockProfile.name)).toEqual(['astral-games.json'])
})

it('requests the first catalog page once and deduplicates valid rows without changing installs', async () => {
  await save({ one: installed('one') })
  search.mockResolvedValue([
    listing('one'),
    listing('../invalid'),
    { ...listing('two'), title: ' ' },
    listing('two'),
    { ...listing('two'), title: 'Duplicate' }
  ])
  const signal = new AbortController().signal
  expect(await provider.search('', 1, signal)).toMatchObject([
    { id: 'one', title: 'Saved one', installed: true, owned: true },
    { id: 'two', title: 'Listing two', installed: false, owned: true }
  ])
  expect(search).toHaveBeenCalledWith('', 24, signal)
  expect(await provider.search('', 2)).toEqual([])
  expect(search).toHaveBeenCalledTimes(1)
  expect(await provider.getLibraryEntry('two')).toMatchObject({
    gameId: 'two',
    installed: false
  })
  expect(await provider.listLibrary()).toMatchObject([{ id: 'one' }])
  expect((await provider.getDetail('one')).description).toContain(
    'Steam app 123'
  )
  expect(detail).not.toHaveBeenCalled()
})

it('never replaces a full detail record with a later search summary', async () => {
  detail.mockResolvedValueOnce({
    ...listing('two'),
    title: 'Full detail',
    containerId: 'fixture',
    steamId: '456'
  })
  const before = await provider.getDetail('two')
  search.mockResolvedValue([listing('two')])
  expect(await provider.search('  two  ')).toMatchObject([
    { id: 'two', title: 'Full detail' }
  ])
  expect(search).toHaveBeenCalledWith('two', 24, undefined)
  expect(await provider.getDetail('two')).toEqual(before)
  expect(detail).toHaveBeenCalledTimes(1)
})

it('discards cancelled requests before they can cache a partial catalog', async () => {
  const controller = new AbortController()
  search.mockImplementationOnce(() => {
    controller.abort()
    return Promise.resolve([listing('cancelled')])
  })
  await expect(provider.search('', 1, controller.signal)).rejects.toMatchObject(
    {
      name: 'AbortError'
    }
  )
  await expect(provider.search('', 1, controller.signal)).rejects.toMatchObject(
    {
      name: 'AbortError'
    }
  )
  expect(search).toHaveBeenCalledTimes(1)
  expect(await provider.getLibraryEntry('cancelled')).toBeUndefined()
})
