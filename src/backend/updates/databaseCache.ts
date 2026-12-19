import { createHash, randomUUID } from 'node:crypto'
import { constants } from 'node:fs'
import { lstat, mkdir, open, rename, unlink } from 'node:fs/promises'
import { join } from 'node:path'
import { setImmediate as yieldToMain } from 'node:timers/promises'
import { z } from 'zod'

const limit = 8 * 1024 * 1024
const headerLimit = 512
const invalid = 'Invalid game database update.'
const storage = 'Could not save the game database in your Ember profile.'
const blobId = z.string().regex(/^[0-9a-f]{40}$/)
const timestamp = z
  .number()
  .int()
  .positive()
  .refine((time) => time <= Date.now())
const stamp = z.object({ blob: blobId, checkedAt: timestamp }).strict()
const snapshot = stamp
  .extend({ updatedAt: timestamp, rows: z.unknown() })
  .refine(({ updatedAt, checkedAt }) => updatedAt <= checkedAt)
const envelope = z
  .object({
    sha256: z.string().regex(/^[0-9a-f]{64}$/),
    data: z.unknown()
  })
  .strict()
type Database = z.infer<typeof stamp> & {
  updatedAt: number
  rows: readonly unknown[]
}

function digest(data: string) {
  return createHash('sha256').update(data).digest('hex')
}

// Checksums cover both the index and its update metadata. The blob ID belongs
// to the upstream source file, not the generated rows stored here.
function encode(value: unknown) {
  const data = JSON.stringify(value)
  return '{"sha256":"' + digest(data) + '","data":' + data + '}'
}

function component(value: string) {
  const part = value.normalize('NFKC')
  return (
    part.length > 0 &&
    part === part.trim() &&
    !/^[.~-]|\.$|[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}/\\:"<>|?*;%$\x60]|&&/u.test(
      part
    ) &&
    !/^(?:con|prn|aux|nul|com\d|lpt\d)(?:\.|$)/i.test(part)
  )
}

function executable(path: string) {
  if (
    path.length > 256 ||
    /\.app\/|\.(?:exe|sh|bin|bat|cmd)\s|\s--?\w/i.test(path)
  )
    return false
  const parts = path.split('/')
  if (!parts.every(component)) return false
  const name = parts[parts.length - 1]
  if (
    /^(?:cmd|powershell|pwsh|cscript|wscript|rundll32|msiexec|explorer|mshta|bash|sh)(?:\.exe)?$/i.test(
      name
    ) ||
    /^(?:setup|install|unins\d*|uninstall|dxsetup|vc_?redist.*|unitycrashhandler\d*)\.exe$/i.test(
      name
    )
  )
    return false
  return (
    !name.includes('.') ||
    /\.(?:exe|x86_64|x86|sh|bin|appimage|x64|x32|run|amd64|64|32|out|elf|i386|i686)$/i.test(
      name
    )
  )
}

/** Check the data before replacement and again at startup. Multiple launch
 * paths per app and a shared executable across different apps are legitimate. */
async function validate(
  input: unknown,
  signal?: AbortSignal
): Promise<readonly unknown[]> {
  if (!Array.isArray(input) || input.length < 40000 || input.length > 120000)
    throw new Error(invalid)
  const records: readonly unknown[] = input
  const directories = new Map<string, string>()
  const paths = new Set<string>()
  for (let i = 0; i < records.length; i++) {
    if (i && i % 2000 === 0) {
      await yieldToMain()
      signal?.throwIfAborted()
    }
    const row = records[i]
    if (!Array.isArray(row) || row.length !== 3) throw new Error(invalid)
    const [id, folder, path] = row as unknown[]
    if (
      typeof id !== 'string' ||
      !/^[1-9]\d{0,9}$/.test(id) ||
      Number(id) > 0xffffffff ||
      typeof folder !== 'string' ||
      folder.length > 128 ||
      !component(folder) ||
      typeof path !== 'string' ||
      !executable(path)
    )
      throw new Error(invalid)
    const key = id + ':' + path.normalize('NFC').toLowerCase()
    if (
      paths.has(key) ||
      (directories.has(id) && directories.get(id) !== folder)
    )
      throw new Error(invalid)
    directories.set(id, folder)
    paths.add(key)
  }
  if (directories.size < 35000) throw new Error(invalid)
  return records
}

async function inspect(path: string) {
  return lstat(path).catch((error: NodeJS.ErrnoException) => {
    if (error.code === 'ENOENT') return undefined
    throw new Error(storage)
  })
}

