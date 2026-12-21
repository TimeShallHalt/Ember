import { randomUUID } from 'node:crypto'
import { BrowserWindow } from 'electron'
import {
  steamSignInMessages,
  type SteamSignInFailure
} from 'common/steamSignIn'

export {
  steamSignInMessages,
  steamSignInMessage,
  type SteamSignInFailure
} from 'common/steamSignIn'

export class SteamSignInError extends Error {
  constructor(readonly reason: SteamSignInFailure) {
    super(steamSignInMessages[reason])
  }
}

const endpoint = 'https://steamcommunity.com/openid/login'
const namespace = 'http://specs.openid.net/auth/2.0'
const steamOrigins = new Set([
  'https://steamcommunity.com',
  'https://www.steamcommunity.com',
  'https://login.steampowered.com',
  'https://store.steampowered.com',
  'https://help.steampowered.com'
])
const errAborted = -3
const signedFields = [
  'op_endpoint',
  'return_to',
  'response_nonce',
  'assoc_handle',
  'claimed_id',
  'identity'
]

/** Only accept the one-time, signed assertion for this specific window. */
export async function verifySteamResponse(
  callback: URL,
  expected: string,
  signal?: AbortSignal
): Promise<string> {
  const fields = callback.searchParams
  if (
    callback.origin + callback.pathname !== expected ||
    callback.username ||
    callback.password ||
    callback.hash ||
    [...fields.keys()].some(
      (name) => !name.startsWith('openid.') || fields.getAll(name).length !== 1
    )
  )
    throw new SteamSignInError('verification')
  if (fields.get('openid.mode') === 'cancel')
    throw new SteamSignInError('cancelled')

  const claimed = fields.get('openid.claimed_id') || ''
  const id = /^https?:\/\/steamcommunity\.com\/openid\/id\/(\d{17})$/.exec(
    claimed
  )?.[1]
  const nonce = fields.get('openid.response_nonce') || ''
  const time = Date.parse(nonce.slice(0, 20))
  const signed = new Set(fields.get('openid.signed')?.split(','))
  if (
    !id ||
    fields.get('openid.identity') !== claimed ||
    fields.get('openid.mode') !== 'id_res' ||
    fields.get('openid.ns') !== namespace ||
    fields.get('openid.op_endpoint') !== endpoint ||
    fields.get('openid.return_to') !== expected ||
    !fields.get('openid.sig') ||
    !Number.isFinite(time) ||
    Math.abs(Date.now() - time) > 5 * 60000 ||
    signedFields.some(
      (name) => !signed.has(name) || !fields.get('openid.' + name)
    )
  )
    throw new SteamSignInError('verification')

  const body = new URLSearchParams(fields)
  body.set('openid.mode', 'check_authentication')
  const timeout = AbortSignal.timeout(10000)
  try {
    const result = await fetch(endpoint, {
      method: 'POST',
      body,
      redirect: 'error',
      signal: signal ? AbortSignal.any([signal, timeout]) : timeout
    })
    if (result.status >= 500 || result.status === 429)
      throw new SteamSignInError('network')
    if (!result.ok || !/^is_valid:true\r?$/m.test(await result.text()))
      throw new SteamSignInError('verification')
  } catch (error) {
    if (error instanceof SteamSignInError) throw error
    throw new SteamSignInError(timeout.aborted ? 'timeout' : 'network')
  }
  return id
}

function isSteamPage(url: URL) {
  return (
    url.protocol === 'https:' &&
    !url.username &&
    !url.password &&
    steamOrigins.has(url.origin)
  )
}

function aborted(error: unknown) {
  return (
    error !== null &&
    typeof error === 'object' &&
    (('code' in error &&
      (error.code === 'ERR_ABORTED' || error.code === errAborted)) ||
      ('errno' in error && error.errno === errAborted) ||
      (error instanceof Error && /^ERR_ABORTED\b/.test(error.message)))
  )
}

export async function signInToSteam(): Promise<string> {
  const challenge = randomUUID()
  let win: BrowserWindow | undefined
  try {
    win = new BrowserWindow({
      title: 'Sign in to Steam',
      width: 940,
      height: 780,
      autoHideMenuBar: true,
      webPreferences: {
        nodeIntegration: false,
        contextIsolation: true,
        sandbox: true,
        partition: 'persist:ember-steam',
        webSecurity: true
      }
    })
    return await authenticate(win, challenge)
  } catch (error) {
    if (win && !win.isDestroyed()) win.destroy()
    if (error instanceof SteamSignInError) throw error
    // A window creation or setup failure can contain private browser details.
    throw new SteamSignInError('load')
  }
}

