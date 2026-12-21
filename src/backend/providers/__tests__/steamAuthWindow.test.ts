import { EventEmitter } from 'node:events'
import {
  signInToSteam,
  SteamSignInError,
  steamSignInMessage,
  steamSignInMessages
} from '../steamAuth'

type Intercept = (
  request: { url: string; resourceType: string },
  respond: (decision: { cancel: boolean }) => void
) => void

const windows: MockWindow[] = []
let creationError: Error | undefined
let loadError: Error | undefined
let network: jest.SpiedFunction<typeof fetch>

class MockWindow extends EventEmitter {
  loaded = ''
  destroyed = false
  intercept: Intercept | null = null
  webContents = Object.assign(new EventEmitter(), {
    setWindowOpenHandler: jest.fn(),
    session: Object.assign(new EventEmitter(), {
      setPermissionCheckHandler: jest.fn(),
      setPermissionRequestHandler: jest.fn(),
      webRequest: {
        onBeforeRequest: (handler: Intercept | null) => {
          this.intercept = handler
        }
      }
    })
  })

  constructor(readonly options: Electron.BrowserWindowConstructorOptions) {
    super()
    if (creationError) throw creationError
    windows.push(this)
  }
  loadURL(url: string) {
    this.loaded = url
    return loadError ? Promise.reject(loadError) : Promise.resolve()
  }
  isDestroyed() {
    return this.destroyed
  }
  destroy() {
    this.destroyed = true
    this.emit('closed')
  }
  navigation(event: string, url: string, isMainFrame = true) {
    const preventDefault = jest.fn()
    this.webContents.emit(event, { url, isMainFrame, preventDefault }, url)
    return preventDefault.mock.calls.length > 0
  }
  blocked(url: string, resourceType = 'mainFrame') {
    let cancelled: boolean | undefined
    this.intercept?.({ url, resourceType }, ({ cancel }) => {
      cancelled = cancel
    })
    return cancelled
  }
  fail(code: number, main = true, url = this.loaded) {
    this.webContents.emit('did-fail-load', {}, code, 'load failure', url, main)
  }
}

jest.mock('electron', () => ({
  get BrowserWindow() {
    return MockWindow
  }
}))

const steamId = '76561198000000001'
const endpoint = 'https://steamcommunity.com/openid/login'

function start() {
  const login = signInToSteam()
  const win = windows[windows.length - 1]
  const target = new URL(win.loaded).searchParams.get('openid.return_to')!
  const callback = new URL(target)
  callback.search = new URLSearchParams({
    'openid.ns': 'http://specs.openid.net/auth/2.0',
    'openid.mode': 'id_res',
    'openid.op_endpoint': endpoint,
    'openid.identity': 'https://steamcommunity.com/openid/id/' + steamId,
    'openid.claimed_id': 'https://steamcommunity.com/openid/id/' + steamId,
    'openid.return_to': target,
    'openid.response_nonce': new Date().toISOString().slice(0, 19) + 'Zfixture',
    'openid.assoc_handle': 'example',
    'openid.signed':
      'signed,op_endpoint,claimed_id,identity,return_to,response_nonce,assoc_handle',
    'openid.sig': 'fixture'
  }).toString()
  return { login, win, target, callback }
}

function expectClosed(win: MockWindow) {
  expect(win.destroyed).toBe(true)
  expect(win.intercept).toBeNull()
  expect(win.webContents.eventNames()).toEqual([])
  expect(win.webContents.session.listenerCount('will-download')).toBe(0)
  expect(win.listenerCount('closed')).toBe(0)
  expect(jest.getTimerCount()).toBe(0)
}

beforeEach(() => {
  jest.useFakeTimers()
  network = jest
    .spyOn(global, 'fetch')
    .mockResolvedValue(new Response('is_valid:true\n'))
})

afterEach(() => {
  for (const win of windows.splice(0)) if (!win.destroyed) win.destroy()
  creationError = undefined
  loadError = undefined
  jest.restoreAllMocks()
  jest.useRealTimers()
})