async function decode(file: string, maximum: number): Promise<unknown> {
  const stat = await inspect(file)
  if (!stat?.isFile() || stat.size > maximum || stat.size === 0) return
  const flags =
    process.platform === 'win32'
      ? 'r'
      : constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK
  const handle = await open(file, flags)
  try {
    const current = await handle.stat()
    if (
      !current.isFile() ||
      current.ino !== stat.ino ||
      current.dev !== stat.dev ||
      current.size !== stat.size
    )
      return
    const data = Buffer.alloc(stat.size + 1)
    let offset = 0
    while (offset < data.length) {
      const { bytesRead } = await handle.read(
        data,
        offset,
        data.length - offset
      )
      if (!bytesRead) break
      offset += bytesRead
    }
    if (offset !== stat.size) return
    const text = new TextDecoder('utf-8', { fatal: true }).decode(
      data.subarray(0, offset)
    )
    const result = envelope.parse(JSON.parse(text))
    return digest(JSON.stringify(result.data)) === result.sha256
      ? result.data
      : undefined
  } finally {
    await handle.close()
  }
}

// Serialize checks and replacements for the same profile across windows.
const pending = new Map<string, Promise<unknown>>()
export class DatabaseCache {
  private readonly directory: string
  private readonly index: string
  private readonly marker: string

  constructor(private readonly appFolder: string) {
    this.directory = join(appFolder, 'updates')
    this.index = join(this.directory, 'game-index.json')
    this.marker = join(this.directory, 'game-index-check.json')
  }

  private async serial<T>(operation: () => Promise<T>) {
    const prior = pending.get(this.directory) ?? Promise.resolve()
    const task = prior.then(operation, operation)
    pending.set(this.directory, task)
    try {
      return await task
    } finally {
      if (pending.get(this.directory) === task) pending.delete(this.directory)
    }
  }

  private async folder(create: boolean) {
    for (const folder of [this.appFolder, this.directory]) {
      if (create) await mkdir(folder, { recursive: true, mode: 0o700 })
      if (!(await inspect(folder))?.isDirectory()) throw new Error(storage)
    }
  }

  private async replace(file: string, data: string, signal?: AbortSignal) {
    try {
      signal?.throwIfAborted()
      await this.folder(true)
      const prior = await inspect(file)
      if (prior && !prior.isFile()) throw new Error(storage)
      signal?.throwIfAborted()
      const temp = join(this.directory, randomUUID() + '.tmp')
      const handle = await open(temp, 'wx', 0o600)
      try {
        try {
          signal?.throwIfAborted()
          await handle.writeFile(data)
          await handle.sync()
        } finally {
          await handle.close()
        }
        // Once rename starts, a successful commit must also reach the live
        // detector, even if the caller cancels while the filesystem responds.
        signal?.throwIfAborted()
        await rename(temp, file)
      } catch {
        await unlink(temp).catch(() => undefined)
        throw new Error(storage)
      }
    } catch {
      signal?.throwIfAborted()
      throw new Error(storage)
    }
  }

  private async stored(): Promise<Database | undefined> {
    try {
      const data = snapshot.parse(await decode(this.index, limit + headerLimit))
      if (Buffer.byteLength(JSON.stringify(data.rows)) > limit) return
      return { ...data, rows: await validate(data.rows) }
    } catch {
      return undefined
    }
  }

  private async checked() {
    try {
      return stamp.parse(await decode(this.marker, headerLimit))
    } catch {
      return undefined
    }
  }

  read(): Promise<Database | undefined> {
    return this.serial(async () => {
      await this.folder(false)
      const saved = await this.stored()
      if (!saved) return
      const check = await this.checked()
      if (check?.blob === saved.blob)
        saved.checkedAt = Math.max(saved.checkedAt, check.checkedAt)
      return saved
    }).catch(() => undefined)
  }

  save(
    json: string,
    blob: string,
    checkedAt: number,
    updatedAt: number,
    signal?: AbortSignal
  ): Promise<void> {
    return this.serial(async () => {
      signal?.throwIfAborted()
      let data: string
      try {
        if (typeof json !== 'string' || Buffer.byteLength(json) > limit)
          throw new Error(invalid)
        const rows: unknown = JSON.parse(json)
        const value = snapshot.parse({ blob, checkedAt, updatedAt, rows })
        await validate(value.rows, signal)
        data = encode(value)
      } catch {
        signal?.throwIfAborted()
        throw new Error(invalid)
      }
      await this.replace(this.index, data, signal)
    })
  }

  /** Checking an unchanged source shouldn't rewrite the whole index. This
   * also works when the active database is still the bundled one. */
  touch(blob: string, checkedAt: number): Promise<void> {
    return this.serial(async () => {
      const parsed = stamp.safeParse({ blob, checkedAt })
      if (!parsed.success) throw new Error(invalid)
      await this.replace(this.marker, encode(parsed.data))
    })
  }

  lastCheck(blob: string): Promise<number | undefined> {
    return this.serial(async () => {
      if (!blobId.safeParse(blob).success) return
      await this.folder(false)
      const check = await this.checked()
      const saved = await this.stored()
      const value = Math.max(
        check?.blob === blob ? check.checkedAt : 0,
        saved?.blob === blob ? saved.checkedAt : 0
      )
      return value || undefined
    }).catch(() => undefined)
  }
}
