import { app } from 'electron'
import type { AppUpdater, UpdateDownloadedEvent } from 'electron-updater'
import { gt } from 'semver'
import type { AppUpdateState } from 'common/types/ember'
import { getInstaller, isValidArtifact, recheckDownload } from './installer'
import { setUpdateRestarting } from './restart'

const interval = 6 * 60 * 60 * 1000
const retry = 30 * 60 * 1000
const blocked =
  'Close running games and finish or pause downloads before restarting.'
const failed = 'Could not verify or install the update. Check again to retry.'

/** The main process owns the release feed, path, availability and installation.
 * Renderers can request a check or accept an already downloaded update. */
export class AppUpdates {
  state: AppUpdateState = { phase: 'idle' }
  private installer?: AppUpdater
  private downloaded?: UpdateDownloadedEvent
  private online = false
  private closed = false
  private timer?: NodeJS.Timeout
  private checking?: Promise<string | undefined>
  private verifying = false

  constructor(
    private readonly changed: () => void,
    private readonly busy: () => boolean
  ) {}

  start(online: boolean) {
    this.setOnline(online)
  }

  setOnline(online: boolean) {
    if (this.closed || online === this.online) return
    this.online = online
    this.schedule(15_000)
  }

  private schedule(delay: number) {
    clearTimeout(this.timer)
    if (
      !this.online ||
      this.closed ||
      this.downloaded ||
      this.state.phase === 'unsupported'
    )
      return
    this.timer = setTimeout(() => void this.check(), delay)
    this.timer.unref()
  }

  private update(state: AppUpdateState) {
    if (this.closed) return
    this.state = state
    this.changed()
  }

  private progress = ({ percent }: { percent: number }) => {
    if (this.state.phase !== 'downloading' || !Number.isFinite(percent)) return
    const next = Math.max(0, Math.min(Math.floor(percent), 100))
    if (next !== this.state.percent)
      this.update({ ...this.state, percent: next })
  }

  private complete = (event: UpdateDownloadedEvent) => {
    // electron-updater emits this only after its file integrity checks succeed.
    if (
      this.closed ||
      this.state.phase !== 'downloading' ||
      event.version !== this.state.version
    ) {
      if (this.installer) this.installer.autoInstallOnAppQuit = false
      return
    }
    this.downloaded = event
    this.update({
      phase: 'ready',
      version: event.version,
      checkedAt: this.state.checkedAt
    })
  }

  private installError = () => {
    // Check and download errors reject their promises. Installation errors
    // arrive on this event because quitAndInstall is synchronous.
    if (this.state.phase !== 'installing') return
    setUpdateRestarting(false)
    this.invalidate()
    this.schedule(retry)
  }

  private invalidate() {
    if (this.installer) this.installer.autoInstallOnAppQuit = false
    this.downloaded = undefined
    this.update({ phase: 'error', message: failed })
  }

  private async initialize() {
    if (this.installer) return this.installer
    const installer = await getInstaller()
    if (!installer || this.closed) return
    installer.autoDownload = false
    installer.autoRunAppAfterInstall = false
    installer.autoInstallOnAppQuit = true
    installer.disableDifferentialDownload = true
    installer.logger = null
    installer.on('download-progress', this.progress)
    installer.on('update-downloaded', this.complete)
    installer.on('error', this.installError)
    this.installer = installer
    return installer
  }

  async check(): Promise<string | undefined> {
    if (this.closed || this.downloaded || this.state.phase === 'unsupported')
      return
    if (!this.online) return 'Connect to the internet to check for updates.'
    if (this.checking) return this.checking
    clearTimeout(this.timer)
    this.checking = this.run().finally(() => {
      this.checking = undefined
      this.schedule(this.state.phase === 'error' ? retry : interval)
    })
    return this.checking
  }

  private async run(): Promise<string | undefined> {
    this.update({ phase: 'checking' })
    try {
      const installer = await this.initialize()
      if (this.closed) return
      if (!installer) {
        this.update({
          phase: 'unsupported',
          message:
            'Automatic updates require an installed Windows x64 copy or a writable Linux x64 AppImage.'
        })
        return
      }
      if (!this.online) {
        this.update({ phase: 'idle' })
        return
      }
      const result = await installer.checkForUpdates()
      if (this.closed) return
      if (!result) throw new Error('No update response')
      const checkedAt = Date.now()
      if (!result.isUpdateAvailable) {
        this.update({ phase: 'current', checkedAt })
        return
      }
      const { updateInfo } = result
      if (
        !isValidArtifact(updateInfo) ||
        !gt(updateInfo.version, app.getVersion())
      ) {
        throw new Error('Invalid release')
      }
      if (!this.online) {
        this.update({ phase: 'idle' })
        return
      }
      installer.autoInstallOnAppQuit = true
      this.update({
        phase: 'downloading',
        version: updateInfo.version,
        checkedAt
      })
      await installer.downloadUpdate(result.cancellationToken)
      if (!this.closed && !this.downloaded) this.invalidate()
    } catch (error) {
      if (this.closed || this.downloaded) return
      const code = (error as NodeJS.ErrnoException)?.code
      if (
        code === 'ERR_UPDATER_NO_PUBLISHED_VERSIONS' ||
        (code === 'ERR_XML_MISSED_ELEMENT' &&
          error instanceof Error &&
          error.message === 'No published versions on GitHub') ||
        (code === 'ERR_UPDATER_LATEST_VERSION_NOT_FOUND' &&
          error instanceof Error &&
          /\b404\b/.test(error.message))
      ) {
        this.update({ phase: 'current', checkedAt: Date.now() })
        return
      }
      this.update({
        phase: 'error',
        message:
          'Could not check or download a verified Ember update. Try again later.'
      })
    }
    return undefined
  }

  async restart(): Promise<string | undefined> {
    const { installer, downloaded } = this
    if (
      this.closed ||
      this.verifying ||
      this.state.phase !== 'ready' ||
      !installer ||
      !downloaded
    )
      return
    if (this.busy()) return blocked
    this.verifying = true
    try {
      const verified = await recheckDownload(installer, downloaded)
      if (this.closed) return
      if (!verified) {
        this.invalidate()
        this.schedule(retry)
        return failed
      }
      // Work could have started while reading the download. No awaits between
      // this guard and the handoff to the native installer.
      if (this.busy()) return blocked
      setUpdateRestarting(true)
      this.update({ ...this.state, phase: 'installing' })
      installer.quitAndInstall(true, true)
      return undefined
    } catch {
      setUpdateRestarting(false)
      this.invalidate()
      this.schedule(retry)
      return failed
    } finally {
      this.verifying = false
    }
  }

  close() {
    if (this.closed) return
    this.closed = true
    clearTimeout(this.timer)
    const installer = this.installer
    if (!installer) return
    // Preserve the updater's own quit hook for a verified pending update.
    installer.autoInstallOnAppQuit = !!this.downloaded && !this.verifying
    installer.removeListener('download-progress', this.progress)
    installer.removeListener('update-downloaded', this.complete)
    installer.removeListener('error', this.installError)
  }
}
