import { realpath, stat } from 'node:fs/promises'
import { isAbsolute, resolve } from 'node:path'
import { dialog, type BrowserWindow } from 'electron'
import { GlobalConfig } from 'backend/config'
import { GameConfig } from 'backend/game_config'
import type { LaunchSettings, LibraryEntry } from 'common/types/ember'
import type { GameSettings } from 'common/types'
import {
  gameId,
  inDirectory,
  launchPatch,
  pathIsLocal,
  steamManaged
} from './nativeValidation'

async function configFor(entry?: LibraryEntry) {
  if (!entry?.installed || entry.provider === 'steam') {
    throw new Error('This game uses its own launch settings.')
  }
  const config = GameConfig.get(gameId.parse(entry.gameId))
  return { config, current: await config.getSettings() }
}

export async function readLaunchSettings(
  entry?: LibraryEntry
): Promise<Partial<LaunchSettings>> {
  if (entry?.provider === 'steam') return {}
  const { current } = await configFor(entry)
  const scope = current.gamescope
  return {
    executable: current.targetExe || '',
    arguments: current.launcherArgs || '',
    wineVersion: current.wineVersion?.name || '',
    prefix: current.winePrefix || '',
    environment: Object.fromEntries(
      (current.enviromentOptions || []).map(({ key, value }) => [key, value])
    ),
    mangoHud: !!current.showMangohud,
    gameMode: !!current.useGameMode,
    gamescope: !!scope?.enableUpscaling,
    resolution:
      scope?.gameWidth && scope?.gameHeight
        ? `${scope.gameWidth}x${scope.gameHeight}`
        : '',
    fullscreen: scope?.windowType === 'fullscreen'
  }
}

async function targetPath(folder: string | undefined, requested: string) {
  if (!requested) return ''
  if (!folder || !pathIsLocal(folder))
    throw new Error('Game folder unavailable.')
  const root = await realpath(folder)
  const proposed = isAbsolute(requested) ? requested : resolve(root, requested)
  if (!pathIsLocal(proposed) || !inDirectory(root, proposed))
    throw new Error('Choose a file inside this game folder.')
  const file = await realpath(proposed)
  if (
    !inDirectory(root, file) ||
    steamManaged(file) ||
    !(await stat(file)).isFile()
  ) {
    throw new Error('Choose a file inside this game folder.')
  }
  return file
}

export async function writeLaunchSettings(
  window: BrowserWindow,
  entry: LibraryEntry | undefined,
  input: Partial<LaunchSettings>
) {
  const { config, current } = await configFor(entry)
  const patch = launchPatch.parse(input)
  const changes: Partial<GameSettings> = {}
  if (patch.arguments !== undefined) changes.launcherArgs = patch.arguments
  if (patch.executable !== undefined) {
    changes.targetExe = await targetPath(entry?.installPath, patch.executable)
  }
  if (patch.prefix !== undefined) {
    if (
      patch.prefix &&
      (!pathIsLocal(patch.prefix) || steamManaged(patch.prefix))
    ) {
      throw new Error('Choose a local Wine prefix.')
    }
    changes.winePrefix =
      patch.prefix || GlobalConfig.get().getSettings().winePrefix
  }
  if (patch.wineVersion !== undefined) {
    const name = patch.wineVersion
    const wine = name
      ? (await GlobalConfig.get().getAlternativeWine()).find(
          (option) => option.name === name || option.bin === name
        )
      : GlobalConfig.get().getSettings().wineVersion
    if (name && !wine)
      throw new Error(
        'Enter the name or path of an installed Wine or Proton version.'
      )
    changes.wineVersion = wine
  }
  if (patch.environment !== undefined) {
    changes.enviromentOptions = Object.entries(patch.environment).map(
      ([key, value]) => ({ key, value })
    )
  }
  if (patch.mangoHud !== undefined) changes.showMangohud = patch.mangoHud
  if (patch.gameMode !== undefined) changes.useGameMode = patch.gameMode
  if (
    patch.gamescope !== undefined ||
    patch.resolution !== undefined ||
    patch.fullscreen !== undefined
  ) {
    const scope = { ...current.gamescope }
    if (patch.gamescope !== undefined) scope.enableUpscaling = patch.gamescope
    if (patch.fullscreen !== undefined)
      scope.windowType = patch.fullscreen ? 'fullscreen' : ''
    if (patch.resolution !== undefined) {
      const [width, height] = patch.resolution.split(/\s*[x×]\s*/)
      scope.gameWidth = height ? width : ''
      scope.gameHeight = height || ''
    }
    changes.gamescope = scope
  }

  if (
    changes.launcherArgs ||
    changes.targetExe ||
    changes.enviromentOptions?.length ||
    patch.prefix
  ) {
    const { response } = await dialog.showMessageBox(window, {
      type: 'question',
      buttons: ['Save', 'Cancel'],
      defaultId: 1,
      cancelId: 1,
      message: 'Save these launch overrides?',
      detail: [
        'Launch overrides can run code. Only save changes you trust.',
        changes.targetExe,
        changes.launcherArgs,
        patch.prefix,
        changes.enviromentOptions?.map(({ key }) => key).join(', ')
      ]
        .filter(Boolean)
        .join('\n')
    })
    if (response !== 0) throw new Error('Launch settings unchanged.')
  }
  // Batch updates and avoid logging argument or environment values.
  config.config = { ...current, ...changes }
  config.flush()
}
