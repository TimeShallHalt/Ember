import { app } from 'electron'
import type { NsisUpdater, UpdateInfo } from 'electron-updater'
import { createHash } from 'node:crypto'
import process from 'node:process'
import { constants, type Stats } from 'node:fs'
import { win32 } from 'node:path'
import {
  access,
  lstat,
  open,
  readFile,
  type FileHandle
} from 'node:fs/promises'
import { getInstaller, isValidArtifact, recheckDownload } from '../installer'

// This suite never touches an installed application or creates an installer.
// Both operating systems use synthetic process state and a read-only fake FS.
jest.mock('electron', () => ({ app: { isPackaged: true } }))
jest.mock('node:process', () => ({ env: {} }))
jest.mock('node:fs', () => ({
  constants: jest.requireActual<typeof import('node:fs')>('node:fs').constants,
  lstatSync: (path: string) => mockLstat(path),
  fstatSync: () => mockFstat(),
  realpathSync: { native: () => mockRealpath() },
  openSync: () => mockOpen(),
  readSync: (...args: Parameters<typeof mockRead>) => mockRead(...args),
  closeSync: () => mockClose(),
  readFileSync: () => mockReadFeed()
}))
jest.mock('node:fs/promises', () => ({
  access: jest.fn(),
  lstat: jest.fn(),
  open: jest.fn(),
  readFile: jest.fn()
}))
jest.mock('electron-updater', () => ({
  NsisUpdater: class NSIS extends MockUpdater {
    verifyUpdateCodeSignature = mockSignature
    install(isSilent: boolean, isForceRunAfter: boolean) {
      return this.doInstall({
        isSilent,
        isForceRunAfter,
        isAdminRightsRequired: true
      })
    }
    protected doInstall(options: unknown) {
      return mockNativeInstall(options)
    }
  }
}))
jest.mock('../appImage', () => ({
  makeAppImageUpdater: (options: unknown) => new MockUpdater(options)
}))

class MockUpdater {
  constructor(readonly options: unknown) {}
  currentVersion = '2.22.4'
  isUpdateSupported = (info: UpdateInfo) =>
    info.minimumSystemVersion !== '999.0.0'
}
const mockSignature = jest.fn()
const mockLstat = jest.fn<unknown, [string]>()
const mockFstat = jest.fn<unknown, []>()
const mockRealpath = jest.fn<string, []>()
const mockOpen = jest.fn<number, []>()
const mockRead = jest.fn<number, [number, Buffer, number, number, number]>()
const mockClose = jest.fn<void, []>()
const mockReadFeed = jest.fn<string, []>()
const mockNativeInstall = jest.fn<boolean, [unknown]>()

const feed = [
  'provider: github',
  'owner: TimeShallHalt',
  'repo: Ember',
  'updaterCacheDirName: ember-updater',
  ''
].join('\n')
const archive = '/home/sample/Applications/Ember.AppImage'
const mount = '/tmp/.mount_Ember123'
const win = {
  platform: 'win32',
  arch: 'x64',
  execPath: 'C:\\Program Files\\Ember\\Ember.exe',
  resourcesPath: 'C:\\Program Files\\Ember\\resources',
  env: {}
}
const linux = {
  platform: 'linux',
  arch: 'x64',
  execPath: mount + '/ember',
  resourcesPath: mount + '/resources',
  env: { APPDIR: mount, APPIMAGE: archive }
}
const disk = jest.mocked(readFile)
const stat = jest.mocked(lstat)
const close = jest.fn()
const checksum = Buffer.alloc(64, 12).toString('base64')
const setup = 'Ember-2.23.0-Setup-x64.exe'
const image = 'Ember-2.23.0-linux-x64.AppImage'

