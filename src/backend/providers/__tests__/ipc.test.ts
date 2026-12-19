import { type BrowserWindow } from 'electron'
import type { AppUpdater } from 'electron-updater'
import { EventEmitter } from 'node:events'
import { pathToFileURL } from 'node:url'
import { join } from 'node:path'
import { publicDir } from 'backend/constants/paths'
import { sendFrontendMessage } from 'backend/ipc'
import { onConnectivityChange } from 'backend/online_monitor'
import { getIndexInfo, fetchIndex } from 'backend/updates/databaseSource'
import { buildIndex } from 'backend/updates/databaseWorker'
import {
  getInstaller,
  isValidArtifact,
  recheckDownload
} from 'backend/updates/installer'
import { setUpdateRestarting } from 'backend/updates/restart'
import { initEmberBridge } from '../ipc'
import { LocalDetection } from '../localDetection'
import { hasActiveTransfers, hasRunningLaunches, listTasks } from '../official'
import { EmberRuntime } from '../runtime'
import { allProviders, getProvider } from '../registry'
import type { Provider } from '../types'
import type {
  EmberBridge,
  GameSummary,
  LibraryEntry,
  Settings
} from 'common/types/ember'

const mockHandlers = new Map<
  string,
  (event: unknown, ...args: unknown[]) => unknown
>()

jest.mock('electron', () => ({
  app: { isPackaged: true, getVersion: () => '2.22.4' },
  net: { isOnline: () => true }
}))
jest.mock('backend/ipc', () => ({
  addHandler: (name: string, handler: (...params: unknown[]) => unknown) =>
    mockHandlers.set(name, handler),
  sendFrontendMessage: jest.fn()
}))
jest.mock('backend/constants/paths', () => ({
  appFolder: 'Example profile',
  publicDir: 'Example Ember'
}))
jest.mock('backend/online_monitor', () => ({
  isOnline: () => false,
  onConnectivityChange: jest.fn()
}))
// Exercise the actual update controllers behind IPC. Replace all external
// services, filesystem storage, workers and the installer.
jest.mock('backend/updates/installer', () => ({
  getInstaller: jest.fn(),
  isValidArtifact: jest.fn(),
  recheckDownload: jest.fn()
}))
jest.mock('backend/updates/databaseCache', () => ({
  DatabaseCache: class {
    read = jest.fn()
    lastCheck = jest.fn()
    touch = jest.fn()
    save = jest.fn()
  }
}))
jest.mock('backend/updates/databaseSource', () => ({
  getIndexInfo: jest.fn(),
  fetchIndex: jest.fn()
}))
jest.mock('backend/updates/databaseWorker', () => ({ buildIndex: jest.fn() }))
jest.mock('../registry', () => ({
  allProviders: jest.fn(),
  getProvider: jest.fn()
}))
jest.mock('../official', () => ({
  registerBuiltins: jest.fn(),
  listTasks: jest.fn(),
  hasActiveTransfers: jest.fn(),
  hasRunningLaunches: jest.fn(),
  subscribeTasks: () => jest.fn(),
  setDownloadLimit: jest.fn()
}))
jest.mock('../nativeLibrary', () => ({}))
jest.mock('../nativeActivity', () => ({
  NativeActivity: class NativeActivity {
    include<T>(detail: T) {
      return Promise.resolve(detail)
    }
    log() {
      return Promise.resolve()
    }
  }
}))
jest.mock('../nativeGame', () => ({}))
jest.mock('../native', () => ({
  NativeSettings: class NativeSettings {
    current: Partial<Settings> = {}
    save(patch: Partial<Settings>) {
      this.current = { ...this.current, ...patch }
      return Promise.resolve()
    }
    refreshKey() {
      return Promise.resolve()
    }
    installPath() {
      return '/games'
    }
  }
}))

const url = pathToFileURL(join(publicDir, 'index.html')).href
const contents = { mainFrame: { url }, getURL: () => url }
const listenOnce = jest.fn<void, [string, () => void]>()
const windowMock = {
  webContents: contents,
  isDestroyed: () => false,
  once: listenOnce,
  minimize: jest.fn()
} as unknown as BrowserWindow
const baseGame: GameSummary = {
  title: 'Example',
  id: '123',
  provider: 'gog',
  tags: [],
  installed: true,
  owned: true
}
let provider: Provider

