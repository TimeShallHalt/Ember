/**
 * AstralGames as an Ember provider.
 *
 * Search and game pages are public, so the account is always connected and the
 * storefront works without a login. Games download from the same peer mirrors
 * the website uses. Most live mirrors hand the file to the browser itself
 * (Cloudflare Turnstile gates the file URL, and the ticket only works inside
 * the browser that solved it), so those transfers run in a hidden WebView2
 * helper; it surfaces the window only when a person needs to tick the box.
 * Everything else — direct URLs, extraction, installed records — runs here.
 */
import { spawn, type ChildProcess } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { copyFileSync, createWriteStream, existsSync, mkdirSync } from 'node:fs'
import {
  mkdir,
  readFile,
  readdir,
  rename,
  rm,
  stat,
  writeFile
} from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { homedir } from 'node:os'
import { app } from 'electron'
import { z } from 'zod'
import type {
  Account,
  Capability,
  GameDetail,
  GameSummary,
  LibraryEntry
} from 'common/types/ember'
import {
  astralFetch,
  astralGame,
  astralMirrors,
  astralSearch,
  astralSummary,
  mochaShare,
  mochaToken,
  pickMirror,
  type AstralGame
} from './astralApi'
import {
  beginAstralTask,
  registerAstralControl,
  unregisterAstralControl,
  updateAstralTask
} from './astralTasks'
import {
  gameId as validGameId,
  inDirectory,
  pathIsLocal
} from './nativeValidation'
import type { InstallEvent, InstallOptions, Provider } from './types'

const PROGRESS_MS = 200

/** Resolved lazily: these tests import the provider registry without a userData path. */
function appData() {
  return app.getPath('userData')
}
function recordFile() {
  return join(appData(), 'astral-games.json')
}
function helperExe() {
  return join(appData(), 'webview', 'ember-webview.exe')
}
function helperDir() {
  return join(appData(), 'webview')
}

const image = z
  .string()
  .max(2048)
  .url()
  .refine((url) => url.startsWith('https://'))
  .optional()
  .catch(undefined)
const localPath = z
  .string()
  .refine(pathIsLocal)
  .refine((path) => !/(?:^|[\\/])\.{1,2}(?:[\\/]|$)/.test(path))
const integer = z.number().int().nonnegative().safe()
const savedGame = z.object({
  gameId: validGameId,
  title: z.string().trim().min(1),
  installPath: localPath.refine((path) => dirname(path) !== path),
  executable: localPath.optional().catch(undefined),
  installedAt: integer,
  sizeBytes: integer.optional().catch(undefined),
  steamId: z
    .string()
    .regex(/^[1-9]\d{0,9}$/)
    .optional()
    .catch(undefined),
  coverUrl: image,
  capsuleUrl: image,
  platforms: z.array(z.string()).optional().catch(undefined)
})
type AstralRecord = z.infer<typeof savedGame>

interface DownloadHooks {
  onLog(line: string): void
  onProgress(done: number, total: number): void
}

type Records = Record<string, AstralRecord>
let records: Records | undefined
let pending = Promise.resolve()
const details = new Map<string, AstralGame>()
const lastSample = new Map<string, { at: number; done: number }>()

// Serialize reloads and the final record update of each install or removal.
// Downloads run independently, and each edit starts from the latest snapshot.
function serial<T>(operation: () => Promise<T>) {
  const result = pending.then(operation)
  pending = result.then(
    () => undefined,
    () => undefined
  )
  return result
}

async function readRecords(): Promise<Records> {
  const hasInstalls = records && Object.keys(records).length > 0
  let raw: unknown
  try {
    raw = JSON.parse(await readFile(recordFile(), 'utf8'))
  } catch (error) {
    // Do not cache a damaged or unreadable file as a fresh empty library.
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT' || hasInstalls)
      throw new Error('Could not read saved AstralGames installations.')
    raw = {}
  }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw))
    throw new Error('Invalid AstralGames installation list.')
  const loaded = Object.create(null) as Records
  for (const [id, value] of Object.entries(raw)) {
    const parsed = savedGame.safeParse(value)
    if (!parsed.success || parsed.data.gameId !== id) continue
    const record = parsed.data
    if (
      record.executable &&
      !inDirectory(record.installPath, record.executable)
    )
      record.executable = undefined
    loaded[id] = record
  }
  if (hasInstalls && Object.keys(raw).length && !Object.keys(loaded).length)
    throw new Error('Invalid AstralGames installation list.')
  return loaded
}

