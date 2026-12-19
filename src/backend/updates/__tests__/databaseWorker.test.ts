import { EventEmitter, getEventListeners } from 'node:events'
import { join } from 'node:path'
import { Worker } from 'node:worker_threads'
import { buildIndex } from '../databaseWorker'

jest.mock('node:worker_threads', () => ({ Worker: jest.fn() }))

class FakeWorker extends EventEmitter {
  terminate = jest.fn(() => Promise.resolve(1))
}

const root = process.cwd()
const folder = join(root, 'public')
const blob = '9'.repeat(40)
const packet = {
  count: 40000,
  json:
    JSON.stringify(
      Array.from({ length: 40000 }, (_, i) => [
        String(i + 1),
        'Game',
        'Play.exe'
      ])
    ) + '\n'
}
let thread: FakeWorker
let controller: AbortController

function start() {
  return buildIndex(folder, new Uint8Array([1]), blob, controller.signal)
}

beforeEach(() => {
  controller = new AbortController()
  thread = new FakeWorker()
  jest.mocked(Worker).mockImplementation(() => thread as unknown as Worker)
})

afterEach(() => {
  jest.useRealTimers()
  jest.restoreAllMocks()
})

it.each([
  ['public', 'public'],
  ['build', 'build'],
  ['app.asar/build', 'app.asar.unpacked/build'],
  ['app.asar.unpacked/build', 'app.asar.unpacked/build'],
  ['my-app.asar/build', 'my-app.asar/build'],
  ['app.asar/examples/public', 'app.asar/examples/public']
])('uses only the bundled parser for %s', async (dir, expected) => {
  const backing = Buffer.from([77, 1, 2, 88])
  const pending = buildIndex(
    join(root, dir),
    backing.subarray(1, 3),
    blob,
    controller.signal
  )
  const [file, options] = jest.mocked(Worker).mock.calls[0]
  expect(file).toBe(join(root, expected, 'ember-index-worker.js'))
  expect(options).toMatchObject({
    env: {},
    execArgv: [],
    resourceLimits: {
      maxOldGenerationSizeMb: 256,
      maxYoungGenerationSizeMb: 32
    }
  })
  const data = options?.workerData as { bytes: Uint8Array; blob: string }
  expect(data.blob).toBe(blob)
  expect(Array.from(data.bytes)).toEqual([1, 2])
  expect(data.bytes.buffer.byteLength).toBe(2)
  expect(data.bytes.buffer).not.toBe(backing.buffer)
  expect(options?.transferList?.[0]).toBe(data.bytes.buffer)
  thread.emit('message', packet)
  thread.emit('exit', 0)
  expect(await pending).toEqual(packet)
  expect(thread.terminate).not.toHaveBeenCalled()
  expect(thread.eventNames()).toEqual([])
  expect(getEventListeners(controller.signal, 'abort')).toEqual([])
})

it('rejects invalid or pre-cancelled inputs before spawning', async () => {
  const data = Uint8Array.of(1)
  const signal = controller.signal
  await expect(buildIndex('relative', data, blob, signal)).rejects.toThrow()
  await expect(buildIndex(folder, data, 'master', signal)).rejects.toThrow()
  await expect(
    buildIndex(folder, new Uint8Array(), blob, signal)
  ).rejects.toThrow()
  await expect(
    buildIndex(folder, new Uint8Array(32 * 1024 * 1024 + 1), blob, signal)
  ).rejects.toThrow()
  controller.abort()
  await expect(start()).rejects.toMatchObject({ name: 'AbortError' })
  expect(Worker).not.toHaveBeenCalled()
})

it('terminates an active worker on cancellation and forgets any provisional result', async () => {
  const pending = start()
  thread.emit('message', packet)
  controller.abort()
  await expect(pending).rejects.toMatchObject({ name: 'AbortError' })
  expect(thread.terminate).toHaveBeenCalledTimes(1)
  expect(thread.eventNames()).toEqual([])
  expect(getEventListeners(controller.signal, 'abort')).toEqual([])
})

it('times out a worker that never exits', async () => {
  jest.useFakeTimers()
  const pending = start()
  jest.advanceTimersByTime(30000)
  await expect(pending).rejects.toThrow(/timed out/)
  expect(thread.terminate).toHaveBeenCalledTimes(1)
  expect(jest.getTimerCount()).toBe(0)
  expect(getEventListeners(controller.signal, 'abort')).toEqual([])
})

it.each(['error', 'messageerror'])(
  'conceals untrusted worker %s details',
  async (event) => {
    const pending = start()
    thread.emit(event, new Error('PRIVATE'))
    await expect(pending).rejects.toThrow(
      'The game database could not be verified.'
    )
    expect(thread.terminate).toHaveBeenCalledTimes(1)
    expect(thread.eventNames()).toEqual([])
  }
)

it('requires exactly one result and a clean exit', async () => {
  const missing = start()
  thread.emit('exit', 0)
  await expect(missing).rejects.toThrow()
  const crashed = start()
  thread.emit('message', packet)
  thread.emit('exit', 1)
  await expect(crashed).rejects.toThrow()
  const duplicate = start()
  thread.emit('message', packet)
  thread.emit('message', packet)
  await expect(duplicate).rejects.toThrow()
  expect(thread.terminate).toHaveBeenCalledTimes(1)
})

it('checks count, output size in bytes and response shape before allowing a cache update', async () => {
  for (const message of [
    undefined,
    { ...packet, count: 39999 },
    { ...packet, count: 120001 },
    { ...packet, count: 40000.5 },
    { ...packet, unexpected: 'data' },
    { ...packet, json: '[]\n' },
    { ...packet, json: '[[' + '界'.repeat(3000000) + ']]\n' }
  ]) {
    const pending = start()
    thread.emit('message', message)
    await expect(pending).rejects.toThrow()
  }
})