function release(file = setup) {
  return {
    version: '2.23.0',
    tag: 'v2.23.0',
    files: [{ url: file, sha512: checksum, size: 151000000 }],
    sha512: checksum,
    path: file,
    releaseDate: '2026-12-01T00:00:00.000Z'
  }
}
function file(isFile = true) {
  return { isFile: () => isFile, size: 500 } as Stats
}
function appImageHeader(arch = 62) {
  return {
    read: (buffer: Buffer) => {
      buffer.write('7f454c4602010100414902', 0, 'hex')
      buffer.writeUInt16LE(arch, 18)
      return Promise.resolve({ buffer, bytesRead: 20 })
    },
    close
  } as unknown as FileHandle
}

beforeEach(() => {
  Object.assign(app, { isPackaged: true })
  Object.assign(process, win, { defaultApp: false })
  stat.mockResolvedValue(file())
  disk.mockResolvedValue(feed)
  jest.mocked(open).mockResolvedValue(appImageHeader())
  jest.mocked(access).mockResolvedValue(undefined)
  mockSignature.mockResolvedValue(null)
})

describe('Ember updater installation eligibility', () => {
  it('constructs NSIS with only the pinned public repo and preserves native checks', async () => {
    disk.mockResolvedValue(feed + 'publisherName:\n  - Publisher Name\n')
    const updater = await getInstaller()
    expect(updater?.constructor.name).toBe('EmberNsisUpdater')
    expect(updater).toMatchObject({
      options: { provider: 'github', owner: 'TimeShallHalt', repo: 'Ember' },
      disableWebInstaller: true,
      allowPrerelease: false,
      allowDowngrade: false,
      verifyUpdateCodeSignature: mockSignature
    })
    expect(stat).toHaveBeenCalledWith(
      'C:\\Program Files\\Ember\\Uninstall Ember.exe'
    )
    expect(stat).toHaveBeenCalledWith(
      'C:\\Program Files\\Ember\\resources\\elevate.exe'
    )
    await expect(updater?.isUpdateSupported(release())).resolves.toBe(true)
    await expect(
      updater?.isUpdateSupported({
        ...release(),
        minimumSystemVersion: '999.0.0'
      })
    ).resolves.toBe(false)
    await expect(updater?.isUpdateSupported(release(image))).rejects.toThrow(
      'metadata'
    )
    disk.mockResolvedValue(feed)
    await expect(updater?.isUpdateSupported(release())).rejects.toThrow(
      'changed'
    )
  })

  it('declines development, CI, unpacked, portable and unsupported platforms', async () => {
    Object.assign(app, { isPackaged: false })
    await expect(getInstaller()).resolves.toBeUndefined()
    Object.assign(app, { isPackaged: true })
    for (const patch of [
      { env: { CI: 'e2e' } },
      { env: { NODE_ENV: 'development' } },
      { env: { ELECTRON_RENDERER_URL: 'http://localhost/' } },
      { env: { PORTABLE_EXECUTABLE_FILE: 'C:\\portable.exe' } },
      { platform: 'darwin' },
      { arch: 'arm64' },
      { execPath: 'C:\\other\\Ember.exe' }
    ]) {
      Object.assign(process, win, patch)
      await expect(getInstaller()).resolves.toBeUndefined()
    }
    expect(stat).not.toHaveBeenCalled()
    Object.assign(process, win)
    stat.mockRejectedValueOnce(new Error('no uninstaller'))
    await expect(getInstaller()).resolves.toBeUndefined()
    stat.mockResolvedValueOnce(file()).mockResolvedValueOnce(file(false))
    await expect(getInstaller()).resolves.toBeUndefined()
    expect(disk).not.toHaveBeenCalled()
  })

  it('rejects redirected feeds, secrets, unsafe cache paths and malformed configuration', async () => {
    for (const yaml of [
      feed.replace('Ember', 'AnotherApp'),
      feed.replace('TimeShallHalt', 'OtherOrg'),
      feed.replace('ember-updater', '../other'),
      feed + 'host: unrelated.example',
      feed + 'protocol: http',
      feed + 'token: unwanted',
      feed + 'private: true',
      feed + 'publisherName: []',
      feed + 'publisherName: ""',
      feed + 'channel: beta',
      feed + 'repo: OtherApp',
      'broken: ['
    ]) {
      disk.mockResolvedValueOnce(yaml)
      await expect(getInstaller()).resolves.toBeUndefined()
    }
    disk.mockRejectedValueOnce(new Error('not configured'))
    await expect(getInstaller()).resolves.toBeUndefined()
  })

  it('accepts only the running, writable x64 type-2 AppImage', async () => {
    Object.assign(process, linux)
    const updater = await getInstaller()
    expect(updater?.constructor.name).toBe('MockUpdater')
    expect(access).toHaveBeenCalledWith(
      archive,
      constants.W_OK | constants.X_OK
    )
    expect(access).toHaveBeenCalledWith(
      '/home/sample/Applications',
      constants.W_OK | constants.X_OK
    )
    expect(close).toHaveBeenCalledTimes(1)
    await expect(updater?.isUpdateSupported(release(image))).resolves.toBe(true)
    jest.mocked(access).mockRejectedValueOnce(new Error('readonly'))
    await expect(updater?.isUpdateSupported(release(image))).rejects.toThrow(
      'changed'
    )
    jest.mocked(open).mockResolvedValueOnce(appImageHeader(183))
    await expect(getInstaller()).resolves.toBeUndefined()
    jest.mocked(open).mockResolvedValueOnce(appImageHeader())
    jest
      .mocked(access)
      .mockResolvedValueOnce(undefined)
      .mockRejectedValueOnce(new Error('readonly folder'))
    await expect(getInstaller()).resolves.toBeUndefined()
  })

  it('distinguishes tar packaging, unrelated inherited variables and non-regular files', async () => {
    for (const env of [
      {},
      { APPIMAGE: archive },
      { ...linux.env, APPDIR: '/other' },
      { ...linux.env, APPIMAGE: './local.AppImage' },
      { ...linux.env, APPIMAGE: mount + '/AppRun' },
      { ...linux.env, SNAP: '1' },
      { ...linux.env, FLATPAK_ID: 'example' }
    ]) {
      Object.assign(process, linux, { env })
      await expect(getInstaller()).resolves.toBeUndefined()
    }
    Object.assign(process, linux)
    stat.mockResolvedValueOnce(file(false))
    await expect(getInstaller()).resolves.toBeUndefined()
    expect(open).not.toHaveBeenCalled()
  })
})

