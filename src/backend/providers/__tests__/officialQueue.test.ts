import type {
  DMQueueElement,
  DMStatus,
  InstallParams,
  Runner
} from 'common/types'
import { backendEvents } from 'backend/backend_events'
import {
  addToQueue,
  getQueueInformation,
  hasActiveTransfers,
  initQueue,
  resumeCurrentDownload
} from 'backend/downloadmanager/downloadqueue'
import { setUpdateRestarting } from 'backend/updates/restart'
import {
  controlTask,
  listTasks,
  queueInstall,
  setDownloadLimit
} from '../officialQueue'
import { jobKey, prioritizeJob, runnableJobs } from '../officialScheduler'
import type { InstallEvent } from '../types'

type Complete = (result: { status: DMStatus }) => void
const mockActive = new Map<string, Complete>()
const mockQueue = new Map<string, DMQueueElement[]>()

jest.mock('backend/electron_store', () => ({
  TypeCheckedStoreBackend: class {
    get(key: string, initial: DMQueueElement[]) {
      return structuredClone(mockQueue.get(key) ?? initial)
    }
    set(key: string, items: DMQueueElement[]) {
      mockQueue.set(key, structuredClone(items))
    }
    has(key: string) {
      return mockQueue.has(key)
    }
  }
}))
jest.mock('backend/storeManagers', () => {
  const manager = {
    getGameInfo: () => ({}),
    getInstallInfo: () =>
      Promise.resolve({ manifest: { download_size: 10 * 1024 ** 2 } }),
    getGame: () => ({
      getGameInfo: () => ({ title: 'Game' }),
      stop: () => Promise.resolve()
    })
  }
  return {
    libraryManagerMap: { legendary: manager, gog: manager, nile: manager }
  }
})
jest.mock('backend/logger', () => ({
  logError: jest.fn(),
  logInfo: jest.fn(),
  logWarning: jest.fn(),
  LogPrefix: {}
}))
jest.mock('backend/utils', () => ({
  sendGameStatusUpdate: jest.fn(),
  getFileSize: () => '10 MiB'
}))
jest.mock('backend/downloadmanager/utils', () => {
  function install(params: InstallParams) {
    return new Promise<{ status: DMStatus }>((resolve) =>
      mockActive.set(params.appName, resolve)
    )
  }
  return { installQueueElement: install, updateQueueElement: install }
})
jest.mock('backend/ipc', () => ({ sendFrontendMessage: jest.fn() }))
jest.mock('backend/utils/aborthandler/aborthandler', () => ({
  callAbortController: (id: string) => mockActive.get(id)?.({ status: 'abort' })
}))
jest.mock('backend/dialog/dialog', () => ({ notify: jest.fn() }))
jest.mock('backend/storeManagers/gog/redist', () => ({}))
jest.mock('backend/storeManagers/gog/constants', () => ({}))
jest.mock('backend/online_monitor', () => ({ onConnectivityChange: jest.fn() }))
jest.mock('i18next', () => ({ t: (value: string) => value }))

function job(runner: Runner, appName: string): DMQueueElement {
  return {
    type: 'install',
    params: {
      runner,
      appName,
      platformToInstall: 'Windows',
      path: '/games',
      gameInfo: {
        runner,
        app_name: appName,
        title: appName,
        art_square: '',
        art_cover: '',
        canRunOffline: true,
        is_installed: false,
        install: {}
      }
    },
    startTime: 0,
    endTime: 0,
    addToQueueTime: Date.now()
  }
}

const flush = () => new Promise<void>((resolve) => setImmediate(resolve))

it('respects store and abort-key ownership, capacity, pauses and GOG prerequisites', () => {
  const epic = job('legendary', 'first')
  const conflict = job('gog', 'first')
  const duplicate = job('legendary', 'second')
  const third = job('nile', 'third')
  const jobs = [epic, conflict, duplicate, third]
  expect(runnableJobs(jobs, [], 1)).toEqual([epic])
  expect(runnableJobs(jobs, [], 6)).toEqual([epic, third])
  expect(runnableJobs(jobs, [epic], 3)).toEqual([third])
  const dependency = job('gog', 'gog-redist')
  const queue = [epic, dependency, third, conflict]
  prioritizeJob(queue, conflict)
  expect(queue).toEqual([epic, dependency, conflict, third])
  dependency.status = 'paused'
  expect(runnableJobs([dependency, conflict], [], 3)).toEqual([])
})

