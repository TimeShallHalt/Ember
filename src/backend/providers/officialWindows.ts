import { BrowserWindow } from 'electron'
import { GOGUser } from 'backend/storeManagers/gog/user'
import { LegendaryUser } from 'backend/storeManagers/legendary/user'
import { NileUser } from 'backend/storeManagers/nile/user'
import type { ManagedId, StoreId } from './officialData'

type LoginProvider = Exclude<ManagedId, 'local'>
const epicLogin = 'https://www.epicgames.com/id/login?responseType=code'
const gogLogin =
  'https://auth.gog.com/auth?client_id=46899977096215655&redirect_uri=https%3A%2F%2Fembed.gog.com%2Fon_login_success%3Forigin%3Dclient&response_type=code&layout=galaxy'

function storeWindow(provider: LoginProvider, title: string, checkout = false) {
  const window = new BrowserWindow({
    title,
    width: checkout ? 1230 : 630,
    height: 860,
    autoHideMenuBar: true,
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true,
      webviewTag: false,
      partition: 'persist:' + provider
    }
  })
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  window.webContents.session.setPermissionRequestHandler(
    (_wc, _permission, cb) => cb(false)
  )
  window.webContents.session.setPermissionCheckHandler(() => false)
  const browserSession = window.webContents.session
  const blockDownload = (event: Electron.Event) => event.preventDefault()
  browserSession.on('will-download', blockDownload)
  window.once('closed', () =>
    browserSession.off('will-download', blockDownload)
  )
  window.on('page-title-updated', (event) => event.preventDefault())
  window.webContents.on('did-navigate', (_event, url) => {
    window.setTitle(title + ' · ' + new URL(url).hostname)
  })
  return window
}

function authorizationCode(provider: LoginProvider, url: URL) {
  if (url.username || url.password || url.hash) return null
  switch (provider) {
    case 'epic':
      if (
        url.hostname === 'localhost' &&
        ['http:', 'https:'].includes(url.protocol)
      ) {
        return url.searchParams.get('code')
      }
      break
    case 'gog':
      if (
        url.origin === 'https://embed.gog.com' &&
        url.pathname === '/on_login_success'
      ) {
        return url.searchParams.get('code')
      }
      break
    case 'amazon':
      if (
        url.protocol === 'https:' &&
        /(^|\.)amazon\.com$/.test(url.hostname)
      ) {
        return url.searchParams.get('openid.oa2.authorization_code')
      }
  }
  return null
}

/** Intercept the final redirect in the main process. No auth codes reach the shell. */
function getCode(provider: LoginProvider, startUrl: string) {
  const initial = new URL(startUrl)
  if (
    initial.protocol !== 'https:' ||
    (provider === 'amazon' && !/(^|\.)amazon\.com$/.test(initial.hostname))
  ) {
    throw new Error('Invalid sign-in URL.')
  }
  const window = storeWindow(provider, 'Sign in')
  const contents = window.webContents
  if (provider === 'epic') {
    contents.setUserAgent(
      'Mozilla/5.0 (Windows NT 10.0; Win64; x64) EpicGamesLauncher'
    )
  }

  return new Promise<string>((resolve, reject) => {
    const fail = () => {
      reject(
        new Error("Couldn't connect. Try again, or check the account settings.")
      )
      if (!window.isDestroyed()) window.destroy()
    }
    const timer = setTimeout(fail, 10 * 60 * 1000)
    window.once('closed', () => {
      clearTimeout(timer)
      reject(new Error('Sign-in cancelled.'))
    })
    const intercept = (event: Electron.Event, target: string) => {
      const url = new URL(target)
      const previous = contents.getURL() || startUrl
      const fromEpic = /(^|\.)epicgames\.com$/.test(new URL(previous).hostname)
      const code =
        provider !== 'epic' || fromEpic
          ? authorizationCode(provider, url)
          : undefined
      if (
        code &&
        code.length <= 4096 &&
        !/\s/.test(code) &&
        !code.startsWith('-')
      ) {
        event.preventDefault()
        resolve(code)
        window.destroy()
      } else if (url.protocol !== 'https:' || url.hostname === 'localhost') {
        event.preventDefault()
      }
    }
    contents.on('will-redirect', (event) => {
      if (event.isMainFrame) intercept(event, event.url)
    })
    contents.on('will-navigate', (event) => intercept(event, event.url))
    contents.on('did-navigate-in-page', (event, url, mainFrame) => {
      if (mainFrame) intercept(event, url)
    })
    void window.loadURL(startUrl).catch(() => {
      // A normal redirect can abort the first page load.
      if (!window.isDestroyed() && !contents.getURL()) fail()
    })
  })
}

export async function authenticate(provider: LoginProvider) {
  const amazon =
    provider === 'amazon' ? await NileUser.getLoginData() : undefined
  const code = await getCode(
    provider,
    amazon?.url ?? (provider === 'epic' ? epicLogin : gogLogin)
  )
  const result = amazon
    ? await NileUser.login({
        code,
        serial: amazon.serial,
        code_verifier: amazon.code_verifier,
        client_id: amazon.client_id
      })
    : provider === 'epic'
      ? await LegendaryUser.login(code)
      : await GOGUser.login(code)
  if (result.status !== 'done') {
    throw new Error(
      "Couldn't connect. Try again, or check the account settings."
    )
  }
}

export async function checkout(provider: StoreId, productUrl: URL) {
  const origin =
    provider === 'epic' ? 'https://store.epicgames.com' : 'https://www.gog.com'
  if (
    productUrl.origin !== origin ||
    productUrl.username ||
    productUrl.password
  ) {
    throw new Error('Invalid store page.')
  }
  const window = storeWindow(provider, 'Store', true)
  const guard = (event: Electron.Event, url: string) => {
    if (new URL(url).protocol !== 'https:') event.preventDefault()
  }
  window.webContents.on('will-navigate', guard)
  window.webContents.on('will-redirect', guard)
  try {
    await window.loadURL(productUrl.href)
  } catch {
    if (!window.isDestroyed()) window.destroy()
    throw new Error('This store is unreachable right now.')
  }
}
