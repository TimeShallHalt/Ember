import { app } from 'electron'
import type {
  AppUpdater,
  UpdateDownloadedEvent,
  UpdateInfo
} from 'electron-updater'
import type { InstallOptions } from 'electron-updater/out/BaseUpdater'
import { createHash } from 'node:crypto'
import {
  closeSync,
  constants,
  fstatSync,
  lstatSync,
  openSync,
  readFileSync,
  readSync,
  realpathSync,
  type Stats
} from 'node:fs'
import {
  access,
  lstat,
  open,
  readFile,
  type FileHandle
} from 'node:fs/promises'
import { posix, win32 } from 'node:path'
import process from 'node:process'
import { JSON_SCHEMA, load } from 'js-yaml'
import { gt, valid } from 'semver'
import { z } from 'zod'

const github = {
  provider: 'github',
  owner: 'TimeShallHalt',
  repo: 'Ember'
} as const
const publisher = z.string().trim().min(1).max(1024)
const embedded = z
  .object({
    provider: z.literal(github.provider),
    owner: z.literal(github.owner),
    repo: z.literal(github.repo),
    updaterCacheDirName: z.literal('ember-updater'),
    publisherName: z.union([publisher, z.array(publisher).min(1)]).optional(),
    host: z.literal('github.com').optional(),
    protocol: z.literal('https').optional(),
    private: z.literal(false).optional(),
    channel: z.literal('latest').optional(),
    releaseType: z.enum(['draft', 'release']).optional(),
    vPrefixedTagName: z.literal(true).optional(),
    tagNamePrefix: z.literal('v').optional()
  })
  .strict()

/** GitHubProvider adds the release tag to UpdateInfo. Do not let v6's
 * findFile fallback select a different package, URL or architecture. */
export function isValidArtifact(
  info: UpdateInfo,
  platform: NodeJS.Platform = process.platform
): boolean {
  if (!info || (platform !== 'win32' && platform !== 'linux')) return false
  const { version, files } = info
  if (
    typeof version !== 'string' ||
    !/^\d+\.\d+\.\d+$/.test(version) ||
    valid(version) !== version ||
    !('tag' in info) ||
    info.tag !== 'v' + version ||
    !Array.isArray(files) ||
    files.length !== 1 ||
    'packages' in info
  )
    return false
  const file = files[0]
  const name =
    'Ember-' +
    version +
    (platform === 'win32' ? '-Setup-x64.exe' : '-linux-x64.AppImage')
  return (
    !!file &&
    file.url === name &&
    info.path === name &&
    typeof file.size === 'number' &&
    Number.isSafeInteger(file.size) &&
    file.size > 0 &&
    file.size < 2 ** 31 &&
    typeof file.sha512 === 'string' &&
    file.sha512 === info.sha512 &&
    /^[A-Za-z0-9+/]{86}==$/.test(file.sha512) &&
    Buffer.from(file.sha512, 'base64').toString('base64') === file.sha512
  )
}

async function regularFile(file: string, maxSize = Infinity) {
  const stat = await lstat(file)
  return stat.isFile() && stat.size > 0 && stat.size <= maxSize
}

function unchanged(before: Stats, after: Stats) {
  return (
    after.isFile() &&
    before.dev === after.dev &&
    before.ino === after.ino &&
    before.size === after.size &&
    before.ctimeMs === after.ctimeMs &&
    before.mtimeMs === after.mtimeMs
  )
}

async function imageHeader(handle: FileHandle) {
  const bytes = Buffer.alloc(20)
  const { bytesRead } = await handle.read(bytes, 0, bytes.length, 0)
  return (
    bytesRead === bytes.length &&
    bytes.toString('hex', 0, 6) === '7f454c460201' &&
    bytes.toString('hex', 8, 11) === '414902' &&
    bytes.readUInt16LE(18) === 62
  )
}

async function isAppImage(root: string, archive: string) {
  // APPIMAGE can be inherited by a tar installation launched from another
  // application. Confirm the runtime directory and x64 type-2 image first.
  const { APPDIR, FLATPAK_ID, SNAP } = process.env
  if (
    !APPDIR ||
    FLATPAK_ID ||
    SNAP ||
    !posix.isAbsolute(APPDIR) ||
    posix.normalize(APPDIR) !== root ||
    !posix.isAbsolute(archive) ||
    !archive.endsWith('.AppImage') ||
    !(await regularFile(archive))
  )
    return false
  // Ember stages the replacement beside the running AppImage.
  const writable = constants.W_OK | constants.X_OK
  await access(archive, writable)
  await access(posix.dirname(archive), writable)
  const handle = await open(archive, 'r')
  try {
    return await imageHeader(handle)
  } finally {
    await handle.close()
  }
}