async function downloaded(onLinux = false) {
  const data = Buffer.alloc(300000, 12)
  if (onLinux) {
    Object.assign(process, linux)
    data.write('7f454c4602010100414902', 0, 'hex')
    data.writeUInt16LE(62, 18)
  }
  const updater = await getInstaller()
  if (!updater) throw new Error('Expected an eligible installer')
  const name = onLinux ? image : setup
  const downloadedFile = onLinux
    ? '/home/sample/.cache/ember-updater/pending/' + image
    : 'C:\\User\\AppData\\Local\\ember-updater\\pending\\' + setup
  Object.assign(updater, { installerPath: downloadedFile })
  const sha512 = createHash('sha512').update(data).digest('base64')
  const event = {
    ...release(name),
    sha512,
    files: [{ url: name, sha512, size: data.length }],
    downloadedFile
  }
  const cached = file()
  cached.size = data.length
  const target = file()
  const handle = {
    read: (buffer: Buffer, offset: number, length: number, position: number) =>
      Promise.resolve({
        bytesRead: data.copy(buffer, offset, position, position + length),
        buffer
      }),
    stat: () => Promise.resolve(cached),
    close
  } as unknown as FileHandle
  stat.mockImplementation((path) => {
    if (path === downloadedFile) return Promise.resolve(cached)
    return Promise.resolve(
      path === win.execPath || path === archive ? target : file()
    )
  })
  jest
    .mocked(open)
    .mockImplementation((path) =>
      Promise.resolve(path === downloadedFile ? handle : appImageHeader())
    )
  return { updater, event, data, target }
}

