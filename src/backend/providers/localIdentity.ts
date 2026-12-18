import { setImmediate as yieldToHost } from 'node:timers/promises'
import { localSearchTitle, sameLocalTitle } from './localMatch'

export type LocalIdentity =
  | { source: 'index'; appId: string; title?: never }
  | { source: 'discord'; title: string; appId?: never }

export interface LocalIdentityLookup {
  (executable: string): LocalIdentity | undefined
  withDiscord(input?: unknown): LocalIdentityLookup
  withDiscordAsync(input?: unknown): Promise<{
    lookup: LocalIdentityLookup
    records: Application[]
  }>
}

type Application = {
  name: string
  executables: { name: string; os?: string }[]
}
type Index = Map<string, string | null>
type Hints = {
  titles: Index
  requireFolder: Set<string>
  records: Application[]
}

const extension =
  /\.(?:exe|x86_64|x86|sh|bin|appimage|x64|x32|run|amd64|64|32|out|elf|i386|i686)$/i
const invalid =
  /[\p{C}"|;%$<>*:?`]|&&|(?:^|\s)-\S|\.exe\s|(?:^\s|[\s.]$)|^'|'$/iu
const device = /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i
const interpreter =
  /^(?:cmd|powershell|pwsh|wscript|cscript|rundll32|msiexec|sh|bash|zsh|env|wine(?:64)?|python\d*|node|javaw?)(?:\.exe)?(?:\s|$)/i
const shared =
  /^(?:bin(?:aries)?|win(?:dows)?|linux|x86|x64|amd|game|app|launch(?:er)?|client|server|play|run|start|main|release|build|shipping|public|data|engine|resources|content|unity|player|protected|bootstrap|dx11|dx12|32|64|[-_ ])+$/i

function list(input: unknown): readonly unknown[] {
  return Array.isArray(input) ? input : []
}

function field(input: unknown, key: string): unknown {
  if (input && typeof input === 'object' && Object.hasOwn(input, key))
    return (input as Record<string, unknown>)[key]
  return undefined
}

// Match literal path components. Never expand variables, resolve commands,
// probe processes or touch the executable. A native path can include .local.
function parts(value: string, absolute = false) {
  if (!value || value.length > 4096) return
  let path = value.replaceAll('\\', '/').normalize('NFC')
  if (absolute) {
    if (!/^(?:[A-Za-z]:)?\//.test(path)) return
    path = path.replace(/^(?:[A-Za-z]:)?\//, '')
  }
  const segments = path.split('/')
  for (const segment of segments) {
    if (
      !segment ||
      segment.length > 255 ||
      invalid.test(segment) ||
      device.test(segment) ||
      (!absolute && segment.startsWith('.'))
    )
      return
  }
  const file = segments[segments.length - 1]
  if (
    file.startsWith('.') ||
    interpreter.test(file) ||
    (file.includes('.') && !extension.test(file))
  )
    return
  return segments
}

// null is a permanent collision. A later duplicate must not restore a match.
function combine(current: string | null | undefined, next: string | null) {
  if (current === undefined) return next
  if (!current || !next || current.toLowerCase() !== next.toLowerCase())
    return null
  return current
}

function add(index: Index, row: unknown) {
  const fields = list(row)
  if (fields.length !== 3) return
  const [id, directory, relative] = fields
  if (
    typeof id !== 'string' ||
    !/^[1-9]\d{0,9}$/.test(id) ||
    Number(id) > 0xffffffff ||
    typeof directory !== 'string' ||
    directory.length > 128 ||
    /[\\/]/.test(directory) ||
    typeof relative !== 'string' ||
    relative.length > 256
  )
    return
  const pair = parts(directory + '/' + relative)
    ?.join('/')
    .toLowerCase()
  if (pair) index.set(pair, combine(index.get(pair), id))
}

function label(part: string) {
  return part.replace(extension, '')
}

// Batch both loops. One imported application can have many executables.
function* readApplications(input: unknown): Generator<void, Hints> {
  const records: Application[] = []
  const titles: Index = new Map()
  const requireFolder = new Set<string>()
  let count = 0
  for (const raw of list(input)) {
    if (++count % 500 === 0) yield
    const title = field(raw, 'name')
    const name = typeof title === 'string' && localSearchTitle(title)
    if (!name || localSearchTitle(name) !== name) continue
    const executables: Application['executables'] = []
    for (const candidate of list(field(raw, 'executables'))) {
      if (++count % 500 === 0) yield
      const path = field(candidate, 'name')
      if (typeof path !== 'string' || path.length > 256) continue
      const segments = parts(path)
      if (
        !segments ||
        /^(?:home|users|volumes|documents|desktop|downloads)$/i.test(
          segments[0]
        ) ||
        segments.some(
          (part) => !shared.test(label(part)) && !localSearchTitle(label(part))
        )
      )
        continue
      const os = field(candidate, 'os')
      const windows = /\.exe$/i.test(path)
      if (
        os !== undefined &&
        (typeof os !== 'string' ||
          !(windows ? /^(?:win32|windows|win)$/i : /^linux$/i).test(os))
      )
        continue
      const pattern = segments.join('/')
      const key = pattern.toLowerCase()
      titles.set(key, combine(titles.get(key), name))
      if (segments.every((part) => shared.test(label(part))))
        requireFolder.add(key)
      executables.push({ name: pattern, ...(os ? { os } : {}) })
    }
    if (executables.length) records.push({ name, executables })
  }
  return { titles, requireFolder, records }
}

function hints(input: unknown): Hints {
  const batches = readApplications(input)
  let step = batches.next()
  while (!step.done) step = batches.next()
  return step.value
}

/** Sanitize an optional, user-supplied application list. Keep only names and
 * relative executable patterns. No identifiers, local roots or extra fields. */
export function discordRecords(input: unknown): Application[] {
  return hints(input).records
}

async function prepare(index: Index, input: unknown) {
  const batches = readApplications(input)
  let step = batches.next()
  while (!step.done) {
    await yieldToHost()
    step = batches.next()
  }
  return { lookup: resolver(index, step.value), records: step.value.records }
}

function resolver(
  index: Index,
  { titles, requireFolder }: Hints
): LocalIdentityLookup {
  function lookup(executable: string): LocalIdentity | undefined {
    if (typeof executable !== 'string') return
    const path = parts(executable, true)
    if (!path) return
    let appId: string | null | undefined
    let title: string | null | undefined
    let suffix = ''
    for (let i = path.length - 1; i >= 0; --i) {
      suffix = path[i].toLowerCase() + (suffix ? '/' + suffix : '')
      if (suffix.length > 385) break
      const id = index.get(suffix)
      if (id !== undefined) appId = combine(appId, id)
      const hint = titles.get(suffix)
      if (hint === undefined) continue
      if (hint && requireFolder.has(suffix)) {
        let parent = i - 1
        while (parent >= 0 && shared.test(path[parent])) --parent
        if (parent < 0 || !sameLocalTitle(hint, path[parent])) continue
      }
      title = combine(title, hint)
    }
    if (appId === null) return
    if (appId) return { source: 'index', appId }
    if (title) return { source: 'discord', title }
    return undefined
  }
  return Object.assign(lookup, {
    withDiscord: (input?: unknown) => resolver(index, hints(input)),
    withDiscordAsync: (input?: unknown) => prepare(index, input)
  })
}

/** Built-in rows always require the install folder AND complete relative path. */
export function createIdentityIndex(
  rows: unknown,
  discord?: unknown
): LocalIdentityLookup {
  const index: Index = new Map()
  for (const row of list(rows)) add(index, row)
  return resolver(index, hints(discord))
}

/** Build large bundled tables without occupying the main thread for a full scan. */
export async function createIdentityIndexAsync(
  rows: unknown,
  discord?: unknown
): Promise<LocalIdentityLookup> {
  const index: Index = new Map()
  let count = 0
  for (const row of list(rows)) {
    add(index, row)
    if (++count % 2000 === 0) await yieldToHost()
  }
  return (await prepare(index, discord)).lookup
}
