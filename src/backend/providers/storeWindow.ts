import { BrowserWindow } from 'electron'

export function storeWindow(
  provider: 'epic' | 'gog' | 'amazon' | 'steam',
  title: string,
  checkout = false
) {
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
      partition:
        provider === 'steam' ? 'persist:ember-steam' : 'persist:' + provider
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

export async function checkout(
  provider: 'epic' | 'gog' | 'steam',
  productUrl: URL
) {
  const origin =
    provider === 'steam'
      ? 'https://store.steampowered.com'
      : provider === 'epic'
        ? 'https://store.epicgames.com'
        : 'https://www.gog.com'
  if (
    productUrl.origin !== origin ||
    productUrl.username ||
    productUrl.password
  ) {
    throw new Error('Invalid store page.')
  }
  const window = storeWindow(provider, 'Store', true)
  const guard = (event: Electron.Event, url: string) => {
    const target = URL.parse(url)
    if (target?.protocol !== 'https:' || target.username || target.password)
      event.preventDefault()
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

export async function openStoreWindow(url: string) {
  const product = new URL(url)
  if (!/^\/app\/\d+\/?$/.test(product.pathname))
    throw new Error('Invalid store page.')
  await checkout('steam', product)
}
