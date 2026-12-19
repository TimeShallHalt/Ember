import { app } from 'electron'
import { AppImageUpdater } from 'electron-updater'
import type { InstallOptions } from 'electron-updater/out/BaseUpdater'
import { createHash, randomUUID } from 'node:crypto'
import {
  type BigIntStats,
  closeSync,
  constants,
  fchmodSync,
  fstatSync,
  fsyncSync,
  lstatSync,
  openSync,
  readSync,
  renameSync,
  unlinkSync,
  writeFileSync
} from 'node:fs'
import { dirname, isAbsolute, join, normalize } from 'node:path'

const github = {
  provider: 'github',
  owner: 'TimeShallHalt',
  repo: 'Ember'
} as const

function image(path?: string) {
  if (
    !path ||
    !isAbsolute(path) ||
    normalize(path) !== path ||
    !path.endsWith('.AppImage')
  )
    throw new Error('Invalid AppImage path.')
  const stat = lstatSync(path, { bigint: true })
  if (
    !stat.isFile() ||
    Number(stat.nlink) !== 1 ||
    Number(stat.size) < 20 ||
    Number(stat.size) >= 2 ** 31
  )
    throw new Error('Expected a regular AppImage file.')
  return { path, stat }
}

function sameFile(a: BigIntStats, b: BigIntStats) {
  return a.dev === b.dev && a.ino === b.ino
}

function check(a: BigIntStats, b: BigIntStats) {
  if (
    !sameFile(a, b) ||
    a.size !== b.size ||
    a.ctimeNs !== b.ctimeNs ||
    a.mtimeNs !== b.mtimeNs
  )
    throw new Error('AppImage changed during the update.')
}

function readChunks(
  fd: number,
  size: number,
  consume: (bytes: Buffer) => void
) {
  const buffer = Buffer.allocUnsafe(Math.min(size, 1024 * 1024))
  let offset = 0
  while (offset < size) {
    const length = readSync(
      fd,
      buffer,
      0,
      Math.min(buffer.length, size - offset),
      offset
    )
    if (!length) throw new Error('Incomplete AppImage.')
    consume(buffer.subarray(0, length))
    offset += length
  }
}

// Keep the download cache intact even when it is on another filesystem.
// Verify the actual staged bytes before enabling execution or replacing a file.
function stage(fd: number, source: ReturnType<typeof image>, expected: string) {
  const input = openSync(
    source.path,
    constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK
  )
  const size = Number(source.stat.size)
  try {
    check(source.stat, fstatSync(input, { bigint: true }))
    readChunks(input, size, (bytes) => writeFileSync(fd, bytes))
    check(source.stat, fstatSync(input, { bigint: true }))
  } finally {
    closeSync(input)
  }

  const copied = fstatSync(fd, { bigint: true })
  if (copied.size !== source.stat.size || Number(copied.nlink) !== 1)
    throw new Error('The staged AppImage changed during the update.')
  const header = Buffer.alloc(20)
  if (
    readSync(fd, header, 0, header.length, 0) !== header.length ||
    header.toString('hex', 0, 6) !== '7f454c460201' ||
    header.toString('hex', 8, 11) !== '414902' ||
    header.readUInt16LE(18) !== 62
  )
    throw new Error('The update is not an x64 AppImage.')
  const hash = createHash('sha512')
  readChunks(fd, size, (bytes) => hash.update(bytes))
  if (hash.digest('base64') !== expected)
    throw new Error('AppImage checksum mismatch.')
  check(copied, fstatSync(fd, { bigint: true }))
}

class EmberAppImageUpdater extends AppImageUpdater {
  private readonly installed = image(process.env.APPIMAGE)

  // electron-updater's quit handler is synchronous. Use one atomic rename in
  // the original directory. Never derive a destination from the release name.
  protected override doInstall(options: InstallOptions): boolean {
    const target = this.installed
    const source = image(this.installerPath ?? undefined)
    const expected = this.downloadedUpdateHelper?.downloadedFileInfo?.sha512
    if (
      !expected ||
      process.env.APPIMAGE !== target.path ||
      sameFile(source.stat, target.stat)
    )
      throw new Error('Invalid AppImage update.')
    check(target.stat, image(target.path).stat)

    const temp = join(dirname(target.path), '.ember-' + randomUUID() + '.tmp')
    const fd = openSync(temp, 'wx+', 0o600)
    let staged: BigIntStats | undefined
    let committed = false
    try {
      try {
        staged = fstatSync(fd, { bigint: true })
        stage(fd, source, expected)
        fchmodSync(fd, 0o700 | (Number(target.stat.mode) & 0o055))
        staged = fstatSync(fd, { bigint: true })
        fsyncSync(fd)
      } finally {
        closeSync(fd)
      }
      check(staged, lstatSync(temp, { bigint: true }))
      check(target.stat, image(target.path).stat)
      renameSync(temp, target.path)
      committed = true
    } finally {
      if (!committed && staged) {
        try {
          if (sameFile(staged, lstatSync(temp, { bigint: true })))
            unlinkSync(temp)
        } catch {
          this._logger.warn('Could not clean up the temporary AppImage.')
        }
      }
    }

    if (options.isForceRunAfter) {
      const env: NodeJS.ProcessEnv = {
        ...process.env,
        APPIMAGE_SILENT_INSTALL: 'true'
      }
      delete env.APPIMAGE_EXIT_AFTER_INSTALL
      // BaseUpdater schedules quit after doInstall returns. Let the new copy
      // claim the lock even if it starts before the old process exits.
      app.releaseSingleInstanceLock()
      void this.spawnLog(target.path, [], env).catch(() =>
        this.dispatchError(
          new Error('Ember updated. Relaunch the AppImage manually.')
        )
      )
    }
    return true
  }
}

export function makeAppImageUpdater(
  provider: typeof github = github
): AppImageUpdater {
  return new EmberAppImageUpdater(provider)
}
