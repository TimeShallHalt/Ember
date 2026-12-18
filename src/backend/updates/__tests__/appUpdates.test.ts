import { EventEmitter } from 'node:events'
import type { AppUpdater } from 'electron-updater'
import { AppUpdates } from '../appUpdates'
import { getInstaller, recheckDownload } from '../installer'
import { isUpdateRestarting, setUpdateRestarting } from '../restart'

jest.mock('electron', () => ({
  app: { getVersion: () => '2.22.4', isPackaged: true }
}))
jest.mock('../installer', () => ({
  ...jest.requireActual<typeof import('../installer')>('../installer'),
  getInstaller: jest.fn(),
  recheckDownload: jest.fn()
}))

function release(version = '2.22.5') {
  const path =
    process.platform === 'linux'
      ? `Ember-${version}-linux-x64.AppImage`
      : `Ember-${version}-Setup-x64.exe`
  const sha512 = Buffer.alloc(64, 1).toString('base64')
  return {
    version,
    tag: 'v' + version,
    files: [{ url: path, sha512, size: 123456 }],
    path,
    sha512,
    releaseDate: new Date().toISOString()
  }
}

// Match electron-updater's event order. Nothing touches the real release feed,
// update cache or OS installer, even on a machine with a packaged copy open.
class FakeInstaller extends EventEmitter {
  autoDownload = true
  autoInstallOnAppQuit = false
  autoRunAppAfterInstall = true
  info = release()
  available = true
  private finish?: (files: string[]) => void

  checkForUpdates = jest.fn(() => {
    this.emit('checking-for-update')
    this.emit(
      this.available ? 'update-available' : 'update-not-available',
      this.info
    )
    return Promise.resolve({
      isUpdateAvailable: this.available,
      versionInfo: this.info,
      updateInfo: this.info,
      cancellationToken: { cancel: jest.fn() },
      downloadPromise: null
    })
  })

  downloadUpdate = jest.fn(
    () =>
      new Promise<string[]>((resolve) => {
        this.finish = resolve
      })
  )

  complete() {
    const downloadedFile = this.info.path
    this.emit('update-downloaded', { ...this.info, downloadedFile })
    this.finish?.([downloadedFile])
  }

  quitAndInstall = jest.fn()
}