describe('explicit installation', () => {
  it.each([false, true])(
    'checks every byte and the original target for Linux=%s',
    async (onLinux) => {
      const { updater, event, data, target } = await downloaded(onLinux)
      await expect(recheckDownload(updater, event)).resolves.toBe(true)
      data[data.length - 1]++
      await expect(recheckDownload(updater, event)).resolves.toBe(false)
      data[data.length - 1]--
      target.ino = 555
      await expect(recheckDownload(updater, event)).resolves.toBe(false)
    }
  )

  it('reruns the native verifier for a configured publisher, even on cached downloads', async () => {
    disk.mockResolvedValue(feed + 'publisherName: Ember Publisher')
    const { updater, event } = await downloaded()
    await expect(recheckDownload(updater, event)).resolves.toBe(true)
    expect(mockSignature).toHaveBeenCalledWith(
      ['Ember Publisher'],
      event.downloadedFile
    )
    mockSignature.mockResolvedValueOnce('unexpected signer')
    await expect(recheckDownload(updater, event)).resolves.toBe(false)
    disk.mockResolvedValue(feed)
    await expect(recheckDownload(updater, event)).resolves.toBe(false)
  })

  it('rejects stale, missing, non-regular, truncated or redirected downloads', async () => {
    const { updater, event } = await downloaded()
    const check = () => recheckDownload(updater, event)
    stat.mockRejectedValueOnce(new Error('removed'))
    await expect(check()).resolves.toBe(false)
    stat.mockResolvedValueOnce(file(false))
    await expect(check()).resolves.toBe(false)
    stat.mockResolvedValueOnce(file())
    await expect(check()).resolves.toBe(false)
    Object.assign(updater, { currentVersion: event.version })
    await expect(check()).resolves.toBe(false)
    const downloadedFile = 'C:\\other\\' + setup
    Object.assign(updater, {
      currentVersion: '2.22.4',
      installerPath: downloadedFile
    })
    await expect(check()).resolves.toBe(false)
    await expect(
      recheckDownload(updater, { ...event, downloadedFile })
    ).resolves.toBe(false)
    expect(open).not.toHaveBeenCalled()
  })
})

async function pendingSetup(unc = false) {
  const { updater, event, target, data } = await downloaded()
  const path = unc
    ? event.downloadedFile.replace('C:', '\\\\Host\\Share')
    : event.downloadedFile
  const cache = {
    downloadedFileInfo: { fileName: setup, sha512: event.sha512 },
    cacheDirForPendingUpdate: win32.dirname(path).toLowerCase()
  }
  Object.assign(updater, {
    installerPath: path,
    updateInfoAndProvider: { info: event },
    downloadedUpdateHelper: cache
  })
  const cached = {
    isFile: () => true,
    isSymbolicLink: () => false,
    size: data.length,
    nlink: 1,
    ino: 3
  }
  mockOpen.mockReturnValue(3)
  mockClose.mockReturnValue(undefined)
  mockLstat.mockImplementation((name: string) =>
    name === win.execPath ? target : cached
  )
  mockFstat.mockReturnValue(cached)
  mockRealpath.mockReturnValue(win32.toNamespacedPath(path).toLowerCase())
  mockReadFeed.mockReturnValue(feed)
  mockRead.mockImplementation(
    (
      _fd: number,
      buffer: Buffer,
      offset: number,
      length: number,
      position: number
    ) => data.copy(buffer, offset, position, position + length)
  )
  mockNativeInstall.mockReturnValue(true)
  const quit = () => (updater as NsisUpdater).install(true, false)
  return { quit, data, cached, cache, target }
}