function loadRecords(refresh = false) {
  return serial(async () => {
    if (refresh || !records) {
      try {
        records = await readRecords()
      } catch (error) {
        // A broken file on first launch must not take down the store. An
        // explicit sync reports the failure, and edits still require a
        // successful disk read so they cannot overwrite the damaged file.
        if (refresh || records) throw error
        records = Object.create(null) as Records
      }
    }
    return records
  })
}

function editRecords(edit: (next: Records) => void | Promise<void>) {
  return serial(async () => {
    const next = await readRecords()
    await edit(next)
    const file = recordFile()
    await mkdir(dirname(file), { recursive: true })
    const tmp = file + '.' + randomUUID() + '.tmp'
    try {
      await writeFile(tmp, JSON.stringify(next, null, 2), {
        flag: 'wx',
        mode: 0o600
      })
      await rename(tmp, file)
      records = next
    } catch (error) {
      await rm(tmp, { force: true }).catch(() => undefined)
      throw error
    }
  })
}

async function resolveGame(id: string): Promise<AstralGame> {
  validGameId.parse(id)
  const cached = details.get(id)
  // Search rows omit the container id, so they cannot resolve mirrors alone.
  if (cached?.containerId) return cached
  const game = await astralGame(id)
  details.set(id, game)
  return game
}

function entryFor(record: AstralRecord): LibraryEntry {
  return {
    gameId: record.gameId,
    provider: 'astral',
    installed: true,
    installPath: record.installPath,
    sizeOnDisk: record.sizeBytes,
    playtimeMinutes: 0,
    lastPlayed: record.installedAt,
    favorite: false,
    collections: [],
    updateAvailable: false
  }
}

/** A search result has no library row yet; this unblocks install from it. */
function placeholderEntry(gameId: string): LibraryEntry {
  return {
    gameId,
    provider: 'astral',
    installed: false,
    playtimeMinutes: 0,
    favorite: false,
    collections: [],
    updateAvailable: false
  }
}

function summaryFor(game: AstralGame, installed: boolean): GameSummary {
  return {
    ...astralSummary(game),
    installed,
    owned: true,
    sizeBytes: game.sizeBytes
  }
}

function installedGame(record: AstralRecord): AstralGame {
  return {
    slug: record.gameId,
    title: record.title,
    steamId: record.steamId,
    containerId: '',
    platforms: record.platforms ?? ['windows'],
    sizeBytes: record.sizeBytes,
    coverUrl: record.coverUrl,
    capsuleUrl: record.capsuleUrl
  }
}

// Sync and cold start use the same records. A missing or unavailable store
// listing must never make an installed game disappear.
async function installedLibrary() {
  const saved = await loadRecords()
  return Object.values(saved).map((record) =>
    summaryFor(installedGame(record), true)
  )
}

// ---------- WebView2 helper ----------

/**
 * The helper is built from tools/ember-tool/webview and cached under the
 * app's data folder so its WebView2 profile (clearance cookies) is stable.
 */
function helperPath(): string | undefined {
  const exe = helperExe()
  if (existsSync(exe)) return exe
  const appPath = app.getAppPath()
  const unpacked = (path: string) =>
    path.replace('app.asar', 'app.asar.unpacked')
  const candidates = [
    process.env.EMBER_WEBVIEW_EXE,
    // Packaged builds carry the helper in build/bin next to the other tools.
    unpacked(
      join(appPath, 'build', 'bin', 'x64', 'win32', 'ember-webview.exe')
    ),
    // Development runs use the copy prepared from tools/ember-webview.
    join(appPath, 'public', 'bin', 'x64', 'win32', 'ember-webview.exe'),
    join(
      appPath,
      'tools',
      'ember-webview',
      'target',
      'release',
      'ember-webview.exe'
    ),
    join(
      appPath,
      '..',
      'tools',
      'ember-webview',
      'target',
      'release',
      'ember-webview.exe'
    ),
    join(
      appPath,
      '..',
      'tools',
      'ember-tool',
      'webview',
      'target',
      'release',
      'ember-webview.exe'
    ),
    join(
      process.cwd(),
      '..',
      'tools',
      'ember-tool',
      'webview',
      'target',
      'release',
      'ember-webview.exe'
    ),
    join(homedir(), '.ember-tool', 'webview', 'ember-webview.exe')
  ].filter((path): path is string => Boolean(path))
  const source = candidates.find((path) => existsSync(path))
  if (!source) return undefined
  try {
    mkdirSync(helperDir(), { recursive: true })
    copyFileSync(source, exe)
    return exe
  } catch {
    // Read-only app folder: use the user-level helper and its existing profile.
    return source
  }
}

