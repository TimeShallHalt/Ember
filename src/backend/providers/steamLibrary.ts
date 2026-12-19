import { execFile } from 'node:child_process'
import { lstat, readFile, readdir, realpath, stat } from 'node:fs/promises'
import { homedir } from 'node:os'
import { basename, dirname, isAbsolute, join } from 'node:path'
import { promisify } from 'node:util'
import type { LibraryEntry } from 'common/types/ember'
import { readData, saveData } from './steamStorage'

export function isAppId(id: string): boolean {
  return /^[1-9]\d{0,9}$/.test(id) && Number(id) <= 0xffffffff
}

// Steam writes quoted KeyValues. Read only string leaves, preserving numeric
// directory names and avoiding object keys or type coercion from local files.
function readFields(
  text: string,
  visit: (path: string[], value: string) => void
) {
  const token = /\s+|\/\/[^\n]*|[{}]|"((?:[^"\\]|\\.)*)"/gy
  const path: string[] = []
  let key: string | undefined
  while (token.lastIndex < text.length) {
    const next = token.exec(text)
    if (!next) throw new Error('Invalid Steam library file.')
    if (next[0] === '{') {
      if (key === undefined || path.length > 16)
        throw new Error('Invalid section.')
      path.push(key)
      key = undefined
    } else if (next[0] === '}') {
      if (key !== undefined || !path.length) throw new Error('Invalid section.')
      path.pop()
    } else if (next[1] !== undefined) {
      if (key === undefined) key = next[1].toLowerCase()
      else {
        visit([...path, key], next[1].replace(/\\(["\\])/g, '$1'))
        key = undefined
      }
    }
  }
  if (path.length || key !== undefined)
    throw new Error('Incomplete Steam file.')
}

async function fields(
  file: string,
  visit: (path: string[], value: string) => void
) {
  const info = await lstat(file)
  if (!info.isFile() || info.size > 4 * 1024 * 1024) {
    throw new Error('Invalid Steam library file.')
  }
  readFields(await readFile(file, 'utf8'), visit)
}

async function defaultRoots(): Promise<string[]> {
  // Packaged UI tests use an isolated profile even on a machine with Steam installed.
  if (process.env.CI === 'e2e') return []
  if (process.platform === 'win32') {
    const { SystemRoot, ProgramFiles } = process.env
    const folders = [
      join(
        process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)',
        'Steam'
      )
    ]
    if (ProgramFiles) folders.push(join(ProgramFiles, 'Steam'))
    // A custom Steam install can be on another drive.
    if (SystemRoot) {
      const result = await promisify(execFile)(
        join(SystemRoot, 'System32', 'reg.exe'),
        ['query', 'HKCU\\Software\\Valve\\Steam', '/v', 'SteamPath'],
        { windowsHide: true, timeout: 1500, encoding: 'utf8' }
      ).catch(() => undefined)
      const path = result?.stdout.match(/\bSteamPath\s+REG_SZ\s+(.+)/i)?.[1]
      if (path) folders.unshift(path.trim())
    }
    return folders
  }
  const home = homedir()
  const xdg = process.env.XDG_DATA_HOME
  return [
    ...(xdg ? [join(xdg, 'Steam')] : []),
    join(home, '.local/share/Steam'),
    join(home, '.steam/steam'),
    join(home, '.steam/root'),
    join(home, '.steam/debian-installation'),
    join(home, '.var/app/com.valvesoftware.Steam/.local/share/Steam'),
    join(home, 'snap/steam/common/.local/share/Steam')
  ]
}

function localPath(path: string) {
  return isAbsolute(path) && !/^[/\\]{2}/.test(path) && !path.includes('\0')
}

async function selectedRoots(): Promise<string[]> {
  const roots = await readData('folders.json')
  return Array.isArray(roots)
    ? roots
        .filter(
          (root): root is string => typeof root === 'string' && localPath(root)
        )
        .slice(0, 100)
    : []
}

/** Steam's picker, its manifests and its games refer to different levels of the same library. */
export function steamLibraryRoot(folder: string): string {
  const apps =
    basename(folder).toLowerCase() === 'common' ? dirname(folder) : folder
  return basename(apps).toLowerCase() === 'steamapps' ? dirname(apps) : folder
}

/** Persist a user-picked library in Ember, independently of the OpenID account. */
export async function rememberSteamFolder(root: string): Promise<void> {
  if (!localPath(root)) throw new Error('Select a local Steam library.')
  const folder = steamLibraryRoot(await realpath(root))
  if (
    !localPath(folder) ||
    !(await lstat(join(folder, 'steamapps'))).isDirectory()
  ) {
    throw new Error('Select a local Steam library.')
  }
  const roots = await selectedRoots()
  if (!roots.includes(folder))
    await saveData('folders.json', [folder, ...roots].slice(0, 100))
}

/** Resolve aliases once so ~/.steam/steam and ~/.local/share/Steam count once. */
export async function getSteamLibraryFolders(
  roots?: string[]
): Promise<string[]> {
  const candidates = new Set<string>()
  const sources = roots ?? [
    ...(await defaultRoots()),
    ...(await selectedRoots())
  ]
  for (const root of new Set(sources)) {
    if (!localPath(root)) continue
    candidates.add(root)
    const listed: string[] = []
    try {
      await fields(
        join(root, 'steamapps', 'libraryfolders.vdf'),
        (path, value) => {
          if (
            path[0] === 'libraryfolders' &&
            /^\d+$/.test(path[1]) &&
            (path.length === 2 || (path.length === 3 && path[2] === 'path')) &&
            localPath(value)
          )
            listed.push(value)
        }
      )
      for (const folder of listed) candidates.add(folder)
    } catch {
      // A missing or half-written index does not invalidate the default library.
    }
  }
  const folders = new Set<string>()
  for (const candidate of candidates) {
    try {
      const folder = await realpath(candidate)
      if (
        localPath(folder) &&
        (await stat(join(folder, 'steamapps'))).isDirectory()
      ) {
        folders.add(folder)
      }
    } catch {
      // Removable or unavailable libraries can remain in the index.
    }
  }
  return [...folders]
}

export interface SteamInstall extends LibraryEntry {
  title: string
}

async function readInstall(
  folder: string,
  file: string
): Promise<SteamInstall | undefined> {
  const id = /^appmanifest_(\d+)\.acf$/i.exec(file)?.[1]
  if (!id || !isAppId(id)) return
  const data = new Map<string, string>()
  await fields(join(folder, file), (path, value) => {
    if (path.length === 2 && path[0] === 'appstate') data.set(path[1], value)
  })
  // Steam creates the common directory before the first download finishes.
  // Older manifests may omit StateFlags. An installed game can also need an update.
  const flags = data.get('stateflags')
  if (flags !== undefined) {
    const state = Number(flags)
    const fullyInstalled = 4
    const removing = 1 | 2048 // Uninstalled or Uninstalling.
    if (
      !/^\d{1,10}$/.test(flags) ||
      state > 0xffffffff ||
      !(state & fullyInstalled) ||
      state & removing
    )
      return
  }
  const dir = data.get('installdir')
  if (
    data.get('appid') !== id ||
    !dir ||
    dir === '.' ||
    dir === '..' ||
    dir.includes('\0') ||
    /[\\/:]/.test(dir) ||
    /[. ]$/.test(dir)
  )
    return
  const installPath = join(folder, 'common', dir)
  if (!(await stat(installPath)).isDirectory()) return
  const size = Number(data.get('sizeondisk'))
  const lastPlayed = Number(data.get('lastplayed'))
  return {
    gameId: id,
    provider: 'steam',
    title: data.get('name') || dir,
    installed: true,
    installPath,
    sizeOnDisk: Number.isSafeInteger(size) && size >= 0 ? size : undefined,
    lastPlayed:
      lastPlayed > 0 && lastPlayed < 8640000000000
        ? lastPlayed * 1000
        : undefined,
    playtimeMinutes: 0,
    favorite: false,
    collections: [],
    updateAvailable: false
  }
}

/** Scan only selected libraries. The client owns all files under steamapps. */
export async function scanSteamGames(
  roots?: string[]
): Promise<SteamInstall[]> {
  const entries = new Map<string, SteamInstall>()
  for (const root of roots ?? (await getSteamLibraryFolders())) {
    if (!localPath(root)) continue
    const folder = join(root, 'steamapps')
    const names = (await readdir(folder).catch(() => [])).filter((name) =>
      /^appmanifest_\d+\.acf$/i.test(name)
    )
    // Limit outstanding reads on large or removable drives.
    for (let i = 0; i < names.length; i += 16) {
      const batch = await Promise.all(
        names
          .slice(i, i + 16)
          .map((name) => readInstall(folder, name).catch(() => undefined))
      )
      for (const entry of batch) if (entry) entries.set(entry.gameId, entry)
    }
  }
  return [...entries.values()]
}
