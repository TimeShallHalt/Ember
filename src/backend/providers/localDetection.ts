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
const badIndex = 'The updated game detection index is invalid.'
type CustomList = Awaited<ReturnType<LocalIdentityLookup['withDiscordAsync']>>
type ReadCached = () => Promise<readonly unknown[] | undefined>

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

// The updater validates the source. Before swapping the live table, also
// ensure the snapshot has the expected shape and can resolve an actual row.
async function updatedIndex(input: readonly unknown[]) {
  if (
    !Array.isArray(input) ||
    !input.length ||
    !input.every(
      (row): row is [string, string, string] =>
        Array.isArray(row) &&
        row.length === 3 &&
        typeof row[0] === 'string' &&
        /^[1-9]\d{0,9}$/.test(row[0]) &&
        Number(row[0]) <= 0xffffffff &&
        typeof row[1] === 'string' &&
        row[1].length > 0 &&
        row[1].length <= 128 &&
        typeof row[2] === 'string' &&
        row[2].length > 0 &&
        row[2].length <= 256
    )
  )
    throw new Error(badIndex)
  const lookup = await createIdentityIndexAsync(input)
  for (const [id, folder, relative] of input) {
    if (lookup('/' + folder + '/' + relative)?.appId === id) return lookup
  }
  throw new Error(badIndex)
}

/** Detection uses an offline index and an optional sanitized user list.
 * The updater owns fetching and caching. The reader only accesses disk. */
export class LocalDetection {
  private readonly directory: string
  private readonly saved: string
  private readonly bundled: string
  private loading?: Promise<void>
  private edits = Promise.resolve()
  private base?: LocalIdentityLookup
  private custom?: CustomList

  constructor(
    root: string,
    publicDir: string,
    private readonly readCached?: ReadCached
  ) {
    this.directory = join(root, 'providers', 'local')
    this.saved = join(this.directory, 'discord-games.json')
    this.bundled = join(publicDir, 'game-index.json')
  }

  ready(): Promise<void> {
    return (this.loading ??= this.load().catch((error: unknown) => {
      this.loading = undefined
      throw error
    }))
  }

  private async load() {
    let base: LocalIdentityLookup | undefined
    try {
      const cached = await this.readCached?.()
      if (cached?.length) base = await updatedIndex(cached)
    } catch {
      // An unreadable or incompatible update must not displace the bundled copy.
    }
    if (!base) {
      const builtIn = await bundledRows(this.bundled).catch(() => [])
      base = await createIdentityIndexAsync(builtIn)
    }
    const saved = await this.profileFolder(false).catch(() => false)
    this.custom = saved
      ? await this.customRows(this.saved, base).catch(() => undefined)
      : undefined
    this.base = base
  }

  private async customRows(file: string, base: LocalIdentityLookup) {
    const input = rows(await selectedBytes(file))
    await yieldToMain()
    const result = await base.withDiscordAsync(input)
    if (!result.records.length)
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
    return (this.custom?.lookup ?? this.base)?.(executable)
  }

  get count() {
    return this.custom?.records.length ?? 0
  }

  // A Remove pressed during import must run after the earlier write. A failed
  // edit leaves both the working index and subsequent operations intact.
  private edit(fn: (base: LocalIdentityLookup) => Promise<void>) {
    const next = this.edits.then(async () => {
      await this.ready()
      if (!this.base) throw new Error(badIndex)
      await fn(this.base)
    })
    this.edits = next.catch(() => undefined)
    return next
  }

  /** A refresh is a complete snapshot. Merging old rows could reintroduce
   * corrected matches or create false collisions. Keep the old lookup live
   * until the new base and any custom hints are ready and the updater has
   * saved the index. A cancelled save leaves both lookups untouched. */
  applyIndex(
    input: readonly unknown[],
    beforeSwap?: () => Promise<void>
  ): Promise<void> {
    return this.edit(async () => {
      const base = await updatedIndex(input)
      const custom =
        this.custom && (await base.withDiscordAsync(this.custom.records))
      if (beforeSwap) await beforeSwap()
      this.base = base
      this.custom = custom
    })
  }

  importFile(path: string): Promise<void> {
    return this.edit(async (base) => {
      const custom = await this.customRows(path, base)
      const data = JSON.stringify(custom.records)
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
      this.custom = custom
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
    })
  }
}
