import { checkout } from './storeWindow'
import { app, BrowserWindow, dialog, shell } from 'electron'
import Store from 'electron-store'
import { changeLanguage } from 'i18next'
import {
  mkdir,
  readFile,
  readdir,
  realpath,
  stat,
  statfs,
  unlink,
  writeFile
} from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { backendEvents } from 'backend/backend_events'
import { GlobalConfig } from 'backend/config'
import { appFolder, publicDir, userHome } from 'backend/constants/paths'
import type {
  NativeAction,
  NativeInfo,
  ProviderId,
  Settings
} from 'common/types/ember'
import { getSteamLibraryFolders, hasSteamKey, saveSteamKey } from './steam'
import { pickExecutable, showFolder } from './nativeLibrary'
import { heroicImportMessage, importHeroicGames } from './heroicImport'
import { pathIsLocal, settingsPatch, steamManaged } from './nativeValidation'

async function setLoginItem(enabled: boolean) {
  if (!app.isPackaged)
    throw new Error('Start on boot requires an installed copy of Ember.')
  if (process.platform !== 'linux') {
    app.setLoginItemSettings({ openAtLogin: enabled })
    return
  }
  const config = process.env.XDG_CONFIG_HOME || join(userHome, '.config')
  const path = join(config, 'autostart', 'games.ember.launcher.desktop')
  if (!enabled) {
    try {
      await unlink(path)
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
    }
    return
  }
  const binary = process.env.APPIMAGE || process.execPath
  if (!pathIsLocal(binary) || /[\r\n]/.test(binary))
    throw new Error('Invalid installation path.')
  const escaped = binary.replace(/(["\x60$\\])/g, '\\$1').replaceAll('%', '%%')
  await mkdir(dirname(path), { recursive: true })
  await writeFile(
    path,
    `[Desktop Entry]\nType=Application\nName=Ember\nExec="${escaped}"\n`
  )
}

async function diskInfo(path: string) {
  while (path !== dirname(path)) {
    const info = await statfs(path).catch(() => undefined)
    if (info)
      return {
        diskFreeBytes: info.bavail * info.bsize,
        diskTotalBytes: info.blocks * info.bsize
      }
    path = dirname(path)
  }
  return {}
}

// The old image store used SHA-256 filenames. These are unused by the new
// Chromium HTTP cache. Do not treat unknown files in game folders as orphans.
async function unusedFiles() {
  const cache = join(appFolder, 'images-cache')
  const actual = await realpath(cache).catch(() => undefined)
  if (!actual || resolve(cache) !== actual) return []
  const files = await readdir(cache, { withFileTypes: true }).catch(() => [])
  return files
    .filter((file) => file.isFile() && /^[a-f0-9]{64}$/.test(file.name))
    .map((file) => join(cache, file.name))
}

async function showLicense(parent: BrowserWindow) {
  const text = await readFile(join(publicDir, 'COPYING'), 'utf8').catch(() =>
    readFile(join(app.getAppPath(), 'COPYING'), 'utf8')
  )
  const reader = new BrowserWindow({
    parent,
    width: 840,
    height: 760,
    title: 'GNU General Public License',
    autoHideMenuBar: true,
    webPreferences: {
      sandbox: true,
      nodeIntegration: false,
      contextIsolation: true
    }
  })
  reader.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  reader.webContents.on('will-navigate', (e) => e.preventDefault())
  await reader.loadURL(
    `data:text/plain;charset=utf-8,${encodeURIComponent(text)}`
  )
}

export class NativeSettings {
  private readonly store = new Store<{ preferences: Partial<Settings> }>({
    cwd: appFolder,
    name: 'ember-settings',
    clearInvalidConfig: true
  })
  private readonly defaultPath =
    GlobalConfig.get().getSettings().defaultInstallPath
  private keySaved = false
  private listedOrphans = new Set<string>()
  private preferences: Partial<Settings> = {}
  readonly folders = new Set<string>()

  constructor(private readonly window: BrowserWindow) {
    const stored = settingsPatch.safeParse(this.store.get('preferences', {}))
    if (stored.success) this.preferences = stored.data
    this.folders.add(this.defaultPath)
    this.folders.add(join(userHome, 'Games'))
    for (const path of Object.values(
      this.preferences.downloadPathByProvider || {}
    )) {
      if (path && pathIsLocal(path)) this.folders.add(path)
    }
    window.on('minimize', () => {
      if (
        this.preferences.minimiseToTray &&
        !GlobalConfig.get().getSettings().noTrayIcon
      )
        window.hide()
    })
  }

  async refreshKey() {
    this.keySaved = await hasSteamKey().catch(() => false)
  }

  get current(): Partial<Settings> {
    return { ...this.preferences, steamApiKeySaved: this.keySaved }
  }

  installPath(id: ProviderId) {
    const directory =
      this.preferences.downloadPathByProvider?.[id] || this.defaultPath
    if (!pathIsLocal(directory) || steamManaged(directory))
      throw new Error('Select a game installation folder.')
    return directory
  }

  async save(input: Partial<Settings>) {
    const patch = settingsPatch.parse(input)
    for (const path of Object.values(patch.downloadPathByProvider || {})) {
      if (!pathIsLocal(path) || steamManaged(path) || !this.folders.has(path)) {
        throw new Error('Select a game installation folder.')
      }
    }
    if (input.steamApiKey !== undefined) {
      if (typeof input.steamApiKey !== 'string')
        throw new Error('Invalid Steam API key.')
      await saveSteamKey(input.steamApiKey.trim())
      await this.refreshKey()
    }
    if (
      patch.startOnBoot !== undefined &&
      patch.startOnBoot !== (this.preferences.startOnBoot ?? false)
    )
      await setLoginItem(patch.startOnBoot)
    const config = GlobalConfig.get()
    if (patch.closeBehaviour)
      config.setSetting('exitToTray', patch.closeBehaviour === 'minimise')
    if (patch.logLevel)
      config.setSetting('verboseLogs', patch.logLevel === 'debug')
    if (patch.autoUpdatePolicy)
      config.setSetting('autoUpdateGames', patch.autoUpdatePolicy === 'auto')
    if (patch.language) {
      config.setSetting('language', patch.language)
      await changeLanguage(patch.language)
      backendEvents.emit('languageChanged')
    }
    // The secret and key status are intentionally absent from this schema.
    this.preferences = { ...this.preferences, ...patch }
    this.store.set('preferences', this.preferences)
  }

  async info(): Promise<NativeInfo> {
    const [steamFolders, disk, orphans] = await Promise.all([
      getSteamLibraryFolders().catch(() => []),
      diskInfo(this.defaultPath),
      unusedFiles()
    ])
    steamFolders.forEach((folder) => this.folders.add(folder))
    this.listedOrphans = new Set(orphans)
    return {
      folders: [...this.folders],
      ...disk,
      orphans,
      version: app.getVersion(),
      platform: process.platform
    }
  }

  async pickFolder() {
    const selection = await dialog.showOpenDialog(this.window, {
      title: 'Choose a games folder',
      properties: ['openDirectory', 'createDirectory']
    })
    if (selection.canceled || !selection.filePaths.length) return
    const folder = await realpath(selection.filePaths[0])
    if (!pathIsLocal(folder)) throw new Error('Choose a local folder.')
    this.folders.add(folder)
    return folder
  }

  private async exportSettings() {
    const { canceled, filePath } = await dialog.showSaveDialog(this.window, {
      title: 'Export settings',
      defaultPath: 'Ember-settings.json',
      filters: [{ name: 'Settings', extensions: ['json'] }]
    })
    if (canceled || !filePath) return
    await writeFile(
      filePath,
      JSON.stringify(settingsPatch.parse(this.preferences), null, 2),
      { mode: 0o600 }
    )
    return 'Settings exported.'
  }

  private async importSettings() {
    const { canceled, filePaths } = await dialog.showOpenDialog(this.window, {
      title: 'Import settings',
      properties: ['openFile'],
      filters: [{ name: 'Settings', extensions: ['json'] }]
    })
    if (canceled || !filePaths.length) return
    const file = filePaths[0]
    if ((await stat(file)).size > 256 * 1024)
      throw new Error('Settings file is too large.')
    const patch = settingsPatch.parse(JSON.parse(await readFile(file, 'utf8')))
    // A portable settings file must not silently register a startup program
    // or authorize new filesystem paths on this machine.
    delete patch.startOnBoot
    delete patch.downloadPathByProvider
    if (!Object.keys(patch).length) throw new Error('No valid settings found.')
    await this.save(patch)
    return 'Settings imported. Existing startup and folder preferences were kept.'
  }

  async run(action: NativeAction): Promise<string | undefined> {
    switch (action) {
      case 'open-config':
        await showFolder(appFolder)
        return
      case 'open-downloads':
        await mkdir(this.defaultPath, { recursive: true })
        await showFolder(this.defaultPath)
        return
      case 'add-local':
        return pickExecutable(this.window)
      case 'browse-steam':
        await checkout('steam', new URL('https://store.steampowered.com/'))
        return
      case 'browse-epic':
        await checkout('epic', new URL('https://store.epicgames.com/'))
        return
      case 'import-heroic':
        return heroicImportMessage(await importHeroicGames())
      case 'export':
        return this.exportSettings()
      case 'import':
        return this.importSettings()
      case 'steam-key':
        await shell.openExternal('https://steamcommunity.com/dev/apikey')
        return
      case 'clear-cache':
        await this.window.webContents.session.clearCache()
        return 'Image cache cleared.'
      case 'cleanup': {
        let count = 0
        for (const file of await unusedFiles()) {
          if (this.listedOrphans.has(file)) {
            await shell.trashItem(file)
            count++
          }
        }
        this.listedOrphans.clear()
        return `${count} unused files moved to the trash.`
      }
      case 'license':
        await showLicense(this.window)
        return
      default:
        throw new Error('Unknown native action.')
    }
  }
}
