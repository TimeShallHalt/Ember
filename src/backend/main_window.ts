import { WindowProps } from 'common/types'
import { BrowserWindow, screen } from 'electron'
import { mainPreloadPath } from './constants/paths'
import { configStore } from './constants/key_value_stores'

let mainWindow: BrowserWindow | null = null

export const getMainWindow = () => {
  if (mainWindow) return mainWindow
  return BrowserWindow.getAllWindows().at(0)
}

let windowProps: WindowProps | null = null

export const isFrameless = () => {
  return windowProps?.frame === false || windowProps?.titleBarStyle === 'hidden'
}

// creates the mainWindow based on the configuration
export const createMainWindow = () => {
  windowProps = {
    height: 690,
    width: 1200,
    x: 0,
    y: 0,
    maximized: false
  } as WindowProps

  if (configStore.has('window-props')) {
    windowProps = configStore.get('window-props', windowProps)
  } else {
    // make sure initial screen size is not bigger than the available screen space
    const screenInfo = screen.getPrimaryDisplay()

    if (screenInfo?.workAreaSize?.height < windowProps.height) {
      windowProps.height = screenInfo.workAreaSize.height * 0.8
    }

    if (screenInfo?.workAreaSize?.width < windowProps.width) {
      windowProps.width = screenInfo.workAreaSize.width * 0.8
    }
  }
  // Ember draws the title bar around Electron's native caption buttons.
  // Ignore the old Heroic frame preference and any cached frame options.
  delete windowProps.frame
  windowProps.titleBarStyle = 'hidden'
  windowProps.titleBarOverlay =
    process.platform === 'darwin'
      ? true
      : { color: '#0A0B0E', symbolColor: '#F4F5F7', height: 72 }

  // Create the browser window.
  mainWindow = new BrowserWindow({
    ...windowProps,
    title: 'Ember',
    backgroundColor: '#0A0B0E',
    minHeight: 345,
    minWidth: 600,
    show: false,
    autoHideMenuBar: true,

    webPreferences: {
      webviewTag: false,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      preload: mainPreloadPath
    }
  })

  return mainWindow
}
