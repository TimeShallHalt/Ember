import { randomUUID } from 'node:crypto'
import { BrowserWindow } from 'electron'

const endpoint = 'https://steamcommunity.com/openid/login'
const namespace = 'http://specs.openid.net/auth/2.0'
const errorMessage = "Couldn't verify your Steam sign-in."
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
  expected: string
): Promise<string> {
  const fields = callback.searchParams
  const claimed = fields.get('openid.claimed_id') || ''
  const id = /^https?:\/\/steamcommunity\.com\/openid\/id\/(\d{17})$/.exec(
    claimed
  )?.[1]
  const nonce = fields.get('openid.response_nonce') || ''
  const time = Date.parse(nonce.slice(0, 20))
  const signed = new Set(fields.get('openid.signed')?.split(','))
  if (
    callback.origin + callback.pathname !== expected ||
    callback.username ||
    callback.password ||
    callback.hash ||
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
    ) ||
    [...fields.keys()].some(
      (name) => !name.startsWith('openid.') || fields.getAll(name).length !== 1
    )
  )
    throw new Error(errorMessage)

  const body = new URLSearchParams(fields)
  body.set('openid.mode', 'check_authentication')
  const result = await fetch(endpoint, {
    method: 'POST',
    body,
    redirect: 'error',
    signal: AbortSignal.timeout(10000)
  })
  if (!result.ok || !/^is_valid:true\r?$/m.test(await result.text()))
    throw new Error(errorMessage)
  return id
}

export function signInToSteam(): Promise<string> {
  // The isolated session intercepts the loopback return before network dispatch.
  // No listener, custom protocol, persisted login cookies or renderer IPC.
  const challenge = randomUUID()
  const realm = 'http://127.0.0.1/'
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
  const win = new BrowserWindow({
    title: 'Sign in to Steam',
    width: 940,
    height: 780,
    autoHideMenuBar: true,
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true,
      partition: 'ember-steam-' + challenge,
      webSecurity: true
    }
  })
  const session = win.webContents.session
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  session.setPermissionRequestHandler((_contents, _permission, callback) =>
    callback(false)
  )
  session.setPermissionCheckHandler(() => false)
  session.on('will-download', (event) => event.preventDefault())

  return new Promise<string>((resolve, reject) => {
    let verifying = false
    const timeout = setTimeout(() => finish(), 10 * 60000)
    function finish(id?: string) {
      clearTimeout(timeout)
      if (id) resolve(id)
      else reject(new Error(errorMessage))
      if (!win.isDestroyed()) win.destroy()
      session.webRequest.onBeforeRequest(null)
    }
    session.webRequest.onBeforeRequest((request, respond) => {
      const url = new URL(request.url)
      const main = request.resourceType === 'mainFrame'
      if (main && url.origin + url.pathname === target) {
        respond({ cancel: true })
        if (!verifying) {
          verifying = true
          void verifySteamResponse(url, target).then(finish, () => finish())
        }
        return
      }
      const allowed = [
        'https://steamcommunity.com',
        'https://login.steampowered.com',
        'https://store.steampowered.com'
      ]
      respond({
        cancel: main ? !allowed.includes(url.origin) : url.protocol !== 'https:'
      })
    })
    win.once('closed', () => {
      clearTimeout(timeout)
      session.webRequest.onBeforeRequest(null)
      reject(new Error('Steam sign-in cancelled.'))
    })
    void win.loadURL(login.href).catch(() => {
      if (!verifying) finish()
    })
  })
}