interface HelperRun {
  promise: Promise<void>
  cancel(): void
}

function runHelper(
  exe: string,
  shareUrl: string,
  dest: string,
  total: number,
  hooks: DownloadHooks
): HelperRun {
  const child: ChildProcess = spawn(
    exe,
    [shareUrl, dest, '--total', String(total), '--hidden'],
    { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true }
  )
  let cancelled = false
  let settled = false
  let lastEmit = 0

  const promise = new Promise<void>((resolve, reject) => {
    const finish = (error?: Error) => {
      if (settled) return
      settled = true
      if (error) reject(error)
      else resolve()
    }

    let buffer = ''
    child.stdout?.on('data', (chunk: Buffer) => {
      buffer += chunk.toString('utf8')
      let index: number
      while ((index = buffer.indexOf('\n')) >= 0) {
        const line = buffer.slice(0, index).trim()
        buffer = buffer.slice(index + 1)
        if (!line.startsWith('{')) continue
        let msg: Record<string, unknown>
        try {
          const parsed: unknown = JSON.parse(line)
          if (!parsed || typeof parsed !== 'object') continue
          msg = parsed as Record<string, unknown>
        } catch {
          continue
        }
        if (msg.type === 'needs_user') {
          hooks.onLog(
            'Verification needed — tick the box in the Ember verification window.'
          )
        } else if (msg.type === 'shown') {
          hooks.onLog('Opened the verification window.')
        } else if (msg.type === 'download_started') {
          hooks.onLog('Download started.')
        } else if (msg.type === 'ticket') {
          hooks.onLog('Verification accepted — the browser is taking the file.')
        } else if (msg.type === 'progress') {
          const now = Date.now()
          if (now - lastEmit >= PROGRESS_MS) {
            lastEmit = now
            hooks.onProgress(Number(msg.bytes) || 0, Number(msg.total) || total)
          }
        } else if (msg.type === 'download_done') {
          if (msg.ok) {
            hooks.onProgress(Number(total) || 0, Number(total) || 0)
            finish()
          } else {
            finish(new Error('The mirror interrupted the download.'))
          }
        } else if (msg.type === 'closed') {
          finish(
            new Error(
              'The verification window closed before the download finished.'
            )
          )
        } else if (msg.type === 'error') {
          finish(
            new Error(
              typeof msg.message === 'string'
                ? msg.message
                : 'WebView2 helper error'
            )
          )
        }
      }
    })
    child.stderr?.on('data', (chunk: Buffer) => {
      const text = chunk.toString('utf8').trim()
      if (text) hooks.onLog(text.slice(0, 300))
    })
    child.on('error', (error) => finish(error))
    child.on('exit', (code) => {
      if (cancelled) finish(new Error('Download cancelled.'))
      else finish(new Error(`WebView2 helper exited (${code ?? '?'}).`))
    })
  })

  return {
    promise,
    cancel() {
      cancelled = true
      try {
        child.kill()
      } catch {
        // already gone
      }
    }
  }
}

// ---------- direct HTTP download ----------

interface Gate {
  paused: boolean
  resume(): void
  waitIfPaused(): Promise<void>
}

function makeGate(): Gate {
  let waiters: (() => void)[] = []
  return {
    paused: false,
    resume() {
      this.paused = false
      for (const wake of waiters) wake()
      waiters = []
    },
    waitIfPaused() {
      if (!this.paused) return Promise.resolve()
      return new Promise<void>((resolve) => waiters.push(resolve))
    }
  }
}