async function installation() {
  const { platform, arch, resourcesPath, execPath, env } = process
  if (
    !app.isPackaged ||
    process.defaultApp ||
    arch !== 'x64' ||
    (platform !== 'win32' && platform !== 'linux') ||
    env.CI ||
    env.NODE_ENV === 'development' ||
    env.NODE_ENV === 'test' ||
    env.ELECTRON_RENDERER_URL ||
    env.PORTABLE_EXECUTABLE_DIR ||
    env.PORTABLE_EXECUTABLE_FILE
  )
    return
  const windows = platform === 'win32'
  const path = windows ? win32 : posix
  const root = path.dirname(execPath)
  if (
    !path.isAbsolute(execPath) ||
    !path.isAbsolute(resourcesPath) ||
    path.relative(path.join(root, 'resources'), resourcesPath)
  )
    return

  const target = windows ? execPath : env.APPIMAGE
  if (!target) return
  if (windows) {
    // NSIS adds the uninstaller only on installation. app.isPackaged alone
    // also matches win-unpacked, where installing would change distribution.
    if (
      win32.basename(target).toLowerCase() !== 'ember.exe' ||
      !(await regularFile(win32.join(root, 'Uninstall Ember.exe'))) ||
      !(await regularFile(win32.join(resourcesPath, 'elevate.exe')))
    )
      return
  } else if (
    posix.basename(execPath) !== 'ember' ||
    !(await isAppImage(root, target))
  ) {
    return
  }
  const config = path.join(resourcesPath, 'app-update.yml')
  if (!(await regularFile(config, 16 * 1024))) return
  const text = await readFile(config, 'utf8')
  const { publisherName } = embedded.parse(load(text, { schema: JSON_SCHEMA }))
  const original = await lstat(target)
  if (!original.isFile() || !original.size) return
  return { windows, platform, target, original, config, text, publisherName }
}

type Installation = NonNullable<Awaited<ReturnType<typeof installation>>>
const installations = new WeakMap<AppUpdater, Installation>()

function isPendingFile(file: string, name: string, windows: boolean) {
  const path = windows ? win32 : posix
  const pending = path.dirname(file)
  const matches = (part: string, expected: string) =>
    windows ? part.toLowerCase() === expected.toLowerCase() : part === expected
  return (
    path.isAbsolute(file) &&
    path.normalize(file) === file &&
    matches(path.basename(file), name) &&
    matches(path.basename(pending), 'pending') &&
    matches(path.basename(path.dirname(pending)), 'ember-updater')
  )
}

function sameWindowsPath(left: string, right: string) {
  const key = (path: string) =>
    win32.toNamespacedPath(win32.normalize(path)).toLowerCase()
  return key(left) === key(right)
}

// electron-updater's ordinary quit hook is synchronous. Keep all blocking
// file reads in this final handoff, including for an unattended install.
function verifySetup(file: string, info: UpdateInfo) {
  const before = lstatSync(file)
  if (
    !before.isFile() ||
    before.isSymbolicLink() ||
    before.nlink !== 1 ||
    before.size !== info.files[0].size ||
    !sameWindowsPath(file, realpathSync.native(file))
  )
    return false
  const fd = openSync(file, 'r')
  try {
    if (!unchanged(before, fstatSync(fd))) return false
    const digest = createHash('sha512')
    const buffer = Buffer.alloc(256 * 1024)
    for (let offset = 0; offset < before.size; ) {
      const length = Math.min(buffer.length, before.size - offset)
      const bytesRead = readSync(fd, buffer, 0, length, offset)
      if (!bytesRead) return false
      digest.update(buffer.subarray(0, bytesRead))
      offset += bytesRead
    }
    return (
      digest.digest('base64') === info.sha512 &&
      unchanged(before, lstatSync(file)) &&
      sameWindowsPath(file, realpathSync.native(file))
    )
  } finally {
    closeSync(fd)
  }
}

