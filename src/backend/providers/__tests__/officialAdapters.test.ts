import { realpath } from 'node:fs/promises'
import { dirname } from 'node:path'
import { addLocalGame, createManagedProvider } from '../official'
import { queueInstall } from '../officialQueue'
import { launchEventCallback } from 'backend/launcher'
import type { GameInfo } from 'common/types'

const mockLocal: GameInfo[] = []
const mockGames: GameInfo[] = []
const mockInstalls: GameInfo['install'][] = []
const mockUninstall = jest.fn()

jest.mock('electron', () => ({
  app: { getLocale: () => 'en-US', getLocaleCountryCode: () => 'US' }
}))
jest.mock('backend/constants/key_value_stores', () => ({
  tsStore: { raw_store: {} }
}))
jest.mock('backend/launcher', () => ({ launchEventCallback: jest.fn() }))
jest.mock('backend/online_monitor', () => ({ isOnline: () => false }))
jest.mock('backend/storeManagers', () => {
  const manager = {
    addNewApp: (info: GameInfo) => mockLocal.push(info),
    getGame: () => ({ uninstall: mockUninstall }),
    refresh: () => Promise.resolve(null),
    listUpdateableGames: () => Promise.resolve(['7'])
  }
  return {
    libraryManagerMap: {
      gog: manager,
      legendary: manager,
      nile: manager,
      sideload: manager
    }
  }
})
jest.mock('backend/storeManagers/sideload/electronStores', () => ({
  libraryStore: { get: () => mockLocal }
}))
jest.mock('backend/storeManagers/gog/electronStores', () => ({
  libraryStore: { get: () => mockGames },
  installedGamesStore: { get: () => mockInstalls },
  configStore: { get_nodefault: () => ({ username: 'Test User' }) }
}))
jest.mock('backend/storeManagers/gog/user', () => ({
  GOGUser: { isLoggedIn: () => true }
}))
jest.mock('backend/storeManagers/legendary/electronStores', () => ({
  libraryStore: { get: () => mockGames }
}))
jest.mock('backend/storeManagers/legendary/user', () => ({
  LegendaryUser: { isLoggedIn: () => true }
}))
jest.mock('backend/storeManagers/nile/electronStores', () => ({
  libraryStore: { get: () => mockGames }
}))
jest.mock('backend/storeManagers/nile/user', () => ({
  NileUser: { isLoggedIn: () => ({ name: 'Test User' }) }
}))
jest.mock('../officialWindows', () => ({}))
jest.mock('../steam', () => ({}))
jest.mock('../officialQueue', () => ({ queueInstall: jest.fn() }))

beforeEach(() => {
  mockLocal.length = 0
  mockGames.length = 0
  mockInstalls.length = 0
})

it('merges separate GOG caches, honors updates, and rejects unknown installations', async () => {
  const provider = createManagedProvider('gog')
  const game: GameInfo = {
    runner: 'gog',
    app_name: '7',
    title: 'Example',
    art_square: '',
    art_cover: '',
    install: {},
    canRunOffline: true,
    is_installed: false,
    is_linux_native: true
  }
  mockGames.push(
    game,
    { ...game, app_name: 'gog-redist' },
    { ...game, app_name: '8', install: { is_dlc: true } }
  )
  mockInstalls.push({
    appName: '7',
    install_path: process.cwd(),
    install_size: '3 GiB'
  })
  await provider.sync?.()
  const games = await provider.listLibrary()
  expect(games).toHaveLength(1)
  expect(games[0]).toMatchObject({
    id: '7',
    installed: true,
    owned: true,
    sizeBytes: 3 * 1024 ** 3
  })
  expect(await provider.listEntries?.()).toHaveLength(1)
  expect(await provider.getLibraryEntry('7')).toMatchObject({
    updateAvailable: true
  })
  expect(await provider.getLibraryEntry('8')).toMatchObject({ gameId: '8' })
  expect(() =>
    provider.install('999', { platform: 'windows', path: process.cwd() })
  ).toThrow('missing')
  expect(() =>
    provider.install('7', { platform: 'windows', path: process.cwd() })
  ).toThrow('unavailable')
  provider.update('7')
  expect(queueInstall).toHaveBeenCalledWith(
    expect.objectContaining({ type: 'update' }),
    expect.any(Function)
  )
  expect(game.is_installed).toBe(false)
})

it.each([
  ['gog', 'gog', true, 'linux'],
  ['gog', 'gog', false, 'windows'],
  ['amazon', 'nile', false, 'Windows'],
  ['epic', 'legendary', false, 'Windows']
] as const)(
  'passes %s games through the %s manager with native flag %s',
  async (providerId, runner, native, platform) => {
    const provider = createManagedProvider(providerId)
    mockGames.push({
      runner,
      app_name: '42',
      title: 'Example',
      art_square: '',
      art_cover: '',
      install: {},
      canRunOffline: true,
      is_installed: false,
      is_linux_native: native
    })
    await provider.listLibrary()
    provider.install('42', { platform: 'linux', path: process.cwd() })
    expect(jest.mocked(queueInstall).mock.calls.at(-1)?.[0]).toMatchObject({
      type: 'install',
      params: { runner, appName: '42', platformToInstall: platform }
    })
    await expect(provider.launch('42')).rejects.toThrow('not installed')
  }
)

it('registers a real file through sideload without executing it and rejects duplicate or Steam paths', async () => {
  const provider = createManagedProvider('local')
  const file = await realpath(process.execPath)
  const game = await addLocalGame(file, 'Fixture')
  expect(provider.capabilities.has('install')).toBe(false)
  expect(await provider.listLibrary()).toEqual([game])
  expect((await provider.getLibraryEntry(game.id))?.installPath).toBe(
    dirname(file)
  )
  await expect(addLocalGame(file, 'Duplicate')).rejects.toThrow(
    'already in your library'
  )
  await expect(
    addLocalGame(process.cwd() + '/steamapps/common/Game.exe', 'Steam game')
  ).rejects.toThrow('local game')
  expect(launchEventCallback).not.toHaveBeenCalled()
  jest.mocked(launchEventCallback).mockResolvedValue({ status: 'done' })
  expect(await provider.launch(game.id)).toBe(0)
  expect(launchEventCallback).toHaveBeenCalledWith(
    expect.objectContaining({ appName: game.id, runner: 'sideload' })
  )
  mockUninstall.mockResolvedValue({})
  await provider.uninstall(game.id)
  expect(mockUninstall).toHaveBeenCalledWith({
    shouldRemovePrefix: false,
    deleteFiles: false
  })
})