it('serializes a store, runs independent stores and retains jobs submitted in parallel', async () => {
  setDownloadLimit(2)
  const games = [
    job('legendary', 'one'),
    job('legendary', 'two'),
    job('nile', 'three')
  ]
  await Promise.all(games.map((game) => addToQueue(game)))
  initQueue()
  expect(getQueueInformation().elements).toHaveLength(3)
  expect(listTasks().map((task) => task.state)).toEqual([
    'downloading',
    'queued',
    'downloading'
  ])
  await controlTask(jobKey(games[0]), 'pause')
  await flush()
  expect(listTasks().map((task) => task.state)).toEqual([
    'paused',
    'downloading',
    'downloading'
  ])
  await controlTask(jobKey(games[1]), 'cancel')
  await controlTask(jobKey(games[0]), 'resume')
  await flush()
  mockActive.get('one')?.({ status: 'done' })
  mockActive.get('three')?.({ status: 'error' })
  await flush()
  const states = Object.fromEntries(
    listTasks().map((task) => [task.gameId, task.state])
  )
  expect(states).toEqual({ one: 'complete', two: 'cancelled', three: 'error' })
  expect(getQueueInformation().elements).toHaveLength(0)
})

it('streams measured progress and completion with listener cleanup', async () => {
  const game = job('gog', 'owned')
  const events: InstallEvent[] = []
  const run = (async () => {
    for await (const event of queueInstall(game, () => undefined))
      events.push(event)
  })()
  await flush()
  backendEvents.emit('progressUpdate-owned', {
    appName: 'owned',
    runner: 'gog',
    status: 'installing',
    progress: { percent: 20, bytes: '2MB', eta: '00:00:16', downSpeed: 0.5 }
  })
  await flush()
  expect(listTasks().find((task) => task.gameId === 'owned')).toMatchObject({
    bytesDone: 2097152,
    bytesTotal: 10485760,
    speedBps: 524288,
    etaSeconds: 16
  })
  mockActive.get('owned')?.({ status: 'done' })
  await run
  expect(events.at(-1)).toMatchObject({ type: 'done', installPath: '/games' })
  expect(events).toContainEqual({
    type: 'progress',
    bytesDone: 2097152,
    bytesTotal: 10485760,
    speedBps: 524288
  })
  expect(backendEvents.listenerCount('progressUpdate-owned')).toBe(0)
})

it('cancels preparation before dispatch', async () => {
  const game = job('legendary', 'waiting')
  const stream = queueInstall(game, () => undefined)
  await stream.next()
  await controlTask(jobKey(game), 'cancel')
  expect((await stream.next()).value).toEqual({
    type: 'phase',
    phase: 'cancelled'
  })
  await stream.next()
  expect(mockActive.has('waiting')).toBe(false)
})

describe('update restart', () => {
  afterEach(() => {
    setUpdateRestarting(false)
    mockQueue.clear()
  })

  it('tracks preparation and waits for a paused helper to finish stopping', async () => {
    const game = job('legendary', 'pausing')
    const preparation = addToQueue(game)
    expect(getQueueInformation().elements).toHaveLength(0)
    expect(hasActiveTransfers()).toBe(true)
    await preparation
    expect(hasActiveTransfers()).toBe(true)
    const pausing = controlTask(jobKey(game), 'pause')
    expect(getQueueInformation().state).toBe('paused')
    expect(hasActiveTransfers()).toBe(true)
    await pausing
    await flush()
    expect(hasActiveTransfers()).toBe(false)
  })

  it('detects persisted runnable work before queue initialization', () => {
    mockQueue.set('queue', [job('gog', 'gog-redist')])
    expect(hasActiveTransfers()).toBe(true)
    setUpdateRestarting(true)
    initQueue()
    expect(mockActive.has('gog-redist')).toBe(false)
  })

  it('prevents new transfers and restarts of paused jobs during handoff', async () => {
    const paused = job('legendary', 'suspended')
    paused.status = 'paused'
    mockQueue.set('queue', [paused])
    setUpdateRestarting(true)
    await addToQueue(job('nile', 'new'))
    await controlTask(jobKey(paused), 'resume')
    resumeCurrentDownload()
    expect(getQueueInformation().elements).toEqual([paused])
    expect(hasActiveTransfers()).toBe(false)
  })

  it('settles an observed transfer if shutdown interrupts preparation', async () => {
    const game = job('legendary', 'interrupted')
    const stream = queueInstall(game, () => undefined)
    await stream.next()
    const result = stream.next()
    expect(hasActiveTransfers()).toBe(true)
    setUpdateRestarting(true)
    expect((await result).value).toMatchObject({ type: 'error' })
    expect((await stream.next()).done).toBe(true)
    expect(mockActive.has('interrupted')).toBe(false)
    expect(hasActiveTransfers()).toBe(false)
  })
})