beforeEach(() => {
  jest.useFakeTimers()
  jest.mocked(listTasks).mockReturnValue([])
  contents.mainFrame.url = url + '#/library'
  provider = {
    id: 'gog',
    displayName: 'GOG',
    capabilities: new Set(['library', 'launch', 'search']),
    refreshAccount: () =>
      Promise.resolve({
        provider: 'gog',
        connected: true,
        capabilities: ['library']
      }),
    listLibrary: jest.fn().mockResolvedValue([baseGame]),
    listEntries: () => Promise.resolve([]),
    getLibraryEntry: jest.fn(),
    getDetail: jest.fn(),
    launch: jest.fn().mockResolvedValue(0),
    authenticate: jest.fn(),
    disconnect: jest.fn(),
    search: jest.fn(),
    uninstall: jest.fn(),
    install: jest.fn(),
    update: jest.fn()
  }
  jest.mocked(allProviders).mockReturnValue([provider])
  jest.mocked(getProvider).mockReturnValue(provider)
})
afterEach(() => jest.useRealTimers())

describe('update commands through the desktop bridge', () => {
  const originalCI = process.env.CI
  const event = { sender: contents, senderFrame: contents.mainFrame }
  type Channel = 'snapshot' | 'native' | 'settings' | 'action' | 'download'

  function call<K extends Channel>(
    name: K,
    ...args: Parameters<EmberBridge[K]>
  ) {
    return mockHandlers.get('ember:' + name)!(event, ...args) as ReturnType<
      EmberBridge[K]
    >
  }

  function start(ci = 'test') {
    process.env.CI = ci
    initEmberBridge(windowMock, Promise.resolve())
    return jest.mocked(onConnectivityChange).mock.calls[0][0]
  }

  afterEach(() => {
    if (originalCI === undefined) delete process.env.CI
    else process.env.CI = originalCI
    setUpdateRestarting(false)
    jest.restoreAllMocks()
  })

  it('sends refreshed database details to the trusted shell and applies the new rows', async () => {
    const apply = jest
      .spyOn(LocalDetection.prototype, 'applyIndex')
      .mockImplementation(async (_rows, persist) => {
        await persist?.()
      })
    const rows = [['123', 'Example', 'Example.exe']]
    jest
      .mocked(getIndexInfo)
      .mockResolvedValue({ blob: '1'.repeat(40), size: 1 })
    jest.mocked(fetchIndex).mockResolvedValue(Uint8Array.of(1))
    jest
      .mocked(buildIndex)
      .mockResolvedValue({ json: JSON.stringify(rows), count: rows.length })
    start()
    await call('snapshot')
    const outside = { ...event, senderFrame: { ...contents.mainFrame } }
    for (const action of [
      'refresh-database',
      'check-updates',
      'restart-update'
    ]) {
      expect(() => mockHandlers.get('ember:native')!(outside, action)).toThrow(
        'Invalid Ember IPC origin.'
      )
    }
    expect(getIndexInfo).not.toHaveBeenCalled()
    expect(getInstaller).not.toHaveBeenCalled()
    await call('native', 'refresh-database')
    expect(apply).toHaveBeenCalledWith(rows, expect.any(Function))
    const next = await call('snapshot')
    expect(next).toMatchObject({
      appUpdate: { phase: 'idle' },
      databaseUpdate: {
        phase: 'current',
        count: 1,
        checkedAt: Date.now(),
        updatedAt: Date.now()
      }
    })
    await jest.advanceTimersByTimeAsync(100)
    expect(sendFrontendMessage).toHaveBeenCalledWith('ember:change', next)
  })

  it('respects connectivity, cancels lookups on opt-out and leaves launcher checks independent', async () => {
    const connectivity = start()
    await call('snapshot')
    connectivity('offline')
    connectivity('check-online')
    expect((await call('snapshot')).offline).toBe(true)
    await expect(call('native', 'check-updates')).resolves.toMatch(/internet/)
    await expect(call('native', 'refresh-database')).resolves.toMatch(
      /internet/
    )
    expect(getInstaller).not.toHaveBeenCalled()
    expect(getIndexInfo).not.toHaveBeenCalled()

    connectivity('online')
    jest.mocked(getIndexInfo).mockImplementationOnce(
      (_blob, signal) =>
        new Promise((resolve) =>
          signal.addEventListener('abort', () => resolve(undefined), {
            once: true
          })
        )
    )
    const pending = call('native', 'refresh-database')
    await jest.advanceTimersByTimeAsync(0)
    expect((await call('snapshot')).databaseUpdate?.phase).toBe('checking')
    await call('settings', { localMetadata: false })
    expect(jest.mocked(getIndexInfo).mock.calls[0][1].aborted).toBe(true)
    await pending
    await call('native', 'refresh-database')
    await call('native', 'check-updates')
    expect(getInstaller).toHaveBeenCalledTimes(1)
    expect(getIndexInfo).toHaveBeenCalledTimes(1)
    expect(fetchIndex).not.toHaveBeenCalled()
    expect(await call('snapshot')).toMatchObject({
      offline: false,
      settings: { localMetadata: false },
      databaseUpdate: { phase: 'disabled' }
    })
    await call('settings', { localMetadata: true })
    await call('native', 'refresh-database')
    expect(getIndexInfo).toHaveBeenCalledTimes(2)
    expect((await call('snapshot')).databaseUpdate?.phase).toBe('current')
  })

  it('keeps isolated e2e profiles off the database network, even after reconnection', async () => {
    const connectivity = start('e2e')
    await call('snapshot')
    connectivity('offline')
    connectivity('online')
    await call('settings', { localMetadata: true })
    await call('native', 'refresh-database')
    await jest.advanceTimersByTimeAsync(60_000)
    expect(getIndexInfo).not.toHaveBeenCalled()
    expect(fetchIndex).not.toHaveBeenCalled()
    expect((await call('snapshot')).offline).toBe(false)
  })

  it('runs background checks in normal profiles and stops them when the window closes', async () => {
    const installer = Object.assign(new EventEmitter(), {
      checkForUpdates: jest.fn().mockResolvedValue({ isUpdateAvailable: false })
    })
    jest
      .mocked(getInstaller)
      .mockResolvedValue(installer as unknown as AppUpdater)
    start()
    await call('snapshot')
    await jest.advanceTimersByTimeAsync(60_000)
    expect(await call('snapshot')).toMatchObject({
      appUpdate: { phase: 'current' },
      databaseUpdate: { phase: 'current' }
    })
    const close = listenOnce.mock.calls.find(
      ([event]) => event === 'closed'
    )![1]
    close()
    await jest.advanceTimersByTimeAsync(25 * 60 * 60 * 1000)
    expect(installer.checkForUpdates).toHaveBeenCalledTimes(1)
    expect(getIndexInfo).toHaveBeenCalledTimes(1)
  })

  async function readyUpdate() {
    const release = { version: '2.22.5' }
    const installer = Object.assign(new EventEmitter(), {
      checkForUpdates: jest.fn().mockResolvedValue({
        isUpdateAvailable: true,
        updateInfo: release
      }),
      downloadUpdate: jest.fn(),
      quitAndInstall: jest.fn()
    })
    let finish!: () => void
    installer.downloadUpdate.mockReturnValue(
      new Promise<void>((resolve) => {
        finish = resolve
      })
    )
    jest
      .mocked(getInstaller)
      .mockResolvedValue(installer as unknown as AppUpdater)
    jest.mocked(isValidArtifact).mockReturnValue(true)
    jest.mocked(recheckDownload).mockResolvedValue(true)
    start()
    await call('snapshot')
    const check = call('native', 'check-updates')
    await jest.advanceTimersByTimeAsync(0)
    installer.emit('download-progress', { percent: 42 })
    await jest.advanceTimersByTimeAsync(100)
    const downloading = await call('snapshot')
    expect(downloading.appUpdate).toMatchObject({
      ...release,
      phase: 'downloading',
      percent: 42
    })
    expect(sendFrontendMessage).toHaveBeenCalledWith(
      'ember:change',
      downloading
    )
    await call('native', 'restart-update')
    expect(installer.quitAndInstall).not.toHaveBeenCalled()
    installer.emit('update-downloaded', release)
    finish()
    await check
    expect((await call('snapshot')).appUpdate).toMatchObject({
      ...release,
      phase: 'ready'
    })
    return installer
  }

  it('blocks restart while games or transfers run and prevents new work during restart', async () => {
    const installer = await readyUpdate()
    const restart = () => call('native', 'restart-update')
    jest.mocked(hasActiveTransfers).mockReturnValueOnce(true)
    await expect(restart()).resolves.toMatch(/downloads/)
    jest.mocked(hasRunningLaunches).mockReturnValueOnce(true)
    await expect(restart()).resolves.toMatch(/running games/)
    let exit!: (code: number) => void
    jest.mocked(provider).launch.mockReturnValueOnce(
      new Promise((resolve) => {
        exit = resolve
      })
    )
    const playing = call('action', 'gog', '123', 'play')
    expect((await call('snapshot')).running).toHaveLength(1)
    await expect(restart()).resolves.toMatch(/running games/)
    expect(recheckDownload).not.toHaveBeenCalled()
    expect(installer.quitAndInstall).not.toHaveBeenCalled()
    exit(0)
    await playing
    await restart()
    expect(installer.quitAndInstall).toHaveBeenCalledTimes(1)
    expect((await call('snapshot')).appUpdate?.phase).toBe('installing')
    await expect(call('action', 'gog', '123', 'play')).rejects.toThrow(
      'restarting'
    )
    await expect(call('download', 'task', 'resume')).rejects.toThrow(
      'restarting'
    )
  })

  it('permits restart only if the paused task belongs to the pending job', async () => {
    let finish!: () => void
    const pending = new Promise<void>((resolve) => {
      finish = resolve
    })
    provider = {
      ...provider,
      capabilities: new Set(['library', 'update']),
      async *update() {
        await pending
        yield { type: 'phase', phase: 'cancelled' }
      }
    }
    jest.mocked(allProviders).mockReturnValue([provider])
    jest.mocked(getProvider).mockReturnValue(provider)
    const installer = await readyUpdate()
    const updating = call('action', 'gog', '123', 'update')
    await jest.advanceTimersByTimeAsync(0)
    const paused = {
      id: 'task',
      state: 'paused',
      provider: 'gog',
      bytesDone: 5,
      bytesTotal: 10,
      speedBps: 0,
      queuePosition: 1
    } as const
    jest.mocked(listTasks).mockReturnValue([{ ...paused, gameId: '456' }])
    await expect(call('native', 'restart-update')).resolves.toMatch(/downloads/)
    expect(installer.quitAndInstall).not.toHaveBeenCalled()
    jest.mocked(listTasks).mockReturnValue([{ ...paused, gameId: '123' }])
    await call('native', 'restart-update')
    expect(installer.quitAndInstall).toHaveBeenCalledTimes(1)
    finish()
    await updating
  })
})

