import { openStoreWindow } from '../storeWindow'
import { EventEmitter } from 'node:events'
import { authenticate, checkout } from '../officialWindows'
import { GOGUser } from 'backend/storeManagers/gog/user'
import { LegendaryUser } from 'backend/storeManagers/legendary/user'
import { NileUser } from 'backend/storeManagers/nile/user'

const windows: MockStoreWindow[] = []

class MockStoreWindow extends EventEmitter {
  loaded = ''
  destroyed = false
  webContents = Object.assign(new EventEmitter(), {
    setWindowOpenHandler: jest.fn(),
    setUserAgent: jest.fn(),
    getURL: () => this.loaded,
    session: Object.assign(new EventEmitter(), {
      setPermissionRequestHandler: jest.fn(),
      setPermissionCheckHandler: jest.fn()
    })
  })

  constructor(readonly options: Electron.BrowserWindowConstructorOptions) {
    super()
    windows.unshift(this)
  }
  loadURL(url: string) {
    this.loaded = url
    return Promise.resolve()
  }
  isDestroyed() {
    return this.destroyed
  }
  destroy() {
    this.destroyed = true
    this.emit('closed')
  }
  redirect(url: string, isMainFrame = true) {
    const event = { url, isMainFrame, preventDefault: jest.fn() }
    this.webContents.emit('will-redirect', event, url)
    return event
  }
}

jest.mock('electron', () => ({
  get BrowserWindow() {
    return MockStoreWindow
  }
}))
jest.mock('backend/storeManagers/gog/user', () => ({
  GOGUser: { login: jest.fn() }
}))
jest.mock('backend/storeManagers/legendary/user', () => ({
  LegendaryUser: { login: jest.fn() }
}))
jest.mock('backend/storeManagers/nile/user', () => ({
  NileUser: { login: jest.fn(), getLoginData: jest.fn() }
}))

it('accepts the top-frame GOG callback only, without giving the remote page Node access', async () => {
  const signIn = jest
    .spyOn(GOGUser, 'login')
    .mockResolvedValue({ status: 'done' })
  const login = authenticate('gog')
  expect(windows[0].options.webPreferences).toMatchObject({
    sandbox: true,
    nodeIntegration: false,
    contextIsolation: true,
    partition: 'persist:gog'
  })
  expect(windows[0].options.webPreferences?.preload).toBeUndefined()
  windows[0].redirect(
    'https://embed.gog.com.example.com/on_login_success?code=wrong'
  )
  windows[0].redirect(
    'https://embed.gog.com/on_login_success?code=wrong',
    false
  )
  expect(windows[0].destroyed).toBe(false)
  const redirect = windows[0].redirect(
    'https://embed.gog.com/on_login_success?code=test'
  )
  await login
  expect(redirect.preventDefault).toHaveBeenCalled()
  expect(windows[0].destroyed).toBe(true)
  expect(signIn).toHaveBeenCalledWith('test')
  expect(windows[0].webContents.session.listenerCount('will-download')).toBe(0)
})

it('blocks non-HTTPS navigation and accepts the Epic loopback callback only from Epic', async () => {
  const signIn = jest
    .spyOn(LegendaryUser, 'login')
    .mockResolvedValue({ status: 'done', data: undefined })
  const login = authenticate('epic')
  const start = windows[0].loaded
  expect(windows[0].redirect('file:///test').preventDefault).toHaveBeenCalled()
  windows[0].loaded = 'https://www.epicgames.com.example.org/'
  windows[0].redirect('http://localhost/?code=wrong')
  expect(windows[0].destroyed).toBe(false)
  windows[0].loaded = start
  windows[0].redirect('http://localhost/?code=test')
  await login
  expect(signIn).toHaveBeenCalledWith('test')
})

it('passes the Amazon callback into the manager with the original registration data', async () => {
  const request = {
    serial: 'serial',
    client_id: 'id',
    code_verifier: 'challenge'
  }
  jest
    .spyOn(NileUser, 'getLoginData')
    .mockResolvedValue({ ...request, url: 'https://www.amazon.com/ap/signin' })
  const signIn = jest
    .spyOn(NileUser, 'login')
    .mockResolvedValue({ status: 'done', user: undefined })
  const login = authenticate('amazon')
  await Promise.resolve()
  windows[0].redirect(
    'https://notamazon.com/?openid.oa2.authorization_code=wrong'
  )
  expect(windows[0].destroyed).toBe(false)
  windows[0].redirect(
    'https://www.amazon.com/?openid.oa2.authorization_code=test'
  )
  await login
  expect(signIn).toHaveBeenCalledWith({ ...request, code: 'test' })
})

it('cancels on window close and rejects checkout pages outside the selected store', async () => {
  const login = authenticate('gog')
  windows[0].destroy()
  await expect(login).rejects.toThrow('Sign-in cancelled.')
  await expect(
    checkout('gog', new URL('https://www.gog.com.example.com'))
  ).rejects.toThrow('Invalid store page.')
  await checkout('epic', new URL('https://store.epicgames.com/p/example'))
  expect(windows[0].loaded).toBe('https://store.epicgames.com/p/example')
  windows[0].destroy()
})

it('shares each store sign-in session and blocks unsafe Steam checkout navigation', async () => {
  await expect(
    openStoreWindow('https://store.steampowered.com.example.org/app/1/')
  ).rejects.toThrow('Invalid store page.')
  await expect(
    openStoreWindow('https://store.steampowered.com/login/')
  ).rejects.toThrow('Invalid store page.')
  await openStoreWindow('https://store.steampowered.com/app/123/')
  expect(windows[0].options.webPreferences).toMatchObject({
    partition: 'persist:ember-steam',
    sandbox: true,
    contextIsolation: true,
    nodeIntegration: false
  })
  expect(windows[0].redirect('file:///test').preventDefault).toHaveBeenCalled()
  expect(
    windows[0].redirect('https://checkout.steampowered.com/').preventDefault
  ).not.toHaveBeenCalled()
  windows[0].destroy()
  await checkout('epic', new URL('https://store.epicgames.com/p/example'))
  expect(windows[0].options.webPreferences?.partition).toBe('persist:epic')
  windows[0].destroy()
})