it.each(['will-redirect', 'will-navigate', 'webRequest'])(
  'captures %s exactly once despite an aborted first load',
  async (event) => {
    loadError = Object.assign(new Error('initial navigation replaced'), {
      code: 'ERR_ABORTED'
    })
    const { login, win, callback } = start()
    await Promise.resolve()
    win.fail(-3)
    win.fail(-105, false)
    expect(win.destroyed).toBe(false)
    if (event === 'webRequest') expect(win.blocked(callback.href)).toBe(true)
    else expect(win.navigation(event, callback.href)).toBe(true)
    expect(network).toHaveBeenCalledTimes(1)
    expect(win.navigation('will-redirect', callback.href)).toBe(true)
    expect(win.blocked(callback.href)).toBe(true)
    win.fail(-20, true, callback.href)
    await expect(login).resolves.toBe(steamId)
    expect(network).toHaveBeenCalledTimes(1)
    expect(network.mock.calls[0][0]).toBe(endpoint)
    expectClosed(win)
  }
)

it('isolates sign-in and blocks unexpected destinations without consuming a challenge', async () => {
  const { login, win, target, callback } = start()
  expect(win.options.webPreferences).toMatchObject({
    nodeIntegration: false,
    sandbox: true,
    contextIsolation: true,
    webSecurity: true
  })
  expect(win.options.webPreferences?.partition).toBe('persist:ember-steam')
  expect(win.options.webPreferences?.preload).toBeUndefined()
  expect(target).toMatch(/^http:\/\/127\.0\.0\.1:51864\/ember\/[0-9a-f-]{36}$/)
  expect(new URL(win.loaded).searchParams.get('openid.realm')).toBe(
    'http://127.0.0.1:51864/'
  )
  expect(win.blocked(target.replace(':51864', ''))).toBe(true)
  expect(win.blocked(target.replace(':51864', ':51865'))).toBe(true)
  for (const origin of [
    'https://steamcommunity.com',
    'https://login.steampowered.com',
    'https://store.steampowered.com'
  ]) {
    expect(win.navigation('will-redirect', origin)).toBe(false)
    expect(win.blocked(origin)).toBe(false)
  }
  for (const other of [
    'https://steamcommunity.com.example.org',
    'https://fake@steamcommunity.com',
    'http://steamcommunity.com',
    'https://store.steampowered.com:1234',
    'http://127.0.0.1/ember/invalid',
    'http://127.0.0.1:51864/ember/wrong',
    'file:///fake',
    'invalid'
  ]) {
    expect(win.navigation('will-navigate', other)).toBe(true)
    expect(win.blocked(other)).toBe(true)
  }
  win.fail(-20, true, 'http://127.0.0.1/ember/invalid')
  win.navigation('will-redirect', callback.href, false)
  expect(win.blocked(callback.href, 'subFrame')).toBe(true)
  expect(win.blocked(callback.href, 'xhr')).toBe(true)
  expect(network).not.toHaveBeenCalled()
  expect(win.destroyed).toBe(false)
  win.destroy()
  await expect(login).rejects.toMatchObject({ reason: 'cancelled' })
  expectClosed(win)
})

it('maps window creation and synchronous startup failures to a safe load error', async () => {
  creationError = new Error('private setup details')
  await expect(signInToSteam()).rejects.toMatchObject({
    reason: 'load',
    message: steamSignInMessages.load
  })
  creationError = undefined
  jest.spyOn(MockWindow.prototype, 'loadURL').mockImplementationOnce(() => {
    throw new Error('private startup details')
  })
  await expect(signInToSteam()).rejects.toMatchObject({
    reason: 'load',
    message: steamSignInMessages.load
  })
  expect(network).not.toHaveBeenCalled()
  expectClosed(windows[0])
})