it('exposes the bridge to the local top frame only, even if a child has the same URL', async () => {
  initEmberBridge(windowMock, Promise.resolve())
  const handler = mockHandlers.get('ember:snapshot')!
  const event = { sender: contents, senderFrame: contents.mainFrame }
  await expect(handler(event)).resolves.toMatchObject({ games: [baseGame] })
  expect(() => handler({ ...event, sender: { ...contents } })).toThrow(
    'Invalid Ember IPC origin.'
  )
  expect(() =>
    handler({ ...event, senderFrame: { ...contents.mainFrame } })
  ).toThrow('Invalid Ember IPC origin.')
  contents.mainFrame.url = 'https://example.org/' + url
  expect(() => handler(event)).toThrow('Invalid Ember IPC origin.')
  contents.mainFrame.url = url + '.other'
  expect(() => handler(event)).toThrow('Invalid Ember IPC origin.')
})

it('restricts local metadata channels to the trusted frame and current local games', async () => {
  initEmberBridge(windowMock, Promise.resolve())
  const event = { sender: contents, senderFrame: contents.mainFrame }
  for (const name of ['local-candidates', 'local-match', 'local-source']) {
    const call = mockHandlers.get('ember:' + name)!
    expect(() =>
      call({ ...event, senderFrame: { ...contents.mainFrame } }, '123')
    ).toThrow('Invalid Ember IPC origin.')
    await expect(call(event, '123', 'clear')).rejects.toThrow(
      'Game unavailable'
    )
    await expect(call(event, '../invalid', 'clear')).rejects.toThrow()
  }
})

