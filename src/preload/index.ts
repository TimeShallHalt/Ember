import { contextBridge } from 'electron'
import type { EmberBridge } from 'common/types/ember'
import { frontendListenerSlot, makeHandlerInvoker, makeListenerCaller } from './ipc'

// Expose a fixed set of typed operations. No raw IPC channel, Node objects,
// credentials or event handles should cross into the renderer.
const ember: EmberBridge = {
  snapshot: makeHandlerInvoker('ember:snapshot'),
  refresh: makeHandlerInvoker('ember:refresh'),
  connect: makeHandlerInvoker('ember:connect'),
  disconnect: makeHandlerInvoker('ember:disconnect'),
  detail: makeHandlerInvoker('ember:detail'),
  localCandidates: makeHandlerInvoker('ember:local-candidates'),
  localMatch: makeHandlerInvoker('ember:local-match'),
  localSource: makeHandlerInvoker('ember:local-source'),
  search: makeHandlerInvoker('ember:search'),
  action: makeHandlerInvoker('ember:action'),
  download: makeHandlerInvoker('ember:download'),
  settings: makeHandlerInvoker('ember:settings'),
  gameSettings: makeHandlerInvoker('ember:game-settings'),
  saveGameSettings: makeHandlerInvoker('ember:save-game-settings'),
  pickFolder: makeHandlerInvoker('ember:pick-folder'),
  scan: makeHandlerInvoker('ember:scan'),
  info: makeHandlerInvoker('ember:info'),
  native: makeHandlerInvoker('ember:native'),
  onChange: (listener) => frontendListenerSlot('ember:change')((_event, snapshot) => listener(snapshot))
}

contextBridge.exposeInMainWorld('ember', ember)
window.addEventListener('DOMContentLoaded', () => makeListenerCaller('frontendReady')(), { once: true })

const connectivity = makeListenerCaller('connectivity-changed')
window.addEventListener('online', () => connectivity('check-online'))
window.addEventListener('offline', () => connectivity('offline'))
