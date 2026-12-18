import { type BrowserWindow } from 'electron'
import { pathToFileURL } from 'node:url'
import { join } from 'node:path'
import { publicDir } from 'backend/constants/paths'
import { initEmberBridge } from '../ipc'
import { EmberRuntime } from '../runtime'
import { allProviders, getProvider } from '../registry'
import type { Provider } from '../types'
import type { GameSummary, LibraryEntry } from 'common/types/ember'

const mockHandlers = new Map<
  string,
  (event: unknown, ...args: unknown[]) => unknown
>()

jest.mock('electron', () => ({
  app: { isPackaged: true },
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
jest.mock('../registry', () => ({
  allProviders: jest.fn(),
  getProvider: jest.fn()
}))
jest.mock('../official', () => ({
  registerBuiltins: jest.fn(),
  listTasks: () => [],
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
    current = {}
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
const windowMock = {
  webContents: contents,
  isDestroyed: () => false,
  once: jest.fn(),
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