it('reads the local cache first, keeps it through failures, and checks capabilities before mutating', async () => {
  provider.listCachedLibrary = jest.fn().mockResolvedValue([baseGame])
  jest.mocked(provider).listLibrary.mockRejectedValue(new Error('Offline'))
  const runtime = new EmberRuntime(windowMock, jest.fn())
  expect((await runtime.snapshot()).games).toEqual([baseGame])
  expect(jest.mocked(provider).listLibrary.mock.calls).toHaveLength(0)
  await expect(runtime.refresh('gog')).rejects.toThrow('Offline')
  expect((await runtime.snapshot()).games).toEqual([baseGame])
  await expect(runtime.action('gog', '123', 'uninstall')).rejects.toThrow(
    'not supported'
  )
  await expect(runtime.action('gog', 'unknown', 'play')).rejects.toThrow(
    'Game unavailable'
  )
  await expect(runtime.action('gog', '../123', 'play')).rejects.toThrow()
  expect(jest.mocked(provider).uninstall.mock.calls).toHaveLength(0)
  expect(jest.mocked(provider).launch.mock.calls).toHaveLength(0)
})

it('does not relaunch a running game and clears the playing state on exit', async () => {
  let exit!: (code: number) => void
  jest.mocked(provider).launch.mockImplementation(
    () =>
      new Promise((resolve) => {
        exit = resolve
      })
  )
  const runtime = new EmberRuntime(windowMock, jest.fn())
  await runtime.snapshot()
  const play = runtime.action('gog', '123', 'play')
  expect((await runtime.snapshot()).running).toEqual([
    { provider: 'gog', gameId: '123' }
  ])
  await runtime.action('gog', '123', 'play')
  await expect(runtime.action('gog', '123', 'uninstall')).rejects.toThrow(
    'Close this game'
  )
  expect(jest.mocked(provider).launch.mock.calls).toHaveLength(1)
  expect(jest.mocked(windowMock).minimize.mock.calls).toHaveLength(1)
  exit(0)
  await play
  expect((await runtime.snapshot()).running).toEqual([])
})