async function downloadDirect(
  url: string,
  dest: string,
  signal: AbortSignal,
  hooks: DownloadHooks,
  gate: Gate
): Promise<void> {
  const res = await astralFetch(url, {
    signal,
    headers: { referer: 'https://mocha.my/', accept: '*/*' }
  })
  if (!res.ok || !res.body)
    throw new Error(`Mirror refused the download (${res.status}).`)
  const total = Number(res.headers.get('content-length')) || 0
  const out = createWriteStream(dest)
  const reader = res.body.getReader()
  let done = 0
  let lastEmit = 0
  try {
    for (;;) {
      await gate.waitIfPaused()
      const { done: end, value } = await reader.read()
      if (end) break
      if (!value) continue
      done += value.length
      await new Promise<void>((resolve, reject) => {
        out.write(value, (error) => {
          if (error) reject(error)
          else resolve()
        })
      })
      const now = Date.now()
      if (now - lastEmit >= PROGRESS_MS) {
        lastEmit = now
        hooks.onProgress(done, total)
      }
    }
  } finally {
    await new Promise<void>((resolve) => out.end(() => resolve()))
  }
}

// ---------- extraction ----------

interface CommandResult {
  code: number | null
  missing: boolean
  tail: string
}

function runCommand(cmd: string, args: string[]): Promise<CommandResult> {
  return new Promise((resolve) => {
    const child = spawn(cmd, args, {
      stdio: ['ignore', 'ignore', 'pipe'],
      windowsHide: true
    })
    let tail = ''
    child.stderr?.on('data', (chunk: Buffer) => {
      tail = (tail + chunk.toString('utf8')).slice(-2000)
    })
    child.on('error', () => resolve({ code: null, missing: true, tail: '' }))
    child.on('exit', (code) =>
      resolve({ code, missing: false, tail: tail.trim() })
    )
  })
}

function sevenZipPath(): string | undefined {
  const candidates = [
    process.env.SEVEN_ZIP,
    'C:\\Program Files\\7-Zip\\7z.exe',
    'C:\\Program Files (x86)\\7-Zip\\7z.exe'
  ]
  return candidates.find(
    (path): path is string => Boolean(path) && existsSync(path as string)
  )
}

/**
 * Mirrors ship zstd-in-zip. Windows' bundled bsdtar reads it; 7-Zip only
 * reads it from 24.09, so it is a fallback, never the first choice.
 */
async function extractZip(
  archive: string,
  dest: string,
  onLog: (line: string) => void
): Promise<void> {
  await mkdir(dest, { recursive: true })
  const attempts: { label: string; cmd: string; args: string[] }[] = [
    { label: 'tar', cmd: 'tar', args: ['-xf', archive, '-C', dest] }
  ]
  const seven = sevenZipPath()
  if (seven)
    attempts.push({
      label: '7-Zip',
      cmd: seven,
      args: ['x', '-y', '-o' + dest, archive]
    })
  attempts.push({
    label: 'PowerShell',
    cmd: 'powershell',
    args: [
      '-NoProfile',
      '-Command',
      `Expand-Archive -LiteralPath '${archive.replace(/'/g, "''")}' -DestinationPath '${dest.replace(/'/g, "''")}' -Force`
    ]
  })

  const failures: string[] = []
  for (const attempt of attempts) {
    onLog(`Extracting with ${attempt.label}.`)
    const result = await runCommand(attempt.cmd, attempt.args)
    if (result.missing) continue
    if (result.code === 0 || (attempt.label === 'tar' && result.code === 1)) {
      const entries = await readdir(dest).catch(() => [])
      if (entries.length) return
    }
    const last = result.tail.split('\n').slice(-2).join(' ').slice(0, 200)
    failures.push(
      `${attempt.label} exited ${result.code ?? '?'}${last ? `: ${last}` : ''}`
    )
  }
  throw new Error(`Extraction failed — ${failures.join(' | ')}`)
}

async function findExecutable(
  dir: string,
  title: string
): Promise<string | undefined> {
  const entries = await readdir(dir, { withFileTypes: true }).catch(() => [])
  const executables = entries
    .filter((entry) => entry.isFile() && /\.exe$/i.test(entry.name))
    .map((entry) => entry.name)
  if (!executables.length) return undefined
  const wanted = title.toLowerCase()
  return (
    executables.find((name) => name.toLowerCase().includes(wanted)) ??
    executables.find(
      (name) => !/unins|setup|vc_?red|dxsetup|crash/i.test(name)
    ) ??
    executables[0]
  )
}