describe('Windows installation at ordinary quit', () => {
  it.each([false, true])(
    'only delegates the verified pending file once (UNC=%s)',
    async (unc) => {
      const { quit } = await pendingSetup(unc)
      expect(mockOpen).not.toHaveBeenCalled()
      expect(quit()).toBe(true)
      expect(mockRead).toHaveBeenCalledTimes(2)
      expect(mockClose).toHaveBeenCalledTimes(1)
      expect(mockNativeInstall).toHaveBeenCalledTimes(1)
      expect(mockNativeInstall).toHaveBeenCalledWith({
        isSilent: true,
        isForceRunAfter: false,
        isAdminRightsRequired: true
      })
    }
  )

  it('blocks tampering, truncation, symlinks, reparse points and file replacement', async () => {
    const { quit, data, cached } = await pendingSetup()
    data[data.length - 1]++
    expect(quit).toThrow('verify')
    data[data.length - 1]--
    mockRead.mockReturnValueOnce(0)
    expect(quit).toThrow('verify')
    mockFstat.mockReturnValueOnce({ ...cached, ino: 4 })
    expect(quit).toThrow('verify')
    mockRealpath.mockReturnValueOnce('C:\\other\\' + setup)
    expect(quit).toThrow('verify')
    cached.isSymbolicLink = () => true
    expect(quit).toThrow('verify')
    cached.isSymbolicLink = () => false
    cached.size--
    expect(quit).toThrow('verify')
    expect(mockClose).toHaveBeenCalledTimes(3)
    expect(mockNativeInstall).not.toHaveBeenCalled()
  })

  it('rejects an altered target, publisher, cache directory or setup metadata', async () => {
    const { quit, cache, target } = await pendingSetup()
    mockReadFeed.mockReturnValueOnce(feed + 'publisherName: Other')
    expect(quit).toThrow('verify')
    target.size++
    expect(quit).toThrow('verify')
    target.size--
    cache.downloadedFileInfo.fileName = 'unrelated.exe'
    expect(quit).toThrow('verify')
    cache.downloadedFileInfo.fileName = setup
    cache.cacheDirForPendingUpdate = 'C:\\different\\pending'
    expect(quit).toThrow('verify')
    expect(mockOpen).not.toHaveBeenCalled()
    expect(mockNativeInstall).not.toHaveBeenCalled()
  })
})

describe('GitHub release constraints', () => {
  it('allows one stable, target-specific installer with a matching tag and SHA-512', () => {
    expect(isValidArtifact(release(), 'win32')).toBe(true)
    expect(isValidArtifact(release(image), 'linux')).toBe(true)
    expect(isValidArtifact(release(image), 'win32')).toBe(false)
    expect(isValidArtifact(release(), 'darwin')).toBe(false)
    for (const file of [
      setup.replace('x64', 'arm64'),
      setup + '.blockmap',
      '../' + setup,
      'https://unrelated.example/' + setup,
      setup + '?q=1'
    ])
      expect(isValidArtifact(release(file), 'win32')).toBe(false)
  })

  it('rejects redirected downloads, web installers, untrusted versions and invalid checksums', () => {
    const file = release().files[0]
    for (const patch of [
      { tag: 'v2.23.1' },
      { tag: undefined },
      { version: '2.23.0-beta.1' },
      { version: '2.23.0+build' },
      { sha512: 'unknown' },
      { path: 'Portable.exe' },
      { packages: { x64: { path: 'https://unrelated.example/file' } } },
      { files: [] },
      { files: [file, file] },
      { files: [{ ...file, size: 0 }] },
      { files: [{ ...file, size: 2 ** 32 }] },
      { files: [{ ...file, url: '../' + setup }] },
      ...[
        '',
        'x'.repeat(86) + '==',
        'a'.repeat(128),
        Buffer.alloc(32).toString('base64')
      ].map((sha512) => ({
        sha512,
        files: [{ ...file, sha512 }]
      }))
    ])
      expect(isValidArtifact({ ...release(), ...patch }, 'win32')).toBe(false)
  })
})
