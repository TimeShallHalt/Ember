import type { AppUpdateState, DatabaseUpdateState } from 'common/types/ember'

const delay = (ms: number) =>
  new Promise<void>((resolve) => setTimeout(resolve, ms))

/** In-memory progress only. The preview never invokes the desktop updater,
 * downloads a file or restarts a process. */
export function mockUpdates(
  notify: () => void,
  lookup: boolean,
  initial: string | null
) {
  const release = '2.22.5'
  let version = '2.22.4'
  let appUpdate: AppUpdateState =
    initial === 'ready'
      ? { phase: 'ready', version: release, checkedAt: Date.now() }
      : initial === 'error'
        ? { phase: 'error', message: 'The update check failed. Try again.' }
        : { phase: 'idle' }
  let databaseUpdate: DatabaseUpdateState = {
    phase: lookup ? 'idle' : 'disabled',
    count: 55160
  }
  let revision = 0

  function setApp(value: AppUpdateState) {
    appUpdate = value
    notify()
  }
  return {
    get version() {
      return version
    },
    snapshot: () => ({ appUpdate, databaseUpdate }),
    async check(): Promise<undefined> {
      if (!['idle', 'current', 'error'].includes(appUpdate.phase)) return
      setApp({ phase: 'checking' })
      await delay(450)
      const checkedAt = Date.now()
      if (version === release) {
        setApp({ phase: 'current', checkedAt })
        return
      }
      for (const percent of [5, 25, 50, 75, 95]) {
        setApp({ phase: 'downloading', version: release, checkedAt, percent })
        await delay(400)
      }
      setApp({ phase: 'ready', version: release, checkedAt })
    },
    async restart(busy: boolean) {
      if (appUpdate.phase !== 'ready') return undefined
      if (busy)
        return 'Close running games and finish downloads before restarting.'
      setApp({ ...appUpdate, phase: 'installing' })
      await delay(550)
      version = release
      setApp({ phase: 'current', checkedAt: Date.now() })
      return 'Restart simulated in this preview.'
    },
    // A preference change cancels any in-flight refresh. A later opt-in
    // cannot accidentally revive the cancelled result.
    enableDatabase(enabled: boolean) {
      if (enabled === (databaseUpdate.phase !== 'disabled')) return
      revision++
      databaseUpdate = {
        ...databaseUpdate,
        phase: enabled ? 'idle' : 'disabled'
      }
    },
    async refreshDatabase(): Promise<undefined> {
      if (!['idle', 'current', 'error'].includes(databaseUpdate.phase)) return
      const request = ++revision
      for (const phase of ['checking', 'downloading'] as const) {
        databaseUpdate = { ...databaseUpdate, phase }
        notify()
        await delay(500)
        if (request !== revision) return
      }
      const checkedAt = Date.now()
      databaseUpdate = {
        phase: 'current',
        count: 55162,
        checkedAt,
        updatedAt: databaseUpdate.updatedAt ?? checkedAt
      }
      notify()
    }
  }
}
