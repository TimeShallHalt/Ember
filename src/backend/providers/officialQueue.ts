import { statfs } from 'node:fs/promises'
import { dirname } from 'node:path'
import { pathIsLocal } from './nativeValidation'
import { backendEvents } from 'backend/backend_events'
import {
  addToQueue,
  controlQueueElement,
  getQueueInformation,
  isJobRunning,
  onQueueChange
} from 'backend/downloadmanager/downloadqueue'
import type { DMQueueElement, GameInfo, GameStatus, Runner } from 'common/types'
import type {
  DownloadTask,
  DownloadState,
  ProviderId
} from 'common/types/ember'
import { bytes } from './officialData'
import { jobKey } from './officialScheduler'
import {
  controlAstralTask,
  listAstralTasks,
  subscribeAstralTasks
} from './astralTasks'
import type { InstallEvent } from './types'

export {
  hasActiveTransfers,
  setDownloadLimit
} from 'backend/downloadmanager/downloadqueue'

const providers: Partial<Record<Runner, ProviderId>> = {
  legendary: 'epic',
  gog: 'gog',
  nile: 'amazon'
}
const failed = 'Install failed. Check your connection and try again.'
const listeners = new Set<() => void>()
const pending = new Map<string, DownloadTask>()
const progress = new Map<string, NonNullable<GameStatus['progress']>>()
const lines = new Map<string, string[]>()
const watching = new Set<string>()
let unsubscribe: (() => void) | undefined

function announce() {
  for (const listener of listeners) listener()
}

function record(key: string, line: string) {
  const log = lines.get(key) ?? []
  if (log.at(-1) !== line) lines.set(key, [...log.slice(-7), line])
}

function onProgress({ appName, runner, progress: value }: GameStatus) {
  if (!runner || !value) return
  const key = runner + ':' + appName
  progress.set(key, value)
  record(key, [value.percent + '%', value.bytes, value.eta].join(' · '))
  announce()
}

function onChange() {
  const { elements } = getQueueInformation()
  const names = new Set(elements.map((job) => job.params.appName))
  for (const id of watching) {
    if (names.has(id)) continue
    watching.delete(id)
    backendEvents.off(`progressUpdate-${id}`, onProgress)
  }
  for (const id of names) {
    if (watching.has(id)) continue
    watching.add(id)
    backendEvents.on(`progressUpdate-${id}`, onProgress)
  }
  for (const job of elements) pending.delete(jobKey(job))
  announce()
}

export function subscribeTasks(listener: () => void) {
  if (!unsubscribe) {
    unsubscribe = onQueueChange(onChange)
    onChange()
  }
  listeners.add(listener)
  const unsubscribeAstral = subscribeAstralTasks(listener)
  return () => {
    unsubscribeAstral()
    listeners.delete(listener)
    if (listeners.size) return
    unsubscribe?.()
    unsubscribe = undefined
    for (const id of watching)
      backendEvents.off(`progressUpdate-${id}`, onProgress)
    watching.clear()
  }
}

const space = new Map<string, { checked: number; free?: number }>()

async function freeSpace(folder: string) {
  for (;;) {
    const stats = await statfs(folder).catch(() => undefined)
    if (stats) return stats.bavail * stats.bsize
    const parent = dirname(folder)
    if (parent === folder) return undefined
    folder = parent
  }
}

function diskFree(folder: string, refresh: boolean) {
  if (!pathIsLocal(folder)) return
  const previous = space.get(folder)
  if (refresh && (!previous || Date.now() - previous.checked > 15000)) {
    const current = { checked: Date.now(), free: previous?.free }
    space.set(folder, current)
    void freeSpace(folder).then((value) => {
      if (current.free === value) return
      current.free = value
      announce()
    })
  }
  return previous?.free
}

