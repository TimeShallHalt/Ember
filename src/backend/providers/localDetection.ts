import { randomUUID } from 'node:crypto'
import {
  lstat,
  mkdir,
  open,
  readFile,
  rename,
  rm,
  writeFile
} from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { setImmediate as yieldToMain } from 'node:timers/promises'
import {
  createIdentityIndexAsync,
  type LocalIdentity,
  type LocalIdentityLookup
} from './localIdentity'
import { pathIsLocal } from './nativeValidation'

const limit = 20 * 1024 * 1024
const tooLarge = 'The game list exceeds 20 MiB.'
const invalid = 'Choose a JSON array of games with names and executable lists.'
const unreadable = 'Choose a readable local game list file.'
const storage = 'Could not update the saved game list in your Ember profile.'

// The optional input is a native file selection. Read only regular files,
// bounding the read even if the file changes after selection.
async function selectedBytes(file: string) {
  if (!pathIsLocal(file)) throw new Error(unreadable)
  const stat = await lstat(file).catch(() => undefined)
  if (!stat?.isFile()) throw new Error(unreadable)
  if (stat.size > limit) throw new Error(tooLarge)
  const handle = await open(file, 'r').catch(() => undefined)
  if (!handle) throw new Error(unreadable)
  try {
    const bytes = Buffer.alloc(stat.size + 1)
    let offset = 0
    while (offset < bytes.length) {
      const { bytesRead } = await handle.read(
        bytes,
        offset,
        bytes.length - offset
      )
      if (!bytesRead) break
      offset += bytesRead
    }
    if (offset !== stat.size) throw new Error(unreadable)
    return bytes.subarray(0, offset)
  } catch {
    throw new Error(unreadable)
  } finally {
    await handle.close()
  }
}

function rows(bytes: Buffer): unknown[] {
  try {
    const value: unknown = JSON.parse(
      new TextDecoder('utf-8', { fatal: true }).decode(bytes)
    )
    if (Array.isArray(value)) return value
  } catch {
    // Native JSON errors can contain private fragments of the selected file.
  }
  throw new Error(invalid)
}

async function bundledRows(file: string) {
  // readFile supports resources inside the packaged Electron archive.
  const stat = await lstat(file)
  if (!stat.isFile() || stat.size > limit) return []
  const data = await readFile(file)
  return data.length <= limit ? rows(data) : []
}

/** Only the bundled identifiers and a sanitized local list participate in
 * detection. No account, network request or game file read is involved. */
export class LocalDetection {
  private readonly directory: string
  private readonly saved: string
  private readonly bundled: string
  private loading?: Promise<void>
  private edits?: Promise<void>
  private base?: LocalIdentityLookup
  private custom?: LocalIdentityLookup
  private size = 0

  constructor(root: string, publicDir: string) {
    this.directory = join(root, 'providers', 'local')
    this.saved = join(this.directory, 'discord-games.json')
    this.bundled = join(publicDir, 'game-index.json')
  }

  ready(): Promise<void> {
    return (this.loading ??= this.load())
  }

  private async load() {
    const builtIn = await bundledRows(this.bundled).catch(() => [])
    this.base = await createIdentityIndexAsync(builtIn)
    if (!(await this.profileFolder(false).catch(() => false))) return
    const saved = await this.customRows(this.saved).catch(() => undefined)
    if (!saved) return
    this.custom = saved.lookup
    this.size = saved.records.length
  }

  private async customRows(file: string) {
    const input = rows(await selectedBytes(file))
    await yieldToMain()
    const result = await this.base?.withDiscordAsync(input)
    if (!result?.records.length)
      throw new Error('No supported game executables were found in this list.')
    return result
  }

  // Don't follow a junction or symlink out of the application profile when
  // reading, replacing, or removing a saved list.
  private async profileFolder(create: boolean) {
    for (const folder of [dirname(this.directory), this.directory]) {
      if (create) await mkdir(folder, { recursive: true, mode: 0o700 })
      const stat = await lstat(folder).catch((error: NodeJS.ErrnoException) => {
        if (error.code === 'ENOENT') return undefined
        throw new Error(storage)
      })
      if (!stat) return false
      if (!stat.isDirectory()) throw new Error(storage)
    }
    return true
  }

  identify(executable: string): LocalIdentity | undefined {
    return (this.custom ?? this.base)?.(executable)
  }

  get count() {
    return this.size
  }

  // A Remove pressed during import must run after the earlier write. A failed
  // edit leaves both the working index and subsequent operations intact.
  private edit(fn: () => Promise<void>) {
    const next = (this.edits ?? this.ready()).then(fn)
    this.edits = next.catch(() => undefined)
    return next
  }

  importFile(path: string): Promise<void> {
    return this.edit(async () => {
      const { records, lookup } = await this.customRows(path)
      const data = JSON.stringify(records)
      if (Buffer.byteLength(data) > limit) throw new Error(tooLarge)
      const ready = await this.profileFolder(true).catch(() => false)
      if (!ready) throw new Error(storage)
      const temp = join(this.directory, randomUUID() + '.tmp')
      try {
        await writeFile(temp, data, { flag: 'wx', mode: 0o600 })
        await rename(temp, this.saved)
      } catch {
        await rm(temp, { force: true }).catch(() => undefined)
        throw new Error(storage)
      }
      this.custom = lookup
      this.size = records.length
    })
  }

  remove(): Promise<void> {
    return this.edit(async () => {
      if (await this.profileFolder(false)) {
        await rm(this.saved, { force: true }).catch(() => {
          throw new Error(storage)
        })
      }
      this.custom = undefined
      this.size = 0
    })
  }
}