it('cancels stale store queries, and refuses an unowned offer for installation', async () => {
  const runtime = new EmberRuntime(windowMock, jest.fn())
  await runtime.snapshot()
  const result = { ...baseGame, id: 'offer', installed: false, owned: false }
  let first!: AbortSignal
  jest.mocked(provider).search.mockImplementation((term, _page, signal) => {
    if (term === 'one') {
      first = signal!
      return new Promise((_resolve, reject) =>
        signal!.addEventListener('abort', () => reject(new Error()))
      )
    }
    return Promise.resolve([result])
  })
  const stale = runtime.search('one')
  await Promise.resolve()
  expect(await runtime.search('two')).toEqual([result])
  expect(first.aborted).toBe(true)
  expect(await stale).toEqual([])
  await expect(runtime.action('gog', 'offer', 'install')).rejects.toThrow()
  expect(jest.mocked(provider).install.mock.calls).toHaveLength(0)
})

it('permits owned DLC installs only when the provider confirms ownership', async () => {
  const addon = { ...baseGame, id: 'addon', installed: false }
  provider = { ...provider, capabilities: new Set(['library', 'install']) }
  jest.mocked(getProvider).mockReturnValue(provider)
  jest.mocked(allProviders).mockReturnValue([provider])
  jest.mocked(provider).getDetail.mockResolvedValue({
    ...baseGame,
    description: '',
    gallery: [],
    developers: [],
    publishers: [],
    genres: [],
    languages: [],
    dlc: [addon]
  })
  const entry: LibraryEntry = {
    gameId: 'addon',
    provider: 'gog',
    installed: false,
    collections: [],
    playtimeMinutes: 0,
    favorite: false,
    updateAvailable: false
  }
  jest
    .mocked(provider)
    .getLibraryEntry.mockResolvedValueOnce(undefined)
    .mockResolvedValueOnce(entry)
  jest.mocked(provider).install.mockImplementation(async function* () {
    yield await Promise.resolve({
      type: 'done' as const,
      installPath: '/games'
    })
  })
  const runtime = new EmberRuntime(windowMock, jest.fn())
  await runtime.detail('gog', '123')
  await expect(runtime.action('gog', 'addon', 'install')).rejects.toThrow()
  await runtime.action('gog', 'addon', 'install')
  expect(jest.mocked(provider).install.mock.calls).toHaveLength(1)
})