async function makeNsisUpdater(installed: Installation): Promise<AppUpdater> {
  const { NsisUpdater } = await import('electron-updater')
  class EmberNsisUpdater extends NsisUpdater {
    protected override doInstall(options: InstallOptions): boolean {
      const info = this.updateInfoAndProvider?.info
      const file = this.installerPath
      const cache = this.downloadedUpdateHelper
      if (
        !info ||
        !isValidArtifact(info, 'win32') ||
        !gt(info.version, this.currentVersion) ||
        !file ||
        !cache ||
        cache.packageFile ||
        cache.downloadedFileInfo?.sha512 !== info.sha512 ||
        cache.downloadedFileInfo.fileName !== info.files[0].url ||
        !isPendingFile(file, info.files[0].url, true) ||
        !sameWindowsPath(win32.dirname(file), cache.cacheDirForPendingUpdate) ||
        !unchanged(installed.original, lstatSync(installed.target)) ||
        readFileSync(installed.config, 'utf8') !== installed.text ||
        !verifySetup(file, info)
      )
        throw new Error('Could not verify the Ember installer.')
      return super.doInstall(options)
    }
  }
  return new EmberNsisUpdater(github)
}

/** Only construct a native updater for an eligible Ember installation.
 * Never pass arbitrary YAML options to the provider. NSIS still reads the
 * embedded publisherName and performs its own Authenticode verification. */
export async function getInstaller(): Promise<AppUpdater | undefined> {
  const installed = await installation().catch(() => undefined)
  if (!installed) return
  const updater: AppUpdater = installed.windows
    ? await makeNsisUpdater(installed)
    : (await import('./appImage')).makeAppImageUpdater(github)
  installations.set(updater, installed)
  updater.allowDowngrade = false
  updater.allowPrerelease = false
  updater.disableWebInstaller = true
  const supportsOS = updater.isUpdateSupported
  updater.isUpdateSupported = async (info) => {
    if (!isValidArtifact(info, installed.platform))
      throw new Error('Invalid Ember release metadata.')
    const current = await installation().catch(() => undefined)
    if (
      !current ||
      current.target !== installed.target ||
      current.text !== installed.text ||
      !unchanged(installed.original, current.original)
    )
      throw new Error(
        'The Ember installation changed. Restart before updating.'
      )
    return supportsOS(info)
  }
  return updater
}

async function verifyBytes(
  file: string,
  before: Stats,
  expected: string,
  linux: boolean
) {
  const handle = await open(file, 'r')
  try {
    if (!unchanged(before, await handle.stat())) return false
    if (linux && !(await imageHeader(handle))) return false
    const digest = createHash('sha512')
    const buffer = Buffer.alloc(256 * 1024)
    for (let offset = 0; offset < before.size; ) {
      const length = Math.min(buffer.length, before.size - offset)
      const { bytesRead } = await handle.read(buffer, 0, length, offset)
      if (!bytesRead) return false
      digest.update(buffer.subarray(0, bytesRead))
      offset += bytesRead
    }
    return digest.digest('base64') === expected
  } finally {
    await handle.close()
  }
}

// BaseUpdater uses this getter for both NSIS and AppImage. Fail closed if
// a later version stops exposing the path to the actual pending file.
function matchesInstaller(updater: AppUpdater, file: string): boolean {
  return 'installerPath' in updater && updater.installerPath === file
}

/** A cached installer can sit on disk for hours. Revalidate the path the
 * native updater will actually execute and the target immediately before quit. */
export async function recheckDownload(
  updater: AppUpdater,
  event: UpdateDownloadedEvent
): Promise<boolean> {
  try {
    const installed = installations.get(updater)
    if (
      !installed ||
      !isValidArtifact(event, installed.platform) ||
      !gt(event.version, updater.currentVersion) ||
      !matchesInstaller(updater, event.downloadedFile)
    )
      return false
    const file = event.downloadedFile
    if (
      !isPendingFile(file, event.files[0].url, installed.windows) ||
      file === installed.target
    )
      return false

    const before = await lstat(file)
    if (
      !before.isFile() ||
      before.size !== event.files[0].size ||
      !(await verifyBytes(file, before, event.sha512, !installed.windows))
    )
      return false
    // Cached downloads may skip NSIS's initial signature check.
    const names = installed.publisherName
    if (installed.windows && names) {
      const { NsisUpdater } = await import('electron-updater')
      if (
        !(updater instanceof NsisUpdater) ||
        (await updater.verifyUpdateCodeSignature(
          Array.isArray(names) ? names : [names],
          file
        )) !== null
      )
        return false
    }
    return (
      (await updater.isUpdateSupported(event)) &&
      unchanged(before, await lstat(file)) &&
      matchesInstaller(updater, file)
    )
  } catch {
    return false
  }
}
