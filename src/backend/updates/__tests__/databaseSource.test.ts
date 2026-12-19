import { fetchIndex, getIndexInfo } from '../databaseSource'

const repository = 'https://api.github.com/repos/mtkennerly/ludusavi-manifest'
const file = 'data/steam-game-cache.yaml'
const previous = '1'.repeat(40)
const info = { blob: 'a'.repeat(40), size: 4 }
const current = { type: 'file', path: file, sha: info.blob, size: info.size }
const limit = 32 * 1024 * 1024
const signal = new AbortController().signal

beforeEach(() => {
  jest
    .spyOn(globalThis, 'fetch')
    .mockRejectedValue(new Error('Unexpected request'))
})
afterEach(() => jest.restoreAllMocks())

function serve(response: Response) {
  jest.mocked(fetch).mockResolvedValueOnce(response)
}

function expectRequest(url: string, accept: string) {
  expect(fetch).toHaveBeenCalledTimes(1)
  const [target, options] = jest.mocked(fetch).mock.calls[0]
  expect(target).toBe(url)
  expect(options).toMatchObject({
    method: 'GET',
    redirect: 'error',
    credentials: 'omit',
    cache: 'no-store'
  })
  expect(options?.signal).toBeInstanceOf(AbortSignal)
  const headers = new Headers(options?.headers)
  expect(headers.get('accept')).toBe(accept)
  expect(headers.get('authorization')).toBeNull()
  expect(headers.get('cookie')).toBeNull()
  return headers
}

it('checks the exact upstream file with a quoted revision and ignores download URLs', async () => {
  serve(
    Response.json({ ...current, download_url: 'https://example.org/other' })
  )
  await expect(getIndexInfo(previous, signal)).resolves.toEqual(info)
  const headers = expectRequest(
    repository + '/contents/' + file + '?ref=master',
    'application/vnd.github+json'
  )
  expect(headers.get('if-none-match')).toBe('"' + previous + '"')
})

it('allows a first lookup without a conditional header and accepts exactly 32 MiB', async () => {
  serve(Response.json({ ...current, size: limit }))
  await expect(getIndexInfo('', signal)).resolves.toEqual({
    ...info,
    size: limit
  })
  const headers = new Headers(jest.mocked(fetch).mock.calls[0][1]?.headers)
  expect(headers.has('if-none-match')).toBe(false)
})

it('skips a second download for HTTP 304 and for the same revision over HTTP 200', async () => {
  serve(new Response(null, { status: 304 }))
  serve(Response.json(current))
  await expect(getIndexInfo(info.blob, signal)).resolves.toBeUndefined()
  await expect(getIndexInfo(info.blob, signal)).resolves.toBeUndefined()
  expect(fetch).toHaveBeenCalledTimes(2)
})

it.each([
  { type: 'dir' },
  { path: 'other/steam-game-cache.yaml' },
  { sha: 'a'.repeat(39) },
  { sha: 'g'.repeat(40) },
  { sha: '../untrusted' },
  { size: 0 },
  { size: -1 },
  { size: 4.5 },
  { size: '4' },
  { size: limit + 1 }
])('rejects invalid metadata %p even on an unchanged SHA', async (patch) => {
  serve(Response.json({ ...current, ...patch }))
  await expect(getIndexInfo(info.blob, signal)).rejects.toThrow(
    'Invalid game database response.'
  )
})

it('rejects malformed revisions before sending request headers or paths', async () => {
  await expect(
    getIndexInfo(previous + '\r\nCookie: example', signal)
  ).rejects.toThrow()
  await expect(
    fetchIndex({ ...info, blob: '../ref' }, signal)
  ).rejects.toThrow()
  await expect(
    fetchIndex({ ...info, size: limit + 1 }, signal)
  ).rejects.toThrow()
  await expect(fetchIndex({ ...info, size: NaN }, signal)).rejects.toThrow()
  expect(fetch).not.toHaveBeenCalled()
})

