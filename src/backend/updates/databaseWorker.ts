import { basename, dirname, isAbsolute, join } from 'node:path'
import { types } from 'node:util'
import { Worker } from 'node:worker_threads'

type DatabaseIndex = { json: string; count: number }

const invalid = 'The game database could not be verified.'
const maxSource = 32 * 1024 * 1024
const maxOutput = 8 * 1024 * 1024

function workerPath(publicDir: string) {
  // Worker threads need a real file. Only rewrite the archive immediately
  // above build, leaving development folders and unpacked resources alone.
  const parent = dirname(publicDir)
  const folder =
    basename(publicDir) === 'build' && basename(parent) === 'app.asar'
      ? join(parent + '.unpacked', 'build')
      : publicDir
  return join(folder, 'ember-index-worker.js')
}

// The cache owner parses the JSON once and checks the actual number of rows.
function isIndex(value: unknown): value is DatabaseIndex {
  if (!value || typeof value !== 'object' || Object.keys(value).length !== 2)
    return false
  const { json, count } = value as Partial<DatabaseIndex>
  return (
    typeof count === 'number' &&
    Number.isInteger(count) &&
    count >= 40000 &&
    count <= 120000 &&
    typeof json === 'string' &&
    json.length >= count * 14 &&
    json.length <= maxOutput &&
    json.startsWith('[[') &&
    json.endsWith(']]\n') &&
    Buffer.byteLength(json) <= maxOutput
  )
}

/** Run the locally bundled parser. The only downloaded input is data. */
export async function buildIndex(
  publicDir: string,
  bytes: Uint8Array,
  blob: string,
  signal: AbortSignal
): Promise<DatabaseIndex> {
  signal.throwIfAborted()
  if (
    !isAbsolute(publicDir) ||
    !types.isUint8Array(bytes) ||
    !bytes.byteLength ||
    bytes.byteLength > maxSource ||
    typeof blob !== 'string' ||
    !/^[0-9a-f]{40}$/.test(blob)
  )
    throw new Error(invalid)

  // A Buffer can be a view into an unrelated pool. Only transfer its own
  // bytes, without detaching the caller's buffer or exposing other data.
  const input = new Uint8Array(bytes)
  const worker = new Worker(workerPath(publicDir), {
    env: {},
    execArgv: [],
    workerData: { bytes: input, blob },
    transferList: [input.buffer],
    resourceLimits: {
      maxOldGenerationSizeMb: 256,
      maxYoungGenerationSizeMb: 32
    }
  })
  let timer: NodeJS.Timeout | undefined
  let abort: (() => void) | undefined
  let exited = false
  try {
    return await new Promise<DatabaseIndex>((resolve, reject) => {
      let result: DatabaseIndex | undefined
      const fail = () => reject(new Error(invalid))
      worker.on('error', fail)
      worker.on('messageerror', fail)
      worker.on('message', (message: unknown) => {
        if (result || !isIndex(message)) return fail()
        result = message
      })
      worker.once('exit', (code: number) => {
        exited = true
        if (code === 0 && result) resolve(result)
        else fail()
      })

      timer = setTimeout(
        () => reject(new Error('The game database check timed out.')),
        30000
      )
      abort = () => {
        const reason: unknown = signal.reason
        reject(
          reason instanceof Error
            ? reason
            : new DOMException('Database update cancelled.', 'AbortError')
        )
      }
      signal.addEventListener('abort', abort, { once: true })
      if (signal.aborted) abort()
    })
  } finally {
    clearTimeout(timer)
    if (abort) signal.removeEventListener('abort', abort)
    // Keep error handling attached until the thread has finished stopping.
    if (!exited) await worker.terminate().catch(() => undefined)
    worker.removeAllListeners()
  }
}