/** Archives sometimes wrap everything in one subfolder; unwrap it. */
async function collapseSingleFolder(dir: string): Promise<string> {
  let current = dir
  for (;;) {
    const entries = await readdir(current, { withFileTypes: true })
    if (entries.length !== 1 || !entries[0].isDirectory()) return current
    current = join(current, entries[0].name)
  }
}

function sanitizeName(name: string): string {
  const cleaned = [...name]
    .filter((char) => {
      const code = char.charCodeAt(0)
      return code > 31 && code !== 127 && !'<>:"|?*'.includes(char)
    })
    .join('')
    .replace(/^\.+/, '')
    .trim()
  return cleaned || 'astral-archive.zip'
}

// ---------- provider ----------

export function createAstralProvider(): Provider {
  const capabilities: ReadonlySet<Capability> = new Set<Capability>([
    'library',
    'store',
    'search',
    'install',
    'uninstall',
    'launch'
  ])

  const account: Account = {
    provider: 'astral',
    providerName: 'AstralGames',
    connected: true,
    disconnectable: false,
    capabilities: [...capabilities]
  }

  return {
    id: 'astral',
    displayName: 'AstralGames',
    capabilities,

    authenticate() {
      return Promise.resolve(account)
    },
    refreshAccount() {
      return Promise.resolve(account)
    },
    disconnect() {
      // The storefront is public; there is nothing to disconnect.
      return Promise.resolve()
    },
    async sync() {
      await loadRecords(true)
    },

    listLibrary: installedLibrary,
    listCachedLibrary: installedLibrary,
    async listEntries() {
      const saved = await loadRecords()
      return Object.values(saved).map(entryFor)
    },

    async search(query, page = 1, signal) {
      if (page !== 1) return []
      signal?.throwIfAborted()
      const found = await astralSearch(query.trim(), 24, signal)
      signal?.throwIfAborted()
      const saved = await loadRecords()
      signal?.throwIfAborted()
      const results = new Map<string, GameSummary>()
      for (const game of found) {
        if (
          !game ||
          !validGameId.safeParse(game.slug).success ||
          !game.slug.trim() ||
          results.has(game.slug) ||
          typeof game.title !== 'string' ||
          !game.title.trim() ||
          !Array.isArray(game.platforms)
        )
          continue
        const record = saved[game.slug]
        const cached = details.get(game.slug)
        if (!cached?.containerId) details.set(game.slug, game)
        const display = record
          ? installedGame(record)
          : cached?.containerId
            ? cached
            : game
        results.set(game.slug, summaryFor(display, !!record))
      }
      return [...results.values()]
    },

    async getDetail(gameId) {
      const saved = await loadRecords()
      const record = saved[gameId]
      const game = record
        ? installedGame(record)
        : (details.get(gameId) ?? (await resolveGame(gameId)))
      const detail: GameDetail = {
        ...summaryFor(game, !!record),
        description: `${game.title} — distributed through AstralGames.${
          game.steamId ? ` Steam app ${game.steamId}.` : ''
        }`,
        gallery: [],
        developers: [],
        publishers: [],
        genres: [],
        languages: []
      }
      return detail
    },

    async getLibraryEntry(gameId) {
      const saved = await loadRecords()
      const record = saved[gameId]
      if (record) return entryFor(record)
      if (details.has(gameId)) return placeholderEntry(gameId)
      return undefined
    },

    async *install(gameId, opts: InstallOptions) {
      yield* installAstral(gameId, opts)
    },

    // No update capability: the provider never advertises one, this exists only
    // to satisfy the SPI.
    // eslint-disable-next-line @typescript-eslint/require-await
    async *update(gameId) {
      yield {
        type: 'error',
        message: `AstralGames installs are up to date (${gameId}).`,
        retryable: false
      }
    },

    uninstall(gameId) {
      const expected = records?.[gameId]
      return editRecords(async (next) => {
        const record = next[gameId]
        if (!record) throw new Error('This game is not installed.')
        // A refresh must not redirect an already requested removal.
        if (expected && expected.installPath !== record.installPath)
          throw new Error('The installation changed. Refresh your library.')
        await rm(record.installPath, { recursive: true, force: true })
        delete next[gameId]
      })
    },

    async launch(gameId, args = []) {
      const saved = await loadRecords()
      const record = saved[gameId]
      if (!record?.executable) throw new Error('This game is not installed.')
      if (!inDirectory(record.installPath, record.executable))
        throw new Error('Invalid game executable path.')
      const child = spawn(record.executable, args, {
        cwd: dirname(record.executable),
        detached: true,
        stdio: 'ignore'
      })
      child.unref()
      return child.pid ?? 0
    }
  }
}

