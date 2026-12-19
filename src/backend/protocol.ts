import { dialog, app } from 'electron'
import { logError, logInfo, LogPrefix } from './logger'
import i18next from 'i18next'
import { GameInfo, Runner } from 'common/types'
import { getMainWindow } from './main_window'
import { libraryManagerMap } from './storeManagers'
import { launchEventCallback } from './launcher'
import { z } from 'zod'
import { windowIcon } from './constants/paths'
import { isCLINoGui } from './constants/environment'
import { GlobalConfig } from './config'
import { isUpdateRestarting } from './updates/restart'

const RUNNERS = z.enum(['legendary', 'gog', 'nile', 'sideload'])
const storeRoutes = {
  legendary: 'epic',
  gog: 'gog',
  nile: 'amazon',
  sideload: 'local'
}

function parseEmberUrl(args: string[]): URL | undefined {
  const urlStr = args.find((arg) => arg.startsWith('ember://'))
  if (!urlStr) return
  try {
    const url = new URL(urlStr)
    if (url.username || url.password || url.port || url.hash) return
    // Only identify a library title. A deep link never chooses executables,
    // passes arguments or changes launch settings on the user's behalf.
    for (const key of url.searchParams.keys()) {
      if (!['appName', 'runner', 'gui'].includes(key)) return
      if (url.searchParams.getAll(key).length !== 1) return
    }
    return url
  } catch {
    return
  }
}

function urlRequestsNoGui(url: URL): boolean {
  const guiParam = url.searchParams.get('gui')
  return guiParam === 'false' || guiParam === '0' || guiParam === 'no'
}

// Returns true when an `ember://launch/...` URL in `args` should suppress
// the main window: either the URL carries `gui=false` (or `0`/`no`), or the
// user enabled the `hideWindowOnProtocolLaunch` setting.
export function shouldHideWindowForProtocolArgs(args: string[]): boolean {
  const url = parseEmberUrl(args)
  if (!url || url.hostname !== 'launch') return false
  if (urlRequestsNoGui(url)) return true
  try {
    return GlobalConfig.get().getSettings().hideWindowOnProtocolLaunch === true
  } catch {
    return false
  }
}

export function handleProtocol(args: string[]) {
  if (isUpdateRestarting()) return
  const url = parseEmberUrl(args)
  if (!url) return

  logInfo(['Received launcher link', url.hostname], LogPrefix.ProtocolHandler)

  switch (url.hostname) {
    case 'ping':
      return handlePing(url)
    case 'launch':
      return handleLaunch(url)
    default:
      return
  }
}

function handlePing(url: URL) {
  logInfo(['Received ping! Args:', url.searchParams], LogPrefix.ProtocolHandler)
}

async function handleLaunch(url: URL) {
  let appName
  let runnerStr

  // Windows automatically adds a trailing / to shortcuts
  if (url.pathname && url.pathname !== '/') {
    // Old-style pathname URLs:
    // - `ember://launch/Quail`
    // - `ember://launch/legendary/Quail`
    const splitPath = url.pathname.split('/').filter(Boolean)
    if (splitPath.length > 2) return
    appName = splitPath.pop()
    runnerStr = splitPath.pop()
  } else {
    // New-style params URL:
    // `ember://launch?appName=Quail&runner=legendary`
    appName = url.searchParams.get('appName')
    runnerStr = url.searchParams.get('runner')
  }

  if (!appName) {
    logError('No appName in protocol URL', LogPrefix.ProtocolHandler)
    return
  }

  if (
    appName.length > 255 ||
    /[/\\:]/.test(appName) ||
    appName === '.' ||
    appName === '..' ||
    Array.from(appName).some((char) => char.charCodeAt(0) < 32)
  ) {
    return
  }

  let runner: Runner | undefined
  const runnerParse = RUNNERS.safeParse(runnerStr)
  if (runnerStr != null && !runnerParse.success) return
  if (runnerParse.success) {
    runner = runnerParse.data
  }
  const gameInfo = findGame(appName, runner)
  if (!gameInfo || gameInfo.app_name !== appName) {
    return logError(
      `Could not receive game data for ${appName}!`,
      LogPrefix.ProtocolHandler
    )
  }

  const { is_installed, title } = gameInfo
  const settings = await libraryManagerMap[gameInfo.runner]
    .getGame(appName)
    .getSettings()
  if (isUpdateRestarting()) return
  const hideForThisLaunch =
    urlRequestsNoGui(url) ||
    GlobalConfig.get().getSettings().hideWindowOnProtocolLaunch === true

  if (is_installed) {
    if (hideForThisLaunch) {
      const mainWindow = getMainWindow()
      if (mainWindow?.isVisible()) {
        logInfo(
          'Hiding main window for protocol launch',
          LogPrefix.ProtocolHandler
        )
        mainWindow.hide()
      }
    }

    return launchEventCallback({
      appName: appName,
      runner: gameInfo.runner,
      skipVersionCheck: settings.ignoreGameUpdates
    })
  }

  logInfo(`"${title}" not installed.`, LogPrefix.ProtocolHandler)

  const mainWindow = getMainWindow()
  if (!mainWindow) return

  const { response } = await dialog.showMessageBox(mainWindow, {
    buttons: [i18next.t('box.yes'), i18next.t('box.no')],
    cancelId: 1,
    message: i18next.t('box.protocol.install.open_detail', {
      defaultValue: '{{title}} is not installed. Open its page in Ember?',
      title
    }),
    title: title,
    icon: windowIcon
  })
  if (isUpdateRestarting()) return
  if (response === 0) {
    if (isCLINoGui || hideForThisLaunch) {
      logInfo(
        'Window was hidden but user wants to install, showing GUI',
        LogPrefix.ProtocolHandler
      )
      mainWindow.show()
    }
    const provider = RUNNERS.safeParse(gameInfo.runner)
    if (!provider.success) return
    const target = new URL(mainWindow.webContents.getURL())
    target.hash = `/store/${storeRoutes[provider.data]}/${encodeURIComponent(appName)}`
    await mainWindow.webContents.loadURL(target.href)
  } else if (response === 1) {
    logInfo('Not installing game', LogPrefix.ProtocolHandler)
    if (isCLINoGui) {
      logInfo('--no-gui flag detected, exiting app', LogPrefix.ProtocolHandler)
      app.quit()
    }
  }
}

function findGame(
  appName?: string | null,
  runner?: Runner
): GameInfo | undefined {
  if (!appName) return

  // If a runner is specified, search for the game in that runner and return it (if found)
  if (runner) return libraryManagerMap[runner].getGame(appName).getGameInfo()

  // If no runner is specified, search for the game in all runners and return the first one found
  for (const runner of RUNNERS.options) {
    const maybeGameInfo = libraryManagerMap[runner]
      .getGame(appName)
      .getGameInfo()
    if (maybeGameInfo.app_name) return maybeGameInfo
  }
  return
}
