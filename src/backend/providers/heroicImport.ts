import { constants } from 'node:fs'
import { access, readFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { dirname, isAbsolute, join, normalize, resolve } from 'node:path'
import { addLocalGame } from './official'

const maxFileBytes = 4 * 1024 * 1024
const configDirs = () => {
  const dirs: string[] = []
  const home =
    process.platform === 'win32' ? homedir() : process.env.HOME || homedir()
  if (process.platform === 'win32') {
    const appData = process.env.APPDATA
    if (appData) dirs.push(join(appData, 'heroic'))
    if (process.env.LOCALAPPDATA)
      dirs.push(
        join(process.env.LOCALAPPDATA, 'Programs', 'heroic', 'resources')
      )
  } else {
    const xdg = process.env.XDG_CONFIG_HOME
    dirs.push(join(xdg || join(home, '.config'), 'heroic'))
    if (process.platform === 'linux')
      dirs.push(
        join(
          home,
          '.var',
          'app',
          'com.heroicgameslauncher.hgl',
          'config',
          'heroic'
        )
      )
  }
  return [...new Set(dirs)]
}

type Json = Record<string, unknown>
const isJson = (value: unknown): value is Json =>
  !!value && typeof value === 'object' && !Array.isArray(value)

function text(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim()
    ? value.trim().slice(0, 300)
    : undefined
}

function entriesFromJson(raw: unknown): Json[] {
  if (Array.isArray(raw)) return raw.filter(isJson)
  if (!isJson(raw)) return []
  if (Array.isArray(raw.installed)) return raw.installed.filter(isJson)
  if (Array.isArray(raw.games)) return raw.games.filter(isJson)
  // Heroic stores most installed lists as an object keyed by app name.
  return Object.values(raw).filter(isJson)
}

async function readJson(file: string): Promise<unknown> {
  try {
    const raw = await readFile(file)
    if (raw.byteLength > maxFileBytes) return undefined
    return JSON.parse(raw.toString('utf8'))
  } catch {
    return undefined
  }
}

type InstalledEntry = {
  title?: string
  executable?: string
  installPath?: string
  platform?: string
  appName?: string
}

function installedEntry(value: Json, base: string): InstalledEntry | undefined {
  const install = isJson(value.install) ? value.install : undefined
  const rawExecutable =
    text(install?.executable) ??
    text(value.executable) ??
    text(value.exec) ??
    text(install?.exec)
  const rawPath = text(value.install_path) ?? text(value.path) ?? base
  const rawTitle = text(value.title) ?? text(value.name)
  const appName = text(value.app_name) ?? text(value.id)
  const platform = text(install?.platform) ?? text(value.platform)
  // Sideloaded desktop entries point at a launcher, not the game binary.
  if (
    rawExecutable &&
    /\.desktop$/i.test(rawExecutable) &&
    !text(install?.executable)
  )
    return undefined
  const directory = rawPath
    ? isAbsolute(rawPath)
      ? rawPath
      : resolve(base, rawPath)
    : base
  const candidate = rawExecutable ?? rawPath
  if (!candidate) return undefined
  const executable = isAbsolute(candidate)
    ? normalize(candidate)
    : resolve(directory, candidate)
  return {
    title: rawTitle,
    executable,
    installPath: rawPath ? directory : undefined,
    platform,
    appName
  }
}

async function titlesFrom(file: string): Promise<Map<string, string>> {
  const titles = new Map<string, string>()
  for (const entry of entriesFromJson(await readJson(file))) {
    const id = text(entry.app_name) ?? text(entry.id)
    const title = text(entry.title) ?? text(entry.name)
    if (id && title && !titles.has(id)) titles.set(id, title)
  }
  return titles
}

async function collectCandidates(config: string): Promise<InstalledEntry[]> {
  const found: InstalledEntry[] = []
  const sources: {
    installed: string
    libraries: string[]
    base?: string
  }[] = [
    {
      installed: join(config, 'legendary', 'installed.json'),
      libraries: [join(config, 'legendary', 'library.json')]
    },
    {
      installed: join(config, 'gog_store', 'installed.json'),
      libraries: [join(config, 'gog_store', 'library.json')]
    },
    {
      installed: join(config, 'nile_config', 'nile', 'installed.json'),
      libraries: [join(config, 'nile_config', 'nile', 'library.json')]
    },
    {
      installed: join(config, 'sideload_apps', 'library.json'),
      libraries: []
    },
    {
      installed: join(config, 'store', 'library.json'),
      libraries: []
    }
  ]
  for (const source of sources) {
    const raw = await readJson(source.installed)
    const rows = entriesFromJson(raw)
    if (!rows.length) continue
    let titles: Map<string, string> | undefined
    for (const row of rows) {
      const base = source.base ?? dirname(source.installed)
      const entry = installedEntry(row, base)
      if (!entry) continue
      if (!entry.title && entry.appName) {
        if (!titles) {
          titles = new Map()
          for (const library of source.libraries) {
            for (const [id, title] of await titlesFrom(library))
              if (!titles.has(id)) titles.set(id, title)
          }
          await Promise.all(
            sources
              .flatMap((other) => other.libraries)
              .filter((library) => !source.libraries.includes(library))
              .map(async (library) => {
                for (const [id, title] of await titlesFrom(library))
                  if (!titles!.has(id)) titles!.set(id, title)
              })
          )
        }
        entry.title = titles.get(entry.appName)
      }
      if (!entry.title) entry.title = entry.appName
      if (entry.title && entry.executable) found.push(entry)
    }
  }
  return found
}

const normalizeKey = (file: string) =>
  process.platform === 'win32' ? normalize(file).toLowerCase() : normalize(file)

export type HeroicImportResult = {
  added: number
  skipped: number
  found: number
}

/** Imports games already installed by the Heroic launcher as local entries. */
export async function importHeroicGames(): Promise<HeroicImportResult> {
  const seen = new Set<string>()
  let found = 0
  let added = 0
  let skipped = 0
  for (const config of configDirs()) {
    for (const entry of await collectCandidates(config)) {
      if (!entry.title || !entry.executable) continue
      const key = normalizeKey(entry.executable)
      if (seen.has(key)) continue
      seen.add(key)
      found++
      // addLocalGame validates the file and rejects duplicates in our library.
      try {
        await access(entry.executable, constants.F_OK)
        await addLocalGame(entry.executable, entry.title)
        added++
      } catch {
        skipped++
      }
    }
  }
  return { found, added, skipped }
}

export function heroicImportMessage(result: HeroicImportResult): string {
  if (!result.found) return 'No installed Heroic games were found.'
  const parts = [
    `Imported ${result.added} Heroic game${result.added === 1 ? '' : 's'}.`
  ]
  if (result.skipped)
    parts.push(
      `${result.skipped} skipped (already added, invalid, or missing a runnable file).`
    )
  return parts.join(' ')
}
