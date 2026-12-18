import { mkdir, readFile, realpath, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { dirSync, type DirResult } from 'tmp'
import { dialog, shell, type BrowserWindow } from 'electron'
import { GameConfig } from 'backend/game_config'
import type { LibraryEntry } from 'common/types/ember'
import { readLaunchSettings, writeLaunchSettings } from '../nativeGame'
import { addLocalGame } from '../official'
import { rememberSteamFolder, scanSteamGames, saveSteamKey } from '../steam'
import { NativeActivity } from '../nativeActivity'
import { NativeSettings } from '../native'
import { windowsWithPid } from '../nativeFocus'
import { discoverGames, scanLibrary, showFolder } from '../nativeLibrary'
import {
  gameId,
  inDirectory,
  launchPatch,
  settingsPatch
} from '../nativeValidation'

jest.mock('electron', () => ({
  app: { getVersion: () => '1.0.0', isPackaged: true },
  dialog: {
    showMessageBox: jest.fn(),
    showSaveDialog: jest.fn(),
    showOpenDialog: jest.fn()
  },
  shell: { openPath: jest.fn() }
}))
jest.mock(
  'electron-store',
  () =>
    class Store {
      get() {
        return {}
      }
      set() {
        return
      }
    }
)
jest.mock('backend/config', () => ({
  GlobalConfig: {
    get: () => ({ getSettings: () => ({ defaultInstallPath: '/games' }) })
  }
}))
jest.mock('backend/constants/paths', () => ({
  appFolder: '/ember',
  userHome: '/home/test'
}))
jest.mock('backend/game_config', () => ({ GameConfig: { get: jest.fn() } }))
jest.mock('../official', () => ({ addLocalGame: jest.fn() }))
jest.mock('../steam', () => ({
  scanSteamGames: jest.fn(),
  rememberSteamFolder: jest.fn(),
  hasSteamKey: () => Promise.resolve(true),
  saveSteamKey: jest.fn()
}))

const windowMock = { on: () => undefined } as unknown as BrowserWindow
let temp: DirResult
let root: string

beforeEach(async () => {
  temp = dirSync({ unsafeCleanup: true })
  root = await realpath(temp.name)
})
afterEach(() => temp.removeCallback())

it('detects local games, skipping helpers, already-managed games and Steam files', async () => {
  const entries = [
    'Play.exe',
    'unins000.exe',
    'Setup.exe',
    'known/title.exe',
    'redist/installer.exe',
    'Example/bin/Example.exe',
    'client/steamapps/another.exe',
    'readme.txt'
  ]
  for (const path of entries) {
    await mkdir(join(root, path, '..'), { recursive: true })
    await writeFile(join(root, path), '')
  }
  const results = await discoverGames(root, new Set([join(root, 'known')]))
  expect(results).toEqual([
    join(root, 'Play.exe'),
    join(root, 'Example/bin/Example.exe')
  ])
})

it('requires explicit selection and native review before registering executables', async () => {
  const file = join(root, 'A_game.exe')
  await writeFile(file, '')
  await expect(scanLibrary(windowMock, [root], new Set(), [])).rejects.toThrow(
    'Select a folder'
  )
  jest.mocked(dialog).showMessageBox.mockResolvedValueOnce({
    response: 1,
    checkboxChecked: false
  })
  expect(await scanLibrary(windowMock, [root], new Set([root]), [])).toEqual({
    [root]: 1
  })
  expect(addLocalGame).not.toHaveBeenCalled()
  jest.mocked(dialog).showMessageBox.mockResolvedValueOnce({
    response: 0,
    checkboxChecked: false
  })
  await scanLibrary(windowMock, [root, root], new Set([root]), [])
  expect(addLocalGame).toHaveBeenCalledTimes(1)
  expect(addLocalGame).toHaveBeenCalledWith(file, 'A game')
  await showFolder(file)
  expect(jest.mocked(shell).openPath.mock.calls).toEqual([[root]])
})

it('delegates Steam detection to its provider and never registers titles as local executables', async () => {
  await mkdir(join(root, 'steamapps'))
  await writeFile(join(root, 'Example.exe'), '')
  jest.mocked(scanSteamGames).mockResolvedValue([])
  await scanLibrary(windowMock, [root], new Set([root]), [])
  expect(rememberSteamFolder).toHaveBeenCalledWith(root)
  expect(scanSteamGames).toHaveBeenCalledWith([root])
  expect(addLocalGame).not.toHaveBeenCalled()
})

it('keeps exports free of secrets and refuses renderer-provided paths', async () => {
  const native = new NativeSettings(windowMock)
  const path = join(root, 'settings.json')
  jest
    .mocked(dialog)
    .showSaveDialog.mockResolvedValue({ canceled: false, filePath: path })
  await native.save({ steamApiKey: 'test', theme: 'midnight' })
  expect(saveSteamKey).toHaveBeenCalledWith('test')
  expect(native.current).toEqual({ steamApiKeySaved: true, theme: 'midnight' })
  await native.run('export')
  expect(JSON.parse(await readFile(path, 'utf8'))).toEqual({
    theme: 'midnight'
  })
  await expect(
    native.save({ downloadPathByProvider: { epic: root } })
  ).rejects.toThrow()
  jest
    .mocked(dialog)
    .showOpenDialog.mockResolvedValue({ canceled: false, filePaths: [root] })
  await native.pickFolder()
  await native.save({ downloadPathByProvider: { epic: root } })
  expect(native.installPath('epic')).toBe(root)
})

it('does not grant new filesystem or OS startup permissions from an imported file', async () => {
  const preferences = new NativeSettings(windowMock)
  const path = join(root, 'settings.json')
  await writeFile(
    path,
    JSON.stringify({
      startOnBoot: true,
      downloadPathByProvider: { gog: root },
      theme: 'contrast',
      steamApiKey: 'never-import'
    })
  )
  jest
    .mocked(dialog)
    .showOpenDialog.mockResolvedValue({ canceled: false, filePaths: [path] })
  await preferences.run('import')
  expect(preferences.current).toEqual({
    theme: 'contrast',
    steamApiKeySaved: false
  })
  expect(saveSteamKey).not.toHaveBeenCalled()
})

it('keeps install history and completed sessions local to the selected provider, account and title', async () => {
  const detail = {
    title: 'Title',
    provider: 'gog' as const,
    id: '123',
    installed: true,
    owned: true,
    tags: [],
    description: '',
    gallery: [],
    developers: [],
    publishers: [],
    languages: [],
    genres: []
  }
  const log = new NativeActivity(root, 'gog', 'one', '123')
  await log.log({ label: 'Installed' })
  await log.log({ startedAt: Date.now() - 120000 })
  const history = await new NativeActivity(root, 'gog', 'one', '123').include(
    detail
  )
  expect(history.sessions).toMatchObject([{ durationMinutes: 2 }])
  expect(history.events).toMatchObject([{ label: 'Installed' }])
  expect(
    (await new NativeActivity(root, 'gog', 'two', '123').include(detail))
      .sessions
  ).toEqual([])
  expect(
    (await new NativeActivity(root, 'epic', 'one', '123').include(detail))
      .events
  ).toEqual([])
})

it('extracts numeric window and process IDs only, never commands or titles', () => {
  expect(
    windowsWithPid(
      '0x0043 2 1024 host Game\n0x0024 -1 0 host Desktop\n0x00 1 other host Text\nbad'
    )
  ).toEqual([{ window: '0x0043', pid: '1024' }])
})

it('validates file names, launch fields, folder traversal, and download limits', () => {
  expect(gameId.safeParse('../../outside').success).toBe(false)
  expect(gameId.safeParse('..\\outside').success).toBe(false)
  expect(gameId.safeParse('game-12').success).toBe(true)
  expect(inDirectory(root, join(root, 'game.exe'))).toBe(true)
  expect(inDirectory(root, join(root, '..', 'game.exe'))).toBe(false)
  expect(settingsPatch.safeParse({ concurrentDownloads: 7 }).success).toBe(
    false
  )
  expect(launchPatch.safeParse({ beforeLaunchScriptPath: 'bad' }).success).toBe(
    false
  )
  expect(launchPatch.safeParse({ resolution: '1920x1080' }).success).toBe(true)
  expect(
    launchPatch.safeParse({ environment: { 'bad key': 'bad' } }).success
  ).toBe(false)
})
function gameFixture(provider: LibraryEntry['provider'] = 'gog') {
  const game: LibraryEntry = {
    gameId: '42',
    provider,
    installed: true,
    installPath: root,
    favorite: false,
    collections: [],
    playtimeMinutes: 0,
    updateAvailable: false
  }
  const storage = {
    config: {},
    getSettings: () => Promise.resolve(storage.config),
    flush: jest.fn()
  }
  jest.mocked(GameConfig).get.mockReturnValue(storage as unknown as GameConfig)
  return { game, storage }
}

it('saves only mapped launch fields and round-trips the manager settings', async () => {
  const { game, storage } = gameFixture()
  const update = {
    resolution: '1920x1080',
    gamescope: true,
    fullscreen: true,
    mangoHud: true,
    gameMode: true
  }
  await writeLaunchSettings(windowMock, game, update)
  expect(storage.flush).toHaveBeenCalledTimes(1)
  expect(storage.config).toMatchObject({
    gamescope: {
      gameWidth: '1920',
      gameHeight: '1080',
      windowType: 'fullscreen',
      enableUpscaling: true
    },
    showMangohud: true,
    useGameMode: true
  })
  expect(await readLaunchSettings(game)).toMatchObject(update)
  await writeLaunchSettings(windowMock, game, {
    resolution: '',
    fullscreen: false
  })
  expect(await readLaunchSettings(game)).toMatchObject({
    resolution: '',
    fullscreen: false,
    gameMode: true
  })
})

it('requires a trusted native confirmation for executable and environment edits', async () => {
  const { game, storage } = gameFixture()
  const file = join(root, 'custom.exe')
  await writeFile(file, '')
  await expect(
    writeLaunchSettings(windowMock, game, { executable: '../elsewhere.exe' })
  ).rejects.toThrow('inside this game folder')
  jest.mocked(dialog).showMessageBox.mockResolvedValueOnce({
    response: 1,
    checkboxChecked: false
  })
  await expect(
    writeLaunchSettings(windowMock, game, { executable: file })
  ).rejects.toThrow('unchanged')
  expect(storage.flush).not.toHaveBeenCalled()
  jest.mocked(dialog).showMessageBox.mockResolvedValueOnce({
    response: 0,
    checkboxChecked: false
  })
  await writeLaunchSettings(windowMock, game, {
    executable: file,
    environment: { MODE: 'native' }
  })
  expect(storage.flush).toHaveBeenCalledTimes(1)
  expect(await readLaunchSettings(game)).toMatchObject({
    executable: file,
    environment: { MODE: 'native' }
  })
})

it('never writes local launch settings for Steam or uninstalled titles', async () => {
  const { game, storage } = gameFixture('steam')
  expect(await readLaunchSettings(game)).toEqual({})
  await expect(
    writeLaunchSettings(windowMock, game, { arguments: '-fullscreen' })
  ).rejects.toThrow()
  await expect(
    writeLaunchSettings(
      windowMock,
      { ...game, provider: 'gog', installed: false },
      { mangoHud: true }
    )
  ).rejects.toThrow()
  expect(storage.flush).not.toHaveBeenCalled()
})
