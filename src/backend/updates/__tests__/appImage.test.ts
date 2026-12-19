import crypto from 'node:crypto'
import fs from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import { makeAppImageUpdater } from '../appImage'

// No Electron runtime or child process. The test files have only a format
// marker and inert padding. The updater's own file operations are real.
const mockReleaseLock = jest.fn<void, []>()
jest.mock('electron', () => ({
  app: { releaseSingleInstanceLock: () => mockReleaseLock() }
}))
jest.mock('electron-updater', () => ({
  AppImageUpdater: class {
    constructor(readonly options: unknown) {}
    spawnLog = jest.fn(() => Promise.resolve(true))
    dispatchError = jest.fn()
    _logger = { warn: jest.fn() }
  }
}))

interface TestUpdater {
  options: unknown
  installerPath: string | null
  downloadedUpdateHelper?: { downloadedFileInfo: { sha512: string } }
  doInstall(options: { isForceRunAfter: boolean }): boolean
  spawnLog: jest.Mock<Promise<boolean>, [string, string[], NodeJS.ProcessEnv]>
  dispatchError: jest.Mock<void, [Error]>
}

function fixture(value: number, size = 64) {
  const bytes = Buffer.alloc(size, value)
  bytes.set(Buffer.from('7f454c460201', 'hex'))
  bytes.set(Buffer.from('414902', 'hex'), 8)
  bytes.writeUInt16LE(62, 18)
  return bytes
}

const before = fixture(1)
const update = fixture(2, 1024 * 1024 + 37)
const originalEnv = process.env.APPIMAGE
const originalExit = process.env.APPIMAGE_EXIT_AFTER_INSTALL
const newName = 'Ember-2.22.5-linux-x64.AppImage'
let dir: string
let target: string
let source: string
let updater: TestUpdater

function prepare(data = update) {
  fs.writeFileSync(source, data)
  updater.installerPath = source
  updater.downloadedUpdateHelper = {
    downloadedFileInfo: {
      sha512: crypto.createHash('sha512').update(data).digest('base64')
    }
  }
}

beforeEach(() => {
  mockReleaseLock.mockReset()
  dir = fs.mkdtempSync(join(tmpdir(), 'ember-appimage-'))
  source = join(dir, 'pending', newName)
  fs.mkdirSync(dirname(source))
  target = join(dir, 'Ember 2.22.4.AppImage')
  fs.writeFileSync(target, before, { mode: 0o700 })
  process.env.APPIMAGE = target
  updater = makeAppImageUpdater() as unknown as TestUpdater
  prepare()
})

afterEach(() => {
  jest.restoreAllMocks()
  if (originalEnv === undefined) delete process.env.APPIMAGE
  else process.env.APPIMAGE = originalEnv
  if (originalExit === undefined) delete process.env.APPIMAGE_EXIT_AFTER_INSTALL
  else process.env.APPIMAGE_EXIT_AFTER_INSTALL = originalExit
  if (dirname(dir) === tmpdir() && basename(dir).startsWith('ember-appimage-'))
    fs.rmSync(dir, { recursive: true, force: true })
})

function noStagingFiles() {
  expect(
    fs.readdirSync(dir).filter((file) => file.startsWith('.ember-'))
  ).toEqual([])
}

test('ordinary quit preserves the versioned filename and leaves the app closed', () => {
  expect(updater.options).toEqual({
    provider: 'github',
    owner: 'TimeShallHalt',
    repo: 'Ember'
  })
  const other = join(dir, newName)
  fs.writeFileSync(other, 'another installation')
  expect(updater.doInstall({ isForceRunAfter: false })).toBe(true)
  expect(fs.readFileSync(target).equals(update)).toBe(true)
  expect(fs.readFileSync(source).equals(update)).toBe(true)
  expect(fs.readFileSync(other, 'utf8')).toBe('another installation')
  if (process.platform !== 'win32')
    expect(fs.statSync(target).mode & 0o777).toBe(0o700)
  expect(mockReleaseLock).not.toHaveBeenCalled()
  expect(updater.spawnLog).not.toHaveBeenCalled()
  noStagingFiles()
})