it('returns the exact raw bytes across chunks despite a compressed transport length', async () => {
  serve(
    new Response(
      new ReadableStream({
        start(controller) {
          controller.enqueue(Uint8Array.of(0, 255))
          controller.enqueue(Uint8Array.of(13, 10))
          controller.close()
        }
      }),
      { headers: { 'Content-Encoding': 'gzip', 'Content-Length': '2' } }
    )
  )
  const body = await fetchIndex(info, signal)
  expect(body).toEqual(Uint8Array.of(0, 255, 13, 10))
  expect(body.buffer.byteLength).toBe(info.size)
  const headers = expectRequest(
    repository + '/git/blobs/' + info.blob,
    'application/vnd.github.raw+json'
  )
  expect(headers.has('if-none-match')).toBe(false)
})

it.each([206, 302, 403, 429, 503])(
  'refuses HTTP %i instead of returning partial content',
  async (status) => {
    serve(new Response('test', { status }))
    await expect(fetchIndex(info, signal)).rejects.toThrow(
      'Game database request failed'
    )
  }
)

it('rejects a response from a different origin', async () => {
  const response = Response.json(current)
  Object.defineProperty(response, 'url', {
    value: 'https://example.org/game-index.json'
  })
  serve(response)
  await expect(getIndexInfo(previous, signal)).rejects.toThrow()
})

it('rejects truncated and incorrectly declared bodies', async () => {
  for (const response of [
    new Response(null),
    new Response('abc'),
    new Response('1234', { headers: { 'Content-Length': '5' } }),
    new Response('1234', { headers: { 'Content-Length': 'invalid' } })
  ]) {
    serve(response)
    await expect(fetchIndex(info, signal)).rejects.toThrow(
      'Invalid game database response.'
    )
  }
})

it('cancels a decoded stream when the announced file size is exceeded', async () => {
  const cancel = jest.fn()
  serve(
    new Response(
      new ReadableStream({
        start(controller) {
          controller.enqueue(Uint8Array.of(1, 2))
          controller.enqueue(Uint8Array.of(3, 4, 5))
        },
        cancel
      }),
      { headers: { 'Content-Encoding': 'gzip', 'Content-Length': '1' } }
    )
  )
  await expect(fetchIndex(info, signal)).rejects.toThrow(
    'Invalid game database response.'
  )
  expect(cancel).toHaveBeenCalled()
})

it('limits metadata independently and suppresses response fragments in parse errors', async () => {
  serve(Response.json({ ...current, content: 'x'.repeat(65_536) }))
  serve(new Response('{"arbitrary remote text"'))
  for (let i = 0; i < 2; ++i)
    await expect(getIndexInfo(previous, signal)).rejects.toThrow(
      'Invalid game database response.'
    )
})

it('honors cancellation before issuing either request', async () => {
  const controller = new AbortController()
  controller.abort(new Error('Canceled'))
  await expect(getIndexInfo(previous, controller.signal)).rejects.toThrow(
    'Canceled'
  )
  await expect(fetchIndex(info, controller.signal)).rejects.toThrow('Canceled')
  expect(fetch).not.toHaveBeenCalled()
})

it('enforces a deadline even if the server stalls partway through the blob', async () => {
  const deadline = new AbortController()
  const timeout = jest
    .spyOn(AbortSignal, 'timeout')
    .mockReturnValue(deadline.signal)
  const cancel = jest.fn()
  serve(
    new Response(
      new ReadableStream({
        start(controller) {
          controller.enqueue(Uint8Array.of(1))
        },
        pull() {
          deadline.abort(new Error('Timed out'))
        },
        cancel
      })
    )
  )
  await expect(fetchIndex(info, signal)).rejects.toThrow('Timed out')
  expect(timeout).toHaveBeenCalledWith(60_000)
  expect(cancel).toHaveBeenCalled()
})