// ---------- install pipeline ----------

async function* installAstral(
  gameId: string,
  opts: InstallOptions
): AsyncGenerator<InstallEvent> {
  validGameId.parse(gameId)
  if (!pathIsLocal(opts.path)) throw new Error('Select a local install folder.')

  const pendingLogs: string[] = []
  const log = (line: string) => {
    pendingLogs.push(line)
    updateAstralTask(gameId, { logLine: line })
  }
  const reportProgress = (done: number, total: number) => {
    const now = Date.now()
    const previous = lastSample.get(gameId)
    lastSample.set(gameId, { at: now, done })
    const speed =
      previous && now > previous.at
        ? Math.max(0, ((done - previous.done) * 1000) / (now - previous.at))
        : 0
    updateAstralTask(gameId, {
      state: 'downloading',
      bytesDone: done,
      bytesTotal: total,
      speedBps: speed,
      etaSeconds:
        speed > 0 && total > done
          ? Math.round((total - done) / speed)
          : undefined
    })
  }

  const game = await resolveGame(gameId)
  const mirrors = await astralMirrors(game.containerId).catch(() => [])
  const mirror = pickMirror(mirrors)
  if (!mirror) {
    beginAstralTask(gameId, game.sizeBytes ?? 0)
    const message = 'No download mirror is available for this game.'
    updateAstralTask(gameId, {
      state: 'error',
      error: message,
      logLine: message
    })
    yield { type: 'error', message, retryable: true }
    return
  }
  if (!/^https:\/\//i.test(mirror.url))
    throw new Error('Refusing a mirror that is not HTTPS.')

  // Mocha share pages know the real archive name; use it for the temp file.
  const token = mochaToken(mirror.url)
  const share = token
    ? await mochaShare(token).catch(() => undefined)
    : undefined
  const archiveName = sanitizeName(
    share?.originalName ?? `${game.slug}-${game.buildId ?? 'download'}.zip`
  )
  const archivePath = join(opts.path, archiveName)
  const installDir = join(opts.path, game.slug)

  const task = beginAstralTask(gameId, share?.fileSize ?? game.sizeBytes ?? 0)
  log(`${game.title} from ${mirror.name} (${mirror.url.split('/')[2]})`)
  yield { type: 'log', line: `${game.title} from ${mirror.name}` }
  yield { type: 'phase', phase: 'preparing' }
  updateAstralTask(gameId, { state: 'preparing' })

  let cancelled = false
  let paused = false
  const resumeWaiters: (() => void)[] = []
  const waitForResume = () =>
    new Promise<void>((resolve) => resumeWaiters.push(resolve))
  const gate = makeGate()
  const abort = new AbortController()
  let cancelHelper: (() => void) | undefined

  registerAstralControl(gameId, {
    pause() {
      if (cancelled) return
      paused = true
      updateAstralTask(gameId, { state: 'paused' })
      gate.paused = true
      // The browser owns the transfer; stopping it is the only pause WebView2
      // offers. Resume opens a fresh window on the same share.
      cancelHelper?.()
    },
    resume() {
      if (cancelled) return
      paused = false
      updateAstralTask(gameId, { state: 'downloading' })
      gate.resume()
      for (const wake of resumeWaiters.splice(0)) wake()
    },
    cancel() {
      cancelled = true
      paused = false
      for (const wake of resumeWaiters.splice(0)) wake()
      abort.abort()
      cancelHelper?.()
    }
  })

  const flushLogs = function* () {
    while (pendingLogs.length)
      yield { type: 'log' as const, line: pendingLogs.shift() as string }
  }

  try {
    lastSample.set(gameId, { at: Date.now(), done: 0 })
    await rm(archivePath, { force: true }).catch(() => undefined)

    if (token) {
      const exe = helperPath()
      if (!exe) {
        throw new Error(
          'The WebView2 helper is missing. Build tools/ember-webview (cargo build --release), run the helper download step, or set EMBER_WEBVIEW_EXE.'
        )
      }
      yield { type: 'phase', phase: 'downloading' }
      for (;;) {
        await rm(archivePath, { force: true }).catch(() => undefined)
        log('Opening the share page in a real browser (WebView2).')
        yield* flushLogs()
        const run = runHelper(
          exe,
          `https://mocha.my/share/${token}`,
          archivePath,
          task.bytesTotal || 0,
          { onLog: log, onProgress: reportProgress }
        )
        cancelHelper = () => run.cancel()
        try {
          await run.promise
          break
        } catch (error) {
          if (cancelled) {
            updateAstralTask(gameId, {
              state: 'cancelled',
              finishedAt: Date.now()
            })
            yield* flushLogs()
            yield { type: 'phase', phase: 'cancelled' }
            return
          }
          if (paused) {
            updateAstralTask(gameId, { state: 'paused', speedBps: 0 })
            await waitForResume()
            if (cancelled) break
            log('Resuming the browser download.')
            continue
          }
          throw error
        }
      }
      if (cancelled) {
        updateAstralTask(gameId, { state: 'cancelled', finishedAt: Date.now() })
        yield* flushLogs()
        yield { type: 'phase', phase: 'cancelled' }
        return
      }
    } else {
      let total = task.bytesTotal
      log(`Streaming from ${mirror.name}.`)
      yield* flushLogs()
      yield { type: 'phase', phase: 'downloading' }
      try {
        await downloadDirect(
          mirror.url,
          archivePath,
          abort.signal,
          {
            onLog: log,
            onProgress(done, reportedTotal) {
              if (reportedTotal) total = reportedTotal
              reportProgress(done, total)
            }
          },
          gate
        )
      } catch (error) {
        if (cancelled || (error as Error).name === 'AbortError') {
          updateAstralTask(gameId, {
            state: 'cancelled',
            finishedAt: Date.now()
          })
          yield* flushLogs()
          yield { type: 'phase', phase: 'cancelled' }
          return
        }
        throw error
      }
    }

    const downloaded = (await stat(archivePath)).size
    if (downloaded === 0) throw new Error('The mirror returned an empty file.')
    log(`Downloaded ${Math.round(downloaded / 1048576)} MB.`)
    updateAstralTask(gameId, {
      state: 'extracting',
      bytesDone: downloaded,
      bytesTotal: downloaded,
      speedBps: 0,
      etaSeconds: undefined
    })
    yield { type: 'phase', phase: 'extracting' }
    yield* flushLogs()

    // Unpack into the final folder; a failed earlier attempt leaves nothing.
    await rm(installDir, { recursive: true, force: true })
    await extractZip(archivePath, installDir, log)
    yield* flushLogs()

    const root = await collapseSingleFolder(installDir)
    const executableName = await findExecutable(root, game.title)
    const record: AstralRecord = {
      gameId,
      title: game.title,
      installPath: root,
      executable: executableName ? join(root, executableName) : undefined,
      sizeBytes: downloaded,
      installedAt: Date.now(),
      steamId: game.steamId,
      coverUrl: game.coverUrl,
      capsuleUrl: game.capsuleUrl,
      platforms: game.platforms
    }
    await editRecords((next) => {
      next[gameId] = record
    })
    await rm(archivePath, { force: true }).catch(() => undefined)

    updateAstralTask(gameId, {
      state: 'complete',
      bytesDone: downloaded,
      bytesTotal: downloaded,
      speedBps: 0,
      finishedAt: Date.now()
    })
    yield { type: 'phase', phase: 'complete' }
    yield {
      type: 'done',
      installPath: root,
      executable: record.executable
    }
  } catch (error) {
    if (cancelled) {
      updateAstralTask(gameId, { state: 'cancelled', finishedAt: Date.now() })
      yield* flushLogs()
      yield { type: 'phase', phase: 'cancelled' }
      return
    }
    const message = (error as Error)?.message || 'Astral install failed.'
    updateAstralTask(gameId, {
      state: 'error',
      error: message,
      finishedAt: Date.now(),
      logLine: message
    })
    yield* flushLogs()
    yield { type: 'error', message, retryable: true }
  } finally {
    unregisterAstralControl(gameId)
    gate.resume()
  }
}