describe('Ember application updates', () => {
  let installer: FakeInstaller
  let updates: AppUpdates
  const changed = jest.fn()
  const busy = jest.fn<boolean, []>()

  beforeEach(() => {
    jest.useFakeTimers()
    installer = new FakeInstaller()
    jest
      .mocked(getInstaller)
      .mockResolvedValue(installer as unknown as AppUpdater)
    jest.mocked(recheckDownload).mockResolvedValue(true)
    busy.mockReturnValue(false)
    updates = new AppUpdates(changed, busy)
  })

  afterEach(() => {
    updates.close()
    setUpdateRestarting(false)
    jest.useRealTimers()
  })

  async function download() {
    updates.start(true)
    const checking = updates.check()
    await jest.advanceTimersByTimeAsync(0)
    expect(installer.downloadUpdate).toHaveBeenCalledTimes(1)
    expect(updates.state).toMatchObject({
      phase: 'downloading',
      version: installer.info.version
    })
    return { checking }
  }

  it('downloads validated releases in the background and leaves a normal exit closed', async () => {
    const { checking } = await download()
    expect(installer.autoDownload).toBe(false)
    expect(installer.autoInstallOnAppQuit).toBe(true)
    expect(installer.autoRunAppAfterInstall).toBe(false)
    installer.emit('download-progress', { percent: 46 })
    expect(updates.state.percent).toBe(46)
    await updates.restart()
    expect(installer.quitAndInstall).not.toHaveBeenCalled()
    installer.complete()
    await checking
    expect(updates.state).toMatchObject({
      phase: 'ready',
      version: installer.info.version
    })
    expect(changed).toHaveBeenCalled()
    updates.close()
    expect(installer.autoInstallOnAppQuit).toBe(true)
    expect(installer.quitAndInstall).not.toHaveBeenCalled()
    expect(isUpdateRestarting()).toBe(false)
  })

  it('waits for running work, then allows only one explicit restart', async () => {
    const { checking } = await download()
    installer.complete()
    await checking
    busy.mockReturnValue(true)
    await updates.restart()
    expect(updates.state.phase).toBe('ready')
    expect(installer.quitAndInstall).not.toHaveBeenCalled()
    expect(isUpdateRestarting()).toBe(false)
    busy.mockReturnValue(false)
    await updates.restart()
    await updates.restart()
    expect(installer.quitAndInstall).toHaveBeenCalledTimes(1)
    expect(installer.quitAndInstall).toHaveBeenCalledWith(true, true)
    expect(recheckDownload).toHaveBeenCalledWith(installer, {
      ...installer.info,
      downloadedFile: installer.info.path
    })
    expect(updates.state.phase).toBe('installing')
    expect(isUpdateRestarting()).toBe(true)
  })

  it('cancels installation if the verified download changed before restart', async () => {
    const { checking } = await download()
    installer.complete()
    await checking
    jest.mocked(recheckDownload).mockResolvedValue(false)
    await updates.restart()
    expect(recheckDownload).toHaveBeenCalled()
    expect(installer.quitAndInstall).not.toHaveBeenCalled()
    expect(installer.autoInstallOnAppQuit).toBe(false)
    expect(isUpdateRestarting()).toBe(false)
    expect(updates.state.phase).toBe('error')
  })

  it('disarms both installation paths when the app closes during verification', async () => {
    const { checking } = await download()
    installer.complete()
    await checking
    // Let close() run while the integrity check is still reading the file.
    const verification = Promise.withResolvers<boolean>()
    jest.mocked(recheckDownload).mockReturnValueOnce(verification.promise)
    const restarting = updates.restart()
    expect(recheckDownload).toHaveBeenCalledTimes(1)
    updates.close()
    expect(installer.autoInstallOnAppQuit).toBe(false)
    verification.resolve(false)
    await restarting
    updates.close()
    expect(installer.autoInstallOnAppQuit).toBe(false)
    expect(installer.quitAndInstall).not.toHaveBeenCalled()
    expect(isUpdateRestarting()).toBe(false)
  })

  it('rechecks running games after verification and ignores concurrent restart requests', async () => {
    const { checking } = await download()
    installer.complete()
    await checking
    jest.mocked(recheckDownload).mockImplementationOnce(() => {
      busy.mockReturnValue(true)
      return Promise.resolve(true)
    })
    await Promise.all([updates.restart(), updates.restart()])
    expect(recheckDownload).toHaveBeenCalledTimes(1)
    expect(installer.quitAndInstall).not.toHaveBeenCalled()
    expect(isUpdateRestarting()).toBe(false)
    expect(updates.state.phase).toBe('ready')
  })

  it('requires a verified completion event before permitting either kind of installation', async () => {
    installer.downloadUpdate.mockResolvedValueOnce([installer.info.path])
    updates.start(true)
    await updates.check()
    expect(updates.state.phase).toBe('error')
    await updates.restart()
    updates.close()
    expect(installer.autoInstallOnAppQuit).toBe(false)
    expect(installer.quitAndInstall).not.toHaveBeenCalled()
  })

  it('skips unsupported installations without creating a download or restart', async () => {
    jest.mocked(getInstaller).mockResolvedValue(undefined)
    updates.start(true)
    await updates.check()
    expect(updates.state.phase).toBe('unsupported')
    await updates.restart()
    expect(installer.checkForUpdates).not.toHaveBeenCalled()
    expect(installer.quitAndInstall).not.toHaveBeenCalled()
  })

  it('skips network calls offline and checks again when online', async () => {
    installer.available = false
    installer.info = release('2.22.4')
    updates.start(false)
    await jest.advanceTimersByTimeAsync(60_000)
    expect(installer.checkForUpdates).not.toHaveBeenCalled()
    updates.setOnline(true)
    await jest.advanceTimersByTimeAsync(60_000)
    expect(installer.checkForUpdates).toHaveBeenCalledTimes(1)
    expect(updates.state.phase).toBe('current')
    expect(installer.downloadUpdate).not.toHaveBeenCalled()
  })

  it('respects the installer eligibility decision even when the feed has a newer version', async () => {
    installer.available = false
    updates.start(true)
    await updates.check()
    await updates.restart()
    expect(updates.state.phase).toBe('current')
    expect(installer.downloadUpdate).not.toHaveBeenCalled()
    expect(installer.quitAndInstall).not.toHaveBeenCalled()
  })

  it.each<[string, ReturnType<typeof release>]>([
    ['a pre-release', release('2.22.5-beta.1')],
    ['an older version', release('2.22.3')],
    ['the current version', release('2.22.4')],
    ['a mismatched release tag', { ...release(), tag: 'v2.22.6' }],
    [
      'an untrusted filename',
      {
        ...release(),
        files: [{ ...release().files[0], url: 'https://other.example/bad.exe' }]
      }
    ],
    [
      'an invalid digest',
      { ...release(), files: [{ ...release().files[0], sha512: 'bad' }] }
    ]
  ])(
    'rejects %s even when the feed claims an update exists',
    async (_, info) => {
      installer.info = info
      updates.start(true)
      const checking = updates.check()
      await jest.advanceTimersByTimeAsync(0)
      expect(installer.checkForUpdates).toHaveBeenCalled()
      expect(installer.downloadUpdate).not.toHaveBeenCalled()
      await checking
      expect(updates.state.phase).not.toBe('ready')
      await updates.restart()
      expect(installer.quitAndInstall).not.toHaveBeenCalled()
    }
  )

  it('rejects completion for another version and avoids overlapping downloads', async () => {
    const { checking } = await download()
    const repeated = updates.check()
    installer.emit('update-downloaded', {
      ...release('2.22.6'),
      downloadedFile: 'other.exe'
    })
    await updates.restart()
    expect(installer.quitAndInstall).not.toHaveBeenCalled()
    expect(updates.state.phase).not.toBe('ready')
    updates.setOnline(false)
    installer.complete()
    await Promise.all([checking, repeated])
    expect(installer.checkForUpdates).toHaveBeenCalledTimes(1)
    expect(installer.downloadUpdate).toHaveBeenCalledTimes(1)
    expect(updates.state.phase).toBe('ready')
  })

  it('waits for startup, retries a failed check in 30 minutes and then checks every six hours', async () => {
    installer.available = false
    installer.info = release('2.22.4')
    installer.checkForUpdates.mockRejectedValueOnce(new Error('Request failed'))
    updates.start(true)
    await jest.advanceTimersByTimeAsync(14_999)
    expect(installer.checkForUpdates).not.toHaveBeenCalled()
    await jest.advanceTimersByTimeAsync(1)
    expect(updates.state.phase).toBe('error')
    await jest.advanceTimersByTimeAsync(30 * 60_000 - 1)
    expect(installer.checkForUpdates).toHaveBeenCalledTimes(1)
    await jest.advanceTimersByTimeAsync(1)
    expect(updates.state.phase).toBe('current')
    await jest.advanceTimersByTimeAsync(6 * 60 * 60_000 - 1)
    expect(installer.checkForUpdates).toHaveBeenCalledTimes(2)
    await jest.advanceTimersByTimeAsync(1)
    expect(installer.checkForUpdates).toHaveBeenCalledTimes(3)
  })

  it('resets the restart flag when the explicit installation fails', async () => {
    const { checking } = await download()
    installer.complete()
    await checking
    installer.quitAndInstall.mockImplementationOnce(() => {
      installer.emit('error', new Error('Could not start installer'))
    })
    await updates.restart()
    expect(updates.state.phase).toBe('error')
    expect(isUpdateRestarting()).toBe(false)
  })

  it('recovers from a failed check and ignores an unsolicited download event', async () => {
    installer.checkForUpdates.mockRejectedValueOnce(
      new Error('Connection failed')
    )
    updates.start(true)
    await updates.check()
    expect(updates.state.phase).toBe('error')
    installer.complete()
    await updates.restart()
    expect(installer.quitAndInstall).not.toHaveBeenCalled()
    installer.available = false
    installer.info = release('2.22.4')
    await updates.check()
    expect(updates.state.phase).toBe('current')
  })

  it('treats a repository with no published releases differently from a failed request', async () => {
    installer.checkForUpdates
      .mockRejectedValueOnce({ code: 'ERR_UPDATER_NO_PUBLISHED_VERSIONS' })
      .mockRejectedValueOnce(
        Object.assign(new Error('GitHub returned 404'), {
          code: 'ERR_UPDATER_LATEST_VERSION_NOT_FOUND'
        })
      )
      .mockRejectedValueOnce(
        Object.assign(new Error('GitHub returned 503'), {
          code: 'ERR_UPDATER_LATEST_VERSION_NOT_FOUND'
        })
      )
    updates.start(true)
    await updates.check()
    expect(updates.state.phase).toBe('current')
    await updates.check()
    expect(updates.state.phase).toBe('current')
    await updates.check()
    expect(updates.state.phase).toBe('error')
    expect(installer.downloadUpdate).not.toHaveBeenCalled()
  })

  it('recognizes the empty GitHub Atom feed without suppressing malformed XML', async () => {
    // In electron-updater 6.8.11 the Atom parser looks for the first entry
    // before checking the latest release. An empty feed fails at that step.
    const missing = (message: string) =>
      Object.assign(new Error(message), { code: 'ERR_XML_MISSED_ELEMENT' })
    installer.checkForUpdates
      .mockRejectedValueOnce(missing('No published versions on GitHub'))
      .mockRejectedValueOnce(missing('No element "link"'))
    updates.start(true)
    await updates.check()
    expect(updates.state.phase).toBe('current')
    await updates.check()
    expect(updates.state.phase).toBe('error')
    expect(installer.downloadUpdate).not.toHaveBeenCalled()
  })

  it('stops periodic checks and removes progress handlers on close', async () => {
    installer.available = false
    installer.info = release('2.22.4')
    updates.start(true)
    await updates.check()
    updates.close()
    const count = installer.checkForUpdates.mock.calls.length
    changed.mockClear()
    installer.emit('download-progress', { percent: 87 })
    installer.complete()
    await jest.advanceTimersByTimeAsync(24 * 60 * 60 * 1000)
    expect(changed).not.toHaveBeenCalled()
    expect(installer.checkForUpdates).toHaveBeenCalledTimes(count)
    expect(installer.listenerCount('download-progress')).toBe(0)
    expect(installer.listenerCount('update-downloaded')).toBe(0)
    expect(installer.quitAndInstall).not.toHaveBeenCalled()
  })
})