function asTask(
  job: DMQueueElement,
  queuePosition: number,
  state: DownloadState
): DownloadTask | undefined {
  const provider = providers[job.params.runner]
  if (!provider || job.params.appName === 'gog-redist') return
  const id = jobKey(job)
  const value = progress.get(id)
  const measured = bytes(value?.bytes) ?? 0
  const percent = Math.min(100, Math.max(0, Number(value?.percent) || 0))
  const bytesTotal =
    bytes(job.params.size) ??
    (percent ? Math.round((measured * 100) / percent) : 0)
  const bytesDone =
    state === 'complete'
      ? bytesTotal
      : percent && bytesTotal
        ? Math.round((bytesTotal * percent) / 100)
        : measured
  const downloading = state === 'downloading'
  const etaSeconds = value?.eta
    ?.split(':')
    .reduce((total, part) => total * 60 + Number(part), 0)
  return {
    id,
    provider,
    gameId: job.params.appName,
    state,
    queuePosition,
    startedAt: job.startTime || undefined,
    finishedAt: job.endTime || undefined,
    diskFreeBytes: diskFree(job.params.path, !job.endTime),
    bytesDone,
    bytesTotal,
    speedBps: downloading ? Math.round((value?.downSpeed || 0) * 1024 ** 2) : 0,
    etaSeconds:
      downloading && Number.isFinite(etaSeconds) ? etaSeconds : undefined,
    error: state === 'error' ? failed : undefined,
    updating: job.type === 'update',
    log: lines.get(id)
  }
}

export function listTasks() {
  const { elements, finished, state } = getQueueInformation()
  const tasks = new Map<string, DownloadTask>()
  for (const job of elements) {
    const phase =
      state === 'paused' || job.status === 'paused'
        ? 'paused'
        : isJobRunning(job)
          ? 'downloading'
          : 'queued'
    const task = asTask(job, tasks.size + 1, phase)
    if (task) tasks.set(task.id, task)
  }
  for (const task of pending.values()) {
    if (!tasks.has(task.id))
      tasks.set(task.id, { ...task, queuePosition: tasks.size + 1 })
  }
  for (const job of finished.sort((a, b) => b.endTime - a.endTime)) {
    const phase =
      job.status === 'done'
        ? 'complete'
        : job.status === 'error'
          ? 'error'
          : 'cancelled'
    const task = asTask(job, tasks.size + 1, phase)
    if (task && !tasks.has(task.id)) tasks.set(task.id, task)
  }
  const astral = listAstralTasks()
  return [
    ...tasks.values(),
    ...astral.map((task, index) => ({
      ...task,
      queuePosition: tasks.size + index + 1
    }))
  ]
}

export function controlTask(
  id: string,
  action: 'pause' | 'resume' | 'cancel' | 'prioritize'
): Promise<void> {
  if (id.startsWith('astral:')) return controlAstralTask(id, action)
  const preparing = pending.get(id)
  if (preparing && action === 'cancel') {
    preparing.state = 'cancelled'
    announce()
  } else {
    controlQueueElement(id, action)
  }
  return Promise.resolve()
}

/** Subscribe before queuing, so even an immediate local completion is observable. */
export async function* queueInstall(
  job: DMQueueElement,
  reload: () => GameInfo | undefined
): AsyncGenerator<InstallEvent> {
  const id = jobKey(job)
  progress.delete(id)
  lines.delete(id)
  const preparing = asTask(job, 0, 'preparing')
  if (!preparing) throw new Error('Unsupported installation.')
  let dirty = true
  let wake: (() => void) | undefined
  const stop = subscribeTasks(() => {
    dirty = true
    wake?.()
  })
  try {
    pending.set(id, preparing)
    announce()
    yield { type: 'phase', phase: 'preparing' }
    try {
      await addToQueue(job, () => preparing.state === 'cancelled')
    } catch {
      if (preparing.state !== 'cancelled') {
        preparing.state = 'error'
        preparing.error = failed
        announce()
      }
    }

    let phase: DownloadState | undefined
    while (true) {
      if (!dirty)
        await new Promise<void>((resolve) => {
          wake = resolve
        })
      dirty = false
      wake = undefined
      const task = listTasks().find((candidate) => candidate.id === id)
      if (!task || task.state === 'cancelled') {
        yield { type: 'phase', phase: 'cancelled' }
        return
      }
      if (task.state === 'error') {
        yield { type: 'error', message: failed, retryable: true }
        return
      }
      if (task.state === 'complete') {
        const info = reload()
        yield {
          type: 'done',
          installPath: info?.install.install_path ?? job.params.path,
          executable: info?.install.executable
        }
        return
      }
      if (task.state !== phase) {
        phase = task.state
        record(id, phase)
        yield { type: 'phase', phase }
      }
      if (task.state === 'downloading') {
        const { bytesDone, bytesTotal, speedBps } = task
        yield { type: 'progress', bytesDone, bytesTotal, speedBps }
      }
    }
  } finally {
    stop()
  }
}
