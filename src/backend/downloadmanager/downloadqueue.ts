import { libraryManagerMap } from 'backend/storeManagers'
import { TypeCheckedStoreBackend } from './../electron_store'
import { logError, logInfo, LogPrefix, logWarning } from 'backend/logger'
import { getFileSize, removeFolder, sendGameStatusUpdate } from '../utils'
import { DMQueueElement, DMStatus, DownloadManagerState } from 'common/types'
import { installQueueElement, updateQueueElement } from './utils'
import { sendFrontendMessage } from '../ipc'
import { callAbortController } from 'backend/utils/aborthandler/aborthandler'
import { notify } from '../dialog/dialog'
import { t } from 'i18next'
import { createRedistDMQueueElement } from 'backend/storeManagers/gog/redist'
import { existsSync } from 'fs'
import { gogRedistPath } from 'backend/storeManagers/gog/constants'
import { onConnectivityChange } from 'backend/online_monitor'
import { isUpdateRestarting } from 'backend/updates/restart'
import {
  installLanguage,
  jobKey,
  prioritizeJob,
  runnableJobs
} from 'backend/providers/officialScheduler'

const downloadManager = new TypeCheckedStoreBackend('downloadManager', {
  cwd: 'store',
  name: 'download-manager'
})

/*
#### Private ####
*/

let queueState: DownloadManagerState = 'idle'
let autoPaused = false
let downloadLimit = 1
let initialized = false
let preparing = 0
const active = new Map<string, DMQueueElement>()
const stopping = new Set<DMQueueElement>()
const listeners = new Set<() => void>()

onConnectivityChange((status) => {
  if (status === 'offline' && isRunning()) {
    logInfo('System offline, auto-pausing downloads', LogPrefix.DownloadManager)
    autoPaused = true
    active.forEach(stopDownload)
    initQueue()
  } else if (status === 'online' && autoPaused) {
    logInfo('System online, auto-resuming downloads', LogPrefix.DownloadManager)
    autoPaused = false
    initQueue()
  }
})

function isRunning(): boolean {
  return queueState === 'running'
}

// The displayed state can be paused before the helper has finished stopping.
// Include preparation and queued work that can start automatically on resume.
export function hasActiveTransfers(): boolean {
  return (
    preparing > 0 ||
    active.size > 0 ||
    downloadManager.get('queue', []).some((entry) => entry.status !== 'paused')
  )
}

function addToFinished(element: DMQueueElement, status: DMStatus) {
  const elements = downloadManager.get('finished', [])

  const elementIndex = elements.findIndex(
    (el) => jobKey(el) === jobKey(element)
  )

  if (elementIndex >= 0) {
    elements[elementIndex] = { ...element, status: status ?? 'abort' }
  } else {
    elements.push({ ...element, status })
  }

  downloadManager.set('finished', elements)
  logInfo(
    [element.params.appName, 'added to download manager finished.'],
    LogPrefix.DownloadManager
  )
}

function publish(elements: DMQueueElement[]) {
  queueState =
    autoPaused ||
    (elements.length && elements.every((job) => job.status === 'paused'))
      ? 'paused'
      : active.size
        ? 'running'
        : 'idle'
  sendFrontendMessage('changedDMQueueInformation', elements, queueState)
  listeners.forEach((listener) => listener())
}

async function run(element: DMQueueElement) {
  const key = jobKey(element)
  let status: DMStatus = 'error'
  try {
    const result =
      element.type === 'install'
        ? await installQueueElement(element.params)
        : await updateQueueElement(element.params)
    status = result.status
  } catch (error) {
    logError(['Unable to process download', error], LogPrefix.DownloadManager)
  }

  const wasStopped = stopping.delete(element)
  active.delete(key)
  const queued = downloadManager
    .get('queue', [])
    .find(
      (job) =>
        jobKey(job) === key && job.addToQueueTime === element.addToQueueTime
    )
  if (queued) {
    element.endTime = Date.now()
    const paused = wasStopped && status !== 'done'
    if (!paused) {
      addToFinished(element, status)
      removeFromQueue(element.params.appName, element.params.runner)
    }
    processNotification(element, paused ? 'abort' : status, paused)
  }
  initQueue()
}

/*
#### Public ####
*/

