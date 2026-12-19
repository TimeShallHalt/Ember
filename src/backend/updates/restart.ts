// Shared by the updater and entry points that can start work during shutdown.
// Keep this module independent of Electron and the store-manager import graph.
let restarting = false

export function isUpdateRestarting(): boolean {
  return restarting
}

export function setUpdateRestarting(value: boolean): void {
  restarting = value
}