it.each(['initial', 'main frame', 'crash'])(
  'ends sign-in after a real %s failure',
  async (stage) => {
    if (stage === 'initial') loadError = new Error('private browser details')
    const { login, win } = start()
    await Promise.resolve()
    if (stage === 'main frame') win.fail(-105)
    if (stage === 'crash') win.webContents.emit('render-process-gone')
    await expect(login).rejects.toMatchObject({
      reason: 'load',
      message: steamSignInMessages.load
    })
    expect(network).not.toHaveBeenCalled()
    expectClosed(win)
  }
)

it('distinguishes Steam cancellation from malformed input without contacting Steam', async () => {
  const first = start()
  first.win.blocked(first.target + '?openid.mode=cancel')
  await expect(first.login).rejects.toMatchObject({ reason: 'cancelled' })
  expectClosed(first.win)
  const next = start()
  expect(next.target).not.toBe(first.target)
  next.callback.searchParams.set('openid.return_to', first.target)
  next.win.blocked(next.callback.href)
  await expect(next.login).rejects.toMatchObject({ reason: 'verification' })
  expect(network).not.toHaveBeenCalled()
  expectClosed(next.win)
})

it('cancels in-flight verification when the window is closed', async () => {
  let complete!: (response: Response) => void
  network.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        complete = resolve
      })
  )
  const { login, win, callback } = start()
  win.blocked(callback.href)
  const signal = network.mock.calls[0][1]?.signal
  expect(signal?.aborted).toBe(false)
  win.destroy()
  expect(signal?.aborted).toBe(true)
  complete(new Response('is_valid:true\n'))
  await expect(login).rejects.toMatchObject({ reason: 'cancelled' })
  expectClosed(win)
})

it('times out an abandoned login and removes all handlers', async () => {
  const { login, win } = start()
  jest.advanceTimersByTime(10 * 60_000)
  await expect(login).rejects.toMatchObject({ reason: 'timeout' })
  expectClosed(win)
})

it('maps transport and invalid assertion responses to separate safe failures', async () => {
  network.mockRejectedValueOnce(new Error('sensitive network details'))
  network.mockResolvedValueOnce(new Response('unavailable', { status: 503 }))
  network.mockResolvedValueOnce(new Response('is_valid:false\n'))
  for (const reason of ['network', 'network', 'verification'] as const) {
    const { login, win, callback } = start()
    win.blocked(callback.href)
    await expect(login).rejects.toMatchObject({
      reason,
      message: steamSignInMessages[reason]
    })
    expectClosed(win)
  }
})

it('only exposes exact Steam messages directly or under the connect IPC prefix', () => {
  const prefix = "Error invoking remote method 'ember:connect': Error: "
  for (const message of Object.values(steamSignInMessages)) {
    expect(steamSignInMessage(message)).toBe(message)
    expect(steamSignInMessage(new Error(prefix + message))).toBe(message)
  }
  const busy = new SteamSignInError('busy')
  expect(steamSignInMessage(busy)).toBe(steamSignInMessages.busy)
  expect(steamSignInMessage(null)).toBeUndefined()
  expect(steamSignInMessage(new Error('private'))).toBeUndefined()
  expect(
    steamSignInMessage(prefix.replace('connect', 'refresh') + busy.message)
  ).toBeUndefined()
  expect(
    steamSignInMessage(prefix + busy.message + '\nprivate')
  ).toBeUndefined()
})

it.each([403, 429, 503])(
  'handles Steam HTTP %i pages even when navigation succeeds',
  async (status) => {
    const { win, login } = start()
    win.webContents.emit('did-navigate', {}, win.loaded, 200, 'OK')
    expect(win.destroyed).toBe(false)
    win.webContents.emit('did-navigate', {}, win.loaded, status, 'error')
    await expect(login).rejects.toMatchObject({
      reason: status === 503 ? 'load' : 'unavailable'
    })
    expect(network).not.toHaveBeenCalled()
    expectClosed(win)
  }
)
