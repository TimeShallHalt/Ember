import { access, lstat, opendir, realpath, stat } from 'node:fs/promises'
import { constants } from 'node:fs'
import { basename, dirname, extname, join } from 'node:path'
import { type BrowserWindow, dialog, shell } from 'electron'
import type { LibraryEntry } from 'common/types/ember'
import { addLocalGame } from './official'
import { rememberSteamFolder, scanSteamGames } from './steam'
import { steamLibraryRoot } from './steamLibrary'
import {
  inDirectory,
  pathIsLocal,
  scanFolders,
  steamManaged
} from './nativeValidation'

const nonGame =
  /^(?:unins|setup|install|crash|redist|dxsetup|vcredist|unitycrash|dotnet|uninstall|vc_redist)/i
const skipped =
  /^(?:steamapps|__redist|_commonredist|redist|directx|redistributables|support|dependencies|drive_c|prefixes|windows)$/i

function displayName(file: string) {
  return (
    basename(file, extname(file)).replace(/[_-]+/g, ' ').trim() ||
    basename(file)
  )
}

async function validExecutable(file: string): Promise<boolean> {
  if (!pathIsLocal(file) || steamManaged(file)) return false
  if (!(await lstat(file)).isFile()) return false
  if (/\.exe$/i.test(file)) return true
  if (process.platform === 'win32') return false
  return access(file, constants.X_OK).then(
    () => true,
    () => false
  )
}

export async function showFolder(path?: string) {
  if (!path || !pathIsLocal(path)) throw new Error('Folder unavailable.')
  // Never pass a file path to openPath. That would execute the file.
  const folder = (await stat(path)).isDirectory() ? path : dirname(path)
  if (!(await stat(folder)).isDirectory())
    throw new Error('Folder unavailable.')
  if (await shell.openPath(folder))
    throw new Error('Could not open this folder.')
}

export async function pickExecutable(window: BrowserWindow) {
  const { filePaths, canceled } = await dialog.showOpenDialog(window, {
    title: 'Add a local game',
    properties: ['openFile'],
    filters:
      process.platform === 'win32'
        ? [{ name: 'Executable', extensions: ['exe'] }]
        : undefined
  })
  if (canceled || !filePaths.length) return
  const file = await realpath(filePaths[0])
  if (steamManaged(file)) throw new Error('Use Steam to launch this game.')
  if (!(await validExecutable(file)))
    throw new Error('Choose an executable game file.')
  const game = await addLocalGame(file, displayName(file))
  return game.title
}

/** Limit work and stay within the user's selected tree. Never execute candidates. */
export async function discoverGames(root: string, installed: Set<string>) {
  const candidates: string[] = []
  const queue = [{ path: root, depth: 0 }]
  let visited = 0
  while (queue.length && candidates.length < 100 && visited < 5000) {
    const directory = queue.shift()
    if (
      !directory ||
      installed.has(directory.path) ||
      steamManaged(directory.path)
    )
      continue
    const stream = await opendir(directory.path).catch(() => undefined)
    if (!stream) continue
    const files: string[] = []
    const children: string[] = []
    for await (const entry of stream) {
      if (++visited > 5000) break
      if (entry.name.startsWith('.') || entry.isSymbolicLink()) continue
      const path = join(directory.path, entry.name)
      if (entry.isDirectory() && !skipped.test(entry.name)) {
        children.push(path)
      } else if (
        entry.isFile() &&
        !nonGame.test(entry.name) &&
        (/\.(?:exe|x86_64|appimage)$/i.test(entry.name) ||
          (!extname(entry.name) && basename(directory.path) === entry.name))
      ) {
        files.push(path)
      }
    }
    for (const file of files.sort()) {
      if (candidates.length >= 100) break
      if (
        !installed.has(file) &&
        (await validExecutable(file).catch(() => false))
      ) {
        const actual = await realpath(file).catch(() => undefined)
        if (actual && inDirectory(root, actual) && !steamManaged(actual))
          candidates.push(actual)
      }
    }
    if (directory.depth < 2) {
      queue.push(
        ...children.map((path) => ({ path, depth: directory.depth + 1 }))
      )
    }
  }
  return candidates
}

export async function scanLibrary(
  window: BrowserWindow,
  input: string[],
  allowed: Set<string>,
  entries: LibraryEntry[]
) {
  const roots = new Set(scanFolders.parse(input))
  const result: Record<string, number> = {}
  const installed = new Set(
    entries.flatMap((item) =>
      item.installed && item.installPath ? [item.installPath] : []
    )
  )
  const discovered = new Set<string>()
  for (const root of roots) {
    if (!allowed.has(root) || !pathIsLocal(root))
      throw new Error('Select a folder to scan.')
    const actual = await realpath(root).catch(() => undefined)
    result[root] = 0
    if (!actual || !pathIsLocal(actual)) continue
    const library = steamLibraryRoot(actual)
    const apps = await lstat(join(library, 'steamapps')).catch(
      (error: NodeJS.ErrnoException) => {
        if (error.code === 'ENOENT') return
        throw new Error(
          'Could not read this games folder. Check its permissions.'
        )
      }
    )
    if (apps?.isDirectory() || apps?.isSymbolicLink()) {
      await rememberSteamFolder(actual)
      result[root] = (await scanSteamGames([library])).length
      continue
    }
    if (steamManaged(root) || steamManaged(actual)) continue
    const paths = await discoverGames(actual, installed)
    result[root] =
      paths.length +
      [...installed].filter((path) => inDirectory(actual, path)).length
    paths.forEach((path) => discovered.add(path))
  }

  // Review the exact executables before registering them. Unexpected setup
  // programs or a symlinked Steam directory must never become local launches.
  const found = [...discovered]
  for (let offset = 0; offset < found.length; offset += 8) {
    const batch = found.slice(offset, offset + 8)
    const { response } = await dialog.showMessageBox(window, {
      type: 'question',
      buttons: ['Add games', 'Skip', 'Stop'],
      defaultId: 1,
      cancelId: 2,
      message: 'Add these games to your library?',
      detail: batch.join('\n')
    })
    if (response === 2) break
    if (response !== 0) continue
    for (const file of batch) {
      if ((await realpath(file)) === file && (await validExecutable(file))) {
        await addLocalGame(file, displayName(file))
      }
    }
  }
  return result
}
