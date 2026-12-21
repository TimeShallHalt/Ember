const origins = new Set([
  'https://store.steampowered.com',
  'https://catalog.gog.com',
  'https://api.gog.com',
  'https://www.protondb.com',
  'https://query-next.wikidata.org'
])
const backoff = new Map<string, number>()
const unavailable = 'Game information is temporarily unavailable.'

/** Public metadata only. Never forward account cookies, secrets or redirects. */
export async function localJson(
  url: string,
  signal: AbortSignal,
  maxBytes: number,
  headers?: Record<string, string>
): Promise<unknown> {
  signal.throwIfAborted()
  const target = new URL(url)
  if (
    target.protocol !== 'https:' ||
    !origins.has(target.origin) ||
    target.username ||
    target.password ||
    Object.keys(headers ?? {}).some(
      (key) => !/^(?:accept|user-agent)$/i.test(key)
    ) ||
    (backoff.get(target.origin) ?? 0) > Date.now()
  )
    throw new Error(unavailable)

  const response = await fetch(url, {
    signal,
    credentials: 'omit',
    redirect: 'error',
    headers
  })
  if (response.status === 429 || response.status === 503) {
    const retry = response.headers.get('retry-after') || ''
    const now = Date.now()
    const until = /^\d+$/.test(retry)
      ? now + Number(retry) * 1000
      : Date.parse(retry)
    backoff.set(target.origin, Math.max(now + 60000, until || 0))
  }
  if (
    !response.ok ||
    Number(response.headers.get('content-length')) > maxBytes
  ) {
    await response.body?.cancel()
    throw new Error(unavailable)
  }

  return boundedJson(response, maxBytes)
}

export async function boundedJson(
  response: Response,
  maxBytes: number
): Promise<unknown> {
  // The advertised size may be absent or compressed. Bound decoded bytes too.
  const reader = response.body?.getReader()
  if (!reader) throw new Error(unavailable)
  const chunks: Uint8Array[] = []
  let size = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    size += value.byteLength
    if (size > maxBytes) {
      await reader.cancel()
      throw new Error(unavailable)
    }
    chunks.push(value)
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8')) as unknown
}
