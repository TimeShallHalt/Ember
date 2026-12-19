import { app, type BrowserWindow, type IpcMainEvent } from 'electron'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { addHandler, sendFrontendMessage } from 'backend/ipc'
import { publicDir } from 'backend/constants/paths'
import type { EmberBridge, EmberSnapshot } from 'common/types/ember'
import { EmberRuntime } from './runtime'

declare module 'common/types/ipc' {
  interface AsyncIPCFunctions {
    'ember:snapshot': EmberBridge['snapshot']
    'ember:refresh': EmberBridge['refresh']
    'ember:connect': EmberBridge['connect']
    'ember:disconnect': EmberBridge['disconnect']
    'ember:detail': EmberBridge['detail']
    'ember:local-candidates': EmberBridge['localCandidates']
    'ember:local-match': EmberBridge['localMatch']
    'ember:local-source': EmberBridge['localSource']
    'ember:search': EmberBridge['search']
    'ember:action': EmberBridge['action']
    'ember:download': EmberBridge['download']
    'ember:settings': EmberBridge['settings']
    'ember:game-settings': EmberBridge['gameSettings']
    'ember:save-game-settings': EmberBridge['saveGameSettings']
    'ember:pick-folder': EmberBridge['pickFolder']
    'ember:scan': EmberBridge['scan']
    'ember:info': EmberBridge['info']
    'ember:native': EmberBridge['native']
  }
  interface FrontendMessages {
    'ember:change': (snapshot: EmberSnapshot) => void
  }
}

function shellURL(value: string) {
  const url = new URL(value)
  url.hash = ''
  return url.href
}

export function initEmberBridge(
  window: BrowserWindow,
  managersReady: Promise<unknown>
) {
  const expected = shellURL(
    (!app.isPackaged && process.env.ELECTRON_RENDERER_URL) ||
      pathToFileURL(join(publicDir, 'index.html')).href
  )
  const runtime = new EmberRuntime(
    window,
    (snapshot) => {
      if (
        !window.isDestroyed() &&
        window.webContents.getURL() &&
        shellURL(window.webContents.getURL()) === expected
      ) {
        sendFrontendMessage('ember:change', snapshot)
      }
    },
    managersReady
  )

  // Reject subframes, OAuth and checkout windows, and any page other than
  // the local shell. Bind the event here instead of passing it to providers.
  function trusted<Args extends unknown[], Result>(
    call: (...args: Args) => Result
  ) {
    return (event: IpcMainEvent, ...args: Args): Result => {
      if (
        window.isDestroyed() ||
        event.sender !== window.webContents ||
        event.senderFrame !== window.webContents.mainFrame ||
        shellURL(event.senderFrame.url) !== expected
      ) {
        throw new Error('Invalid Ember IPC origin.')
      }
      return call(...args)
    }
  }

  addHandler(
    'ember:snapshot',
    trusted(() => runtime.snapshot())
  )
  addHandler(
    'ember:refresh',
    trusted((id) => runtime.refresh(id))
  )
  addHandler(
    'ember:connect',
    trusted((id) => runtime.account(id, true))
  )
  addHandler(
    'ember:disconnect',
    trusted((id) => runtime.account(id, false))
  )
  addHandler(
    'ember:detail',
    trusted((id, game) => runtime.detail(id, game))
  )
  addHandler(
    'ember:local-candidates',
    trusted((id, query) => runtime.localCandidates(id, query))
  )
  addHandler(
    'ember:local-match',
    trusted((id, choice) => runtime.localMatch(id, choice))
  )
  addHandler(
    'ember:local-source',
    trusted((id, link) => runtime.localSource(id, link))
  )
  addHandler(
    'ember:search',
    trusted((query, scope) => runtime.search(query, scope))
  )
  addHandler(
    'ember:action',
    trusted((id, game, action) => runtime.action(id, game, action))
  )
  addHandler(
    'ember:download',
    trusted((id, action) => runtime.download(id, action))
  )
  addHandler(
    'ember:settings',
    trusted((patch) => runtime.updateSettings(patch))
  )
  addHandler(
    'ember:game-settings',
    trusted((id, game) => runtime.gameSettings(id, game))
  )
  addHandler(
    'ember:save-game-settings',
    trusted((id, game, patch) => runtime.saveGameSettings(id, game, patch))
  )
  addHandler(
    'ember:pick-folder',
    trusted(() => runtime.pickFolder())
  )
  addHandler(
    'ember:scan',
    trusted((paths) => runtime.scan(paths))
  )
  addHandler(
    'ember:info',
    trusted(() => runtime.info())
  )
  addHandler(
    'ember:native',
    trusted((action) => runtime.native(action))
  )
}