function authenticate(win: BrowserWindow, challenge: string): Promise<string> {
  // The isolated session intercepts the loopback return before network dispatch.
  // Only Steam checkout and library sync share the persisted Steam session.
  // Steam rejects the portless loopback realm with an HTTP 403. The port
  // identifies the relying party only. No process listens on this address.
  const realm = 'http://127.0.0.1:51864/'
  const target = realm + 'ember/' + challenge
  const login = new URL(endpoint)
  login.search = new URLSearchParams({
    'openid.mode': 'checkid_setup',
    'openid.ns': namespace,
    'openid.realm': realm,
    'openid.return_to': target,
    'openid.claimed_id': namespace + '/identifier_select',
    'openid.identity': namespace + '/identifier_select'
  }).toString()
  const contents = win.webContents
  const { session } = contents
  contents.setWindowOpenHandler(() => ({ action: 'deny' }))
  session.setPermissionRequestHandler((_contents, _permission, callback) =>
    callback(false)
  )
  session.setPermissionCheckHandler(() => false)
  const blockDownload = (event: Electron.Event) => event.preventDefault()
  session.on('will-download', blockDownload)

  return new Promise<string>((resolve, reject) => {
    const verification = new AbortController()
    let settled = false
    let verifying = false
    const timeout = setTimeout(() => fail('timeout'), 10 * 60000)

    function finish(result: string | SteamSignInError) {
      if (settled) return
      settled = true
      clearTimeout(timeout)
      verification.abort()
      if (typeof result === 'string') resolve(result)
      else reject(result)
      win.off('closed', onClosed)
      contents.off('will-redirect', onNavigation)
      contents.off('will-navigate', onNavigation)
      contents.off('did-navigate', onDocument)
      contents.off('did-fail-load', onLoadFailure)
      contents.off('render-process-gone', onCrash)
      session.webRequest.onBeforeRequest(null)
      session.off('will-download', blockDownload)
      if (!win.isDestroyed()) win.destroy()
    }

    function fail(reason: SteamSignInFailure) {
      finish(new SteamSignInError(reason))
    }

    function onClosed() {
      fail('cancelled')
    }

    function onCrash() {
      fail('load')
    }

    // An HTTP error can successfully render a page, without did-fail-load.
    function onDocument(
      _event: Electron.Event,
      rawURL: string,
      status: number
    ) {
      if (verifying || status < 400) return
      const url = URL.parse(rawURL)
      if (url && isSteamPage(url))
        fail(status === 403 || status === 429 ? 'unavailable' : 'load')
    }

    // Steam can return via a server redirect or a page navigation. Intercept
    // both before Chromium tries loopback, with the session as a final guard.
    function blockNavigation(url: URL) {
      if (settled || verifying) return true
      if (url.origin + url.pathname !== target) return !isSteamPage(url)
      verifying = true
      void verifySteamResponse(url, target, verification.signal).then(
        finish,
        (error: unknown) =>
          fail(
            error instanceof SteamSignInError ? error.reason : 'verification'
          )
      )
      return true
    }

    function onNavigation(
      event: Electron.Event<Electron.WebContentsWillNavigateEventParams>
    ) {
      if (!event.isMainFrame) return
      const url = URL.parse(event.url)
      if (!url || blockNavigation(url)) event.preventDefault()
    }

    function onLoadFailure(
      _event: Electron.Event,
      code: number,
      _description: string,
      rawURL: string,
      main: boolean
    ) {
      if (!main || verifying || code === errAborted) return
      const url = URL.parse(rawURL)
      // Cancelling an unrelated link must not terminate a working sign-in.
      if (!url || isSteamPage(url)) fail('load')
    }

    win.once('closed', onClosed)
    contents.on('will-redirect', onNavigation)
    contents.on('will-navigate', onNavigation)
    contents.on('did-navigate', onDocument)
    contents.on('did-fail-load', onLoadFailure)
    contents.on('render-process-gone', onCrash)
    session.webRequest.onBeforeRequest((request, respond) => {
      if (request.webContentsId !== contents.id)
        return respond({ cancel: false })
      const url = URL.parse(request.url)
      respond({
        cancel:
          !url ||
          (request.resourceType === 'mainFrame'
            ? blockNavigation(url)
            : url.protocol !== 'https:')
      })
    })
    void win.loadURL(login.href).catch((error: unknown) => {
      // A replacement navigation can abort the first load before the callback.
      if (!verifying && !aborted(error)) fail('load')
    })
  })
}
