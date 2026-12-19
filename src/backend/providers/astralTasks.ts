import type { DownloadState, DownloadTask, ProviderId } from 'common/types/ember'

/**
 * Task board for the AstralGames provider. Its downloads do not pass through
 * Heroic's download queue (there is no runner binary to shell out to), but the
 * Ember UI reads one task list, so these records are merged with the managed
 * queue by officialQueue.listTasks().
 */

export interface TaskPatch {
  state?: DownloadState
  bytesDone?: number
  bytesTotal?: number
  speedBps?: number
  etaSeconds?: number
  error?: string
  logLine?: string
  startedAt?: number
  finishedAt?: number
}

export interface TaskControl {
  pause?: () => void
  resume?: () => void
  cancel?: () => void
}

const tasks = new Map<string, DownloadTask>()
const controls = new Map<string, TaskControl>()
const listeners = new Set<() => void>()

export function astralTaskId(gameId: string): string {
  return 'astral:' + gameId
}

export function notifyAstralTasks() {
  for (const listener of [...listeners]) listener()
}

export function subscribeAstralTasks(listener: () => void) {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

export function listAstralTasks(): DownloadTask[] {
  return [...tasks.values()]
}

export function getAstralTask(gameId: string): DownloadTask | undefined {
  return tasks.get(astralTaskId(gameId))
}

/** Starting a fresh install replaces whatever record sat at this id. */
export function beginAstralTask(
  gameId: string,
  bytesTotal: number
): DownloadTask {
  const task: DownloadTask = {
    id: astralTaskId(gameId),
    gameId,
    provider: 'astral' as ProviderId,
    state: 'queued',
    bytesDone: 0,
    bytesTotal,
    speedBps: 0,
    queuePosition: 1,
    startedAt: Date.now(),
    log: []
  }
  tasks.set(task.id, task)
  notifyAstralTasks()
  return task
}

const LOG_LIMIT = 200

export function updateAstralTask(gameId: string, patch: TaskPatch) {
  const task = tasks.get(astralTaskId(gameId))
  if (!task) return
  if (patch.state !== undefined) task.state = patch.state
  if (patch.bytesDone !== undefined) task.bytesDone = patch.bytesDone
  if (patch.bytesTotal !== undefined) task.bytesTotal = patch.bytesTotal
  if (patch.speedBps !== undefined) task.speedBps = patch.speedBps
  if (patch.etaSeconds !== undefined) task.etaSeconds = patch.etaSeconds
  if (patch.error !== undefined) task.error = patch.error
  if (patch.startedAt !== undefined) task.startedAt = patch.startedAt
  if (patch.finishedAt !== undefined) task.finishedAt = patch.finishedAt
  if (patch.logLine) {
    const log = task.log ?? (task.log = [])
    log.push(patch.logLine)
    if (log.length > LOG_LIMIT) log.splice(0, log.length - LOG_LIMIT)
  }
  notifyAstralTasks()
}

export function clearAstralTask(gameId: string) {
  tasks.delete(astralTaskId(gameId))
  controls.delete(gameId)
  notifyAstralTasks()
}

export function registerAstralControl(gameId: string, control: TaskControl) {
  controls.set(gameId, control)
}

export function unregisterAstralControl(gameId: string) {
  controls.delete(gameId)
}

export function controlAstralTask(
  id: string,
  action: 'pause' | 'resume' | 'cancel' | 'prioritize'
): Promise<void> {
  const gameId = id.slice('astral:'.length)
  const control = controls.get(gameId)
  if (!control) {
    // An old record whose process is gone cannot be acted on any more.
    if (action === 'cancel' || action === 'pause') {
      const task = tasks.get(id)
      if (task && ['complete', 'error', 'cancelled'].includes(task.state))
        return Promise.resolve()
    }
    return Promise.resolve()
  }
  if (action === 'pause') control.pause?.()
  else if (action === 'resume') control.resume?.()
  else if (action === 'cancel') control.cancel?.()
  else updateAstralTask(gameId, { logLine: 'Already at the top of the queue.' })
  notifyAstralTasks()
  return Promise.resolve()
}