test('explicit restart requests the verified image at the same path exactly once', () => {
  process.env.APPIMAGE_EXIT_AFTER_INSTALL = 'true'
  mockReleaseLock.mockImplementationOnce(() => {
    expect(fs.readFileSync(target).equals(update)).toBe(true)
    expect(updater.spawnLog).not.toHaveBeenCalled()
  })
  expect(updater.doInstall({ isForceRunAfter: true })).toBe(true)
  expect(mockReleaseLock).toHaveBeenCalledTimes(1)
  expect(updater.spawnLog).toHaveBeenCalledTimes(1)
  expect(updater.spawnLog).toHaveBeenCalledWith(
    target,
    [],
    expect.objectContaining({ APPIMAGE_SILENT_INSTALL: 'true' })
  )
  expect(updater.spawnLog.mock.calls[0][2]).not.toHaveProperty(
    'APPIMAGE_EXIT_AFTER_INSTALL'
  )
  expect(fs.readFileSync(target).equals(update)).toBe(true)
})

test('failed restart leaves a verified image and reports manual recovery', async () => {
  updater.spawnLog.mockRejectedValueOnce(new Error('launch failed'))
  expect(updater.doInstall({ isForceRunAfter: true })).toBe(true)
  await Promise.resolve()
  expect(updater.dispatchError.mock.calls[0][0].message).toContain('Relaunch')
  expect(fs.readFileSync(target).equals(update)).toBe(true)
})

test.each([
  [
    'missing metadata',
    () => {
      updater.downloadedUpdateHelper = undefined
    }
  ],
  [
    'missing download',
    () => {
      updater.installerPath = null
    }
  ],
  ['changed checksum', () => fs.writeFileSync(source, fixture(8))],
  ['invalid image header', () => prepare(Buffer.alloc(64))],
  [
    'source alias',
    () => {
      updater.installerPath = target
    }
  ],
  [
    'different target',
    () => {
      process.env.APPIMAGE = source
    }
  ],
  ['hard-linked file', () => fs.linkSync(target, join(dir, 'other'))],
  [
    'copy failure',
    () =>
      jest.spyOn(fs, 'writeFileSync').mockImplementationOnce(() => {
        throw new Error('no space')
      })
  ],
  [
    'staged file changed before rename',
    () =>
      jest.spyOn(fs, 'fsyncSync').mockImplementationOnce((fd) => {
        fs.writeFileSync(fd, Buffer.from('extra bytes'))
      })
  ],
  [
    'mode change failure',
    () =>
      jest.spyOn(fs, 'fchmodSync').mockImplementationOnce(() => {
        throw new Error('cannot set mode')
      })
  ],
  [
    'sync failure',
    () =>
      jest.spyOn(fs, 'fsyncSync').mockImplementationOnce(() => {
        throw new Error('sync failed')
      })
  ],
  [
    'rename failure',
    () =>
      jest.spyOn(fs, 'renameSync').mockImplementationOnce(() => {
        throw new Error('rename failed')
      })
  ]
] as const)(
  '%s leaves the original untouched and removes staging files',
  (_reason, interrupt) => {
    interrupt()
    expect(() => updater.doInstall({ isForceRunAfter: true })).toThrow()
    expect(fs.readFileSync(target).equals(before)).toBe(true)
    expect(mockReleaseLock).not.toHaveBeenCalled()
    expect(updater.spawnLog).not.toHaveBeenCalled()
    noStagingFiles()
  }
)

test('does not overwrite or clean up an existing temporary filename', () => {
  const uuid = '01234567-89ab-cdef-0123-456789abcdef'
  const path = join(dir, '.ember-' + uuid + '.tmp')
  fs.writeFileSync(path, 'preserve')
  jest.spyOn(crypto, 'randomUUID').mockReturnValueOnce(uuid)
  expect(() => updater.doInstall({ isForceRunAfter: false })).toThrow(/EEXIST/)
  expect(fs.readFileSync(path, 'utf8')).toBe('preserve')
  expect(fs.readFileSync(target).equals(before)).toBe(true)
})

test('refuses to overwrite an unrelated image moved into place while staging', () => {
  const old = join(dir, 'old.AppImage')
  jest.spyOn(fs, 'fsyncSync').mockImplementationOnce(() => {
    fs.renameSync(target, old)
    fs.writeFileSync(target, fixture(3))
  })
  expect(() => updater.doInstall({ isForceRunAfter: true })).toThrow(/changed/)
  expect(fs.readFileSync(target).equals(fixture(3))).toBe(true)
  expect(fs.readFileSync(old).equals(before)).toBe(true)
  expect(mockReleaseLock).not.toHaveBeenCalled()
  expect(updater.spawnLog).not.toHaveBeenCalled()
  noStagingFiles()
})