function initQueue() {
  if (isUpdateRestarting()) return
  initialized = true
  const elements = downloadManager.get('queue', [])
  const jobs = autoPaused
    ? []
    : runnableJobs(elements, active.values(), downloadLimit)
  for (const element of jobs) {
    element.startTime = Date.now()
    active.set(jobKey(element), element)
  }
  if (jobs.length) downloadManager.set('queue', elements)
  publish(elements)
  for (const element of jobs) void run(element)
}

export function setDownloadLimit(limit: number) {
  const next = Number.isInteger(limit) ? Math.min(6, Math.max(1, limit)) : 1
  if (next === downloadLimit) return
  downloadLimit = next
  if (initialized) initQueue()
}

export function onQueueChange(listener: () => void) {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

export function isJobRunning(element: DMQueueElement) {
  const job = active.get(jobKey(element))
  return !!job && !stopping.has(job)
}

function skipSubmission(cancelled?: () => boolean) {
  if (cancelled?.()) return true
  if (!isUpdateRestarting()) return false
  // An observed install needs a terminal result or its progress stream waits
  // forever. Background store checks enqueue without observing the promise.
  if (cancelled) throw new Error('Ember is restarting for an update.')
  return true
}

async function addToQueue(element: DMQueueElement, cancelled?: () => boolean) {
  if (skipSubmission(cancelled)) return
  preparing++
  try {
    await prepareDownload(element, cancelled)
  } finally {
    preparing--
  }
}

async function prepareDownload(
  element: DMQueueElement,
  cancelled?: () => boolean
) {
  if (!element) {
    logError(
      'Can not add undefined element to queue!',
      LogPrefix.DownloadManager
    )
    return
  }

  sendGameStatusUpdate({
    appName: element.params.appName,
    runner: element.params.runner,
    folder: element.params.path,
    status: 'queued'
  })

  const key = jobKey(element)
  let redist: DMQueueElement | undefined
  const gameInfo = libraryManagerMap[element.params.runner].getGameInfo(
    element.params.appName
  )
  if (!gameInfo?.isEAManaged && !gameInfo?.isUbisoftManaged) {
    const installInfo = await libraryManagerMap[
      element.params.runner
    ].getInstallInfo(element.params.appName, element.params.platformToInstall, {
      branch: element.params.branch,
      build: element.params.build
    })

    if (element.params.runner === 'gog' && element.type === 'install') {
      const metadata = installInfo?.manifest
      const languages =
        metadata && 'languages' in metadata ? metadata.languages : []
      element.params.installLanguage = installLanguage(
        languages,
        element.params.installLanguage
      )
    }
    element.params.size = installInfo?.manifest?.download_size
      ? getFileSize(installInfo?.manifest?.download_size)
      : '?? MB'

    if (
      element.params.runner === 'gog' &&
      element.params.platformToInstall.toLowerCase() === 'windows' &&
      installInfo &&
      installInfo.manifest &&
      'dependencies' in installInfo.manifest
    ) {
      const newDependencies = installInfo.manifest.dependencies || []
      if (newDependencies?.length || !existsSync(gogRedistPath)) {
        // create redist element
        redist = createRedistDMQueueElement()
        redist.params.dependencies = newDependencies
      }
    }
  } else {
    element.params.size = '?? MB'
  }

  if (skipSubmission(cancelled)) return
  // Other jobs may have changed the queue while metadata was in flight.
  const elements = downloadManager.get('queue', [])
  if (elements.some((job) => jobKey(job) === key)) return
  if (redist) elements.push(redist)
  elements.push(element)
  downloadManager.set('queue', elements)
  logInfo(
    [element.params.gameInfo.title, ' was added to the download queue.'],
    LogPrefix.DownloadManager
  )
  initQueue()
}

function removeFromQueue(
  appName: string,
  runner?: DMQueueElement['params']['runner']
) {
  if (appName && downloadManager.has('queue')) {
    const elements = downloadManager.get('queue', [])
    const index = elements.findIndex(
      (job) =>
        job.params.appName === appName &&
        (!runner || job.params.runner === runner)
    )
    if (index !== -1) {
      elements.splice(index, 1)
      downloadManager.set('queue', elements)
    }

    sendGameStatusUpdate({
      appName,
      runner,
      status: 'done'
    })

    logInfo(
      [appName, 'removed from download manager.'],
      LogPrefix.DownloadManager
    )

    publish(elements)
  }
}

function getQueueInformation() {
  const elements = downloadManager.get('queue', [])
  const finished = downloadManager.get('finished', [])

  return { elements, finished, state: queueState }
}

export function controlQueueElement(
  key: string,
  action: 'pause' | 'resume' | 'cancel' | 'prioritize'
) {
  if (isUpdateRestarting()) return
  const elements = downloadManager.get('queue', [])
  const element = elements.find((job) => jobKey(job) === key)
  if (!element) throw new Error('Download no longer available.')
  const running = active.get(key)
  switch (action) {
    case 'pause':
      element.status = 'paused'
      if (running) stopDownload(running)
      break
    case 'resume':
      delete element.status
      break
    case 'cancel':
      if (running) stopDownload(running)
      element.endTime = Date.now()
      addToFinished(element, 'abort')
      removeFromQueue(element.params.appName, element.params.runner)
      initQueue()
      return
    case 'prioritize':
      prioritizeJob(elements, element)
      break
  }
  downloadManager.set('queue', elements)
  initQueue()
}

function cancelCurrentDownload({ removeDownloaded = false }) {
  const currentElement =
    active.values().next().value ?? downloadManager.get('queue', [])[0]
  if (currentElement) {
    if (Array.isArray(currentElement.params.installDlcs)) {
      const dlcsToRemove = currentElement.params.installDlcs
      for (const dlc of dlcsToRemove) {
        removeFromQueue(dlc, currentElement.params.runner)
      }
    }
    controlQueueElement(jobKey(currentElement), 'cancel')

    if (removeDownloaded) {
      const { appName, runner } = currentElement.params
      const { folder_name } = libraryManagerMap[runner]
        .getGame(appName)
        .getGameInfo()
      if (folder_name) {
        removeFolder(currentElement.params.path, folder_name)
      }
    }
  }
}

function pauseCurrentDownload() {
  const elements = downloadManager.get('queue', [])
  for (const element of elements) element.status = 'paused'
  downloadManager.set('queue', elements)
  active.forEach(stopDownload)
  initQueue()
}

function resumeCurrentDownload() {
  if (isUpdateRestarting()) return
  const elements = downloadManager.get('queue', [])
  for (const element of elements) delete element.status
  downloadManager.set('queue', elements)
  initQueue()
}

function stopDownload(element: DMQueueElement) {
  if (stopping.has(element)) return
  stopping.add(element)
  const { appName, runner } = element.params
  callAbortController(appName)
  void libraryManagerMap[runner].getGame(appName).stop(false)
}

// notify the user based on the status of the element and the status of the queue
function processNotification(
  element: DMQueueElement,
  status: DMStatus,
  paused: boolean
) {
  const action = element.type === 'install' ? 'Installation' : 'Update'
  if (
    element.params.runner === 'gog' &&
    element.params.appName === 'gog-redist'
  ) {
    return
  }
  const { title } = libraryManagerMap[element.params.runner]
    .getGame(element.params.appName)
    .getGameInfo()

  if (status === 'abort') {
    if (paused) {
      logWarning(
        [action, 'of', element.params.appName, 'paused!'],
        LogPrefix.DownloadManager
      )
      // i18next.t('notify.update.paused', 'Update Paused')
      // i18next.t('notify.install.paused', 'Installation Paused')
      notify({ title, body: t(`notify.${element.type}.paused`) })
    } else {
      logWarning(
        [action, 'of', element.params.appName, 'aborted!'],
        LogPrefix.DownloadManager
      )
      // i18next.t('notify.update.canceled', 'Update Canceled')
      // i18next.t('notify.install.canceled', 'Installation Canceled')
      notify({ title, body: t(`notify.${element.type}.canceled`) })
    }
  } else if (status === 'error') {
    logWarning(
      [action, 'of', element.params.appName, 'failed!'],
      LogPrefix.DownloadManager
    )
    // i18next.t('notify.update.failed', 'Update Failed')
    // i18next.t('notify.install.failed', 'Installation Failed')
    notify({ title, body: t(`notify.${element.type}.failed`) })
  } else if (status === 'done') {
    // i18next.t('notify.update.finished', 'Update Finished')
    // i18next.t('notify.install.finished', 'Installation Finished')
    notify({
      title,
      body: t(`notify.${element.type}.finished`)
    })

    logInfo(
      ['Finished', action, 'of', element.params.appName],
      LogPrefix.DownloadManager
    )
  }
}

export {
  initQueue,
  addToQueue,
  removeFromQueue,
  getQueueInformation,
  cancelCurrentDownload,
  pauseCurrentDownload,
  resumeCurrentDownload,
  isRunning
}
