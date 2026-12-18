import { z } from 'zod'

const repository = 'https://api.github.com/repos/mtkennerly/ludusavi-manifest'
const file = 'data/steam-game-cache.yaml'
const maxMetadata = 64 * 1024
const maxBlob = 32 * 1024 * 1024
const sha = z.string().regex(/^[0-9a-f]{40}$/)
const bytes = z.number().int().positive().max(maxBlob)
const contents = z.object({
  type: z.literal('file'),
  path: z.literal(file),
  sha,
  size: bytes
})
const infoSchema = z.object({ blob: sha, size: bytes })
export type IndexInfo = z.infer<typeof infoSchema>
const invalid = 'Invalid game database response.'

/** Only these fixed GitHub endpoints are used. Never follow a download URL
 * from the metadata or forward credentials from the current desktop session. */
async function request(
  path: string,
  accept: string,
  signal: AbortSignal,
  previousBlob?: string
) {
  signal.throwIfAborted()
  const url = repository + path
  const response = await fetch(url, {
    method: 'GET',
    credentials: 'omit',
    redirect: 'error',
    cache: 'no-store',
    signal,
    headers: {
      Accept: accept,
      'User-Agent':
        'EmberGameLauncher (https://github.com/TimeShallHalt/Ember)',
      ...(previousBlob ? { 'If-None-Match': '"' + previousBlob + '"' } : {})
    }
  })
  if (
    signal.aborted ||
    response.redirected ||
    (response.url && response.url !== url) ||
    (response.status !== 200 && !(previousBlob && response.status === 304))
  ) {
    void response.body?.cancel().catch(() => undefined)
    signal.throwIfAborted()
    throw new Error(
      'Game database request failed (HTTP ' + response.status + ').'
    )
  }
  return response
}

// Content-Length may describe compressed bytes. Enforce the decoded limit
// while streaming, with a single bounded buffer suitable for a worker transfer.
async function read(
  response: Response,
  signal: AbortSignal,
  limit: number,
  exact: boolean
): Promise<Uint8Array> {
  const length = response.headers.get('content-length')
  if (
    !response.body ||
    (length !== null &&
      (!/^\d+$/.test(length) ||
        Number(length) > maxBlob ||
        (!response.headers.has('content-encoding') &&
          (exact ? Number(length) !== limit : Number(length) > limit))))
  ) {
    void response.body?.cancel().catch(() => undefined)
    throw new Error(invalid)
  }
  const reader = response.body.getReader()
  const stop = () => {
    void reader.cancel().catch(() => undefined)
  }
  signal.addEventListener('abort', stop, { once: true })
  try {
    signal.throwIfAborted()
    const output = new Uint8Array(limit)
    let used = 0
    for (;;) {
      const { done, value } = await reader.read()
      signal.throwIfAborted()
      if (done) break
      if (used + value.byteLength > limit) throw new Error(invalid)
      output.set(value, used)
      used += value.byteLength
    }
    if (!used || (exact && used !== limit)) throw new Error(invalid)
    return exact ? output : output.subarray(0, used)
  } catch (error) {
    stop()
    throw error
  } finally {
    signal.removeEventListener('abort', stop)
    reader.releaseLock()
  }
}

export async function getIndexInfo(
  previousBlob: string,
  signal: AbortSignal
): Promise<IndexInfo | undefined> {
  if (previousBlob !== '' && !sha.safeParse(previousBlob).success)
    throw new Error('Invalid game database revision.')
  const deadline = AbortSignal.any([signal, AbortSignal.timeout(15_000)])
  const response = await request(
    '/contents/' + file + '?ref=master',
    'application/vnd.github+json',
    deadline,
    previousBlob
  )
  if (response.status === 304) return
  const data = await read(response, deadline, maxMetadata, false)
  let entry: z.infer<typeof contents>
  try {
    const json = new TextDecoder('utf-8', { fatal: true }).decode(data)
    entry = contents.parse(JSON.parse(json))
  } catch {
    throw new Error(invalid)
  }
  if (entry.sha === previousBlob) return
  return { blob: entry.sha, size: entry.size }
}

/** The worker verifies the Git blob digest before parsing the new index. */
export async function fetchIndex(
  info: IndexInfo,
  signal: AbortSignal
): Promise<Uint8Array> {
  const parsed = infoSchema.safeParse(info)
  if (!parsed.success) throw new Error('Invalid game database revision.')
  const { blob, size } = parsed.data
  const deadline = AbortSignal.any([signal, AbortSignal.timeout(60_000)])
  const response = await request(
    '/git/blobs/' + blob,
    'application/vnd.github.raw+json',
    deadline
  )
  return read(response, deadline, size, true)
}
