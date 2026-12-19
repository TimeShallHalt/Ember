/**
 * AstralGames has no public API. Search is a Next.js server action and game
 * pages are React Server Components, so this module reads the same payloads the
 * site's own client reads. Action ids change when the bundle is rebuilt, so they
 * are scraped once and cached rather than pinned.
 */
import type { GameSummary } from 'common/types/ember'

const SITE = 'https://astralgames.net'
const PEARCRYPT = 'https://pearcrypt.lol'
const UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/159.0.0.0 Safari/537.36'

const ACTION_TTL = 60 * 60 * 1000
let actionCache: { id?: string; at: number } = { at: 0 }

export interface AstralGame {
  slug: string
  title: string
  steamId?: string
  buildId?: string
  containerId: string
  platforms: string[]
  sizeBytes?: number
  coverUrl?: string
  capsuleUrl?: string
}

export interface AstralMirror {
  name: string
  url: string
  alive: boolean
  sizeBytes?: number
}

export interface MochaShare {
  token: string
  originalName: string
  fileSize: number
  archive: boolean
}

export async function astralFetch(
  url: string,
  init: RequestInit = {}
): Promise<Response> {
  const res = await fetch(url, {
    ...init,
    headers: {
      'user-agent': UA,
      accept: '*/*',
      ...(init.headers as Record<string, string> | undefined)
    }
  })
  return res
}

const unavailable = 'Could not load the AstralGames catalog. Try again later.'

async function catalogText(response: Response, signal: AbortSignal) {
  const maxBytes = 4 * 1024 * 1024
  if (
    !response.ok ||
    !response.body ||
    Number(response.headers.get('content-length')) > maxBytes
  ) {
    await response.body?.cancel()
    throw new Error(unavailable)
  }
  const reader = response.body.getReader()
  const decoder = new TextDecoder()
  let bytes = 0
  let text = ''
  try {
    for (;;) {
      signal.throwIfAborted()
      const { done, value } = await reader.read()
      if (done) return text + decoder.decode()
      bytes += value.byteLength
      if (bytes > maxBytes) throw new Error(unavailable)
      text += decoder.decode(value, { stream: true })
    }
  } finally {
    await reader.cancel().catch(() => undefined)
  }
}

/** The search action id lives in the client bundle under `searchGames`. */
async function searchAction(
  page: string,
  signal: AbortSignal
): Promise<string> {
  const paths = new Set<string>()
  for (const [, path] of page.matchAll(
    /\bsrc=["'](\/_next\/static\/chunks\/[^"'<>]+?\.js(?:\?[^"'<>]*)?)["']/gi
  )) {
    const url = new URL(path, SITE)
    if (url.origin === SITE && url.pathname.startsWith('/_next/static/chunks/'))
      paths.add(url.href)
    if (paths.size >= 48) break
  }
  // Avoid waiting for every script in sequence on a slow connection.
  const chunks = [...paths].reverse()
  for (let i = 0; i < chunks.length; i += 4) {
    signal.throwIfAborted()
    const ids = await Promise.all(
      chunks.slice(i, i + 4).map(async (url) => {
        try {
          const response = await astralFetch(url, {
            signal,
            redirect: 'error',
            credentials: 'omit'
          })
          const js = await catalogText(response, signal)
          return js.match(
            /createServerReference\)?\(\s*["']([a-f0-9]{20,128})["'][^)]{0,240}?["']searchGames["']/i
          )?.[1]
        } catch {
          return undefined
        }
      })
    )
    signal.throwIfAborted()
    const id = ids.find(Boolean)
    if (id) {
      actionCache = { id, at: Date.now() }
      return id
    }
  }
  throw new Error(unavailable)
}

function artwork(value: unknown) {
  if (typeof value !== 'string' || value.length > 2048) return
  try {
    const url = new URL(value, SITE)
    if (url.protocol === 'https:' && !url.username && !url.password)
      return url.href
  } catch {
    // Optional artwork should never invalidate a title.
  }
  return undefined
}

function searchGame(input: unknown): AstralGame | undefined {
  if (!input || typeof input !== 'object') return
  const row = input as Record<string, unknown>
  if (
    typeof row.slug !== 'string' ||
    !/^[a-z0-9][a-z0-9_-]{0,199}$/i.test(row.slug) ||
    typeof row.name !== 'string' ||
    !row.name.trim() ||
    row.name.length > 512
  )
    return
  const id =
    typeof row.steam_id === 'number' || typeof row.steam_id === 'string'
      ? String(row.steam_id)
      : ''
  const steamId =
    /^[1-9]\d{0,9}$/.test(id) && Number(id) <= 0xffffffff ? id : undefined
  const platforms = Array.isArray(row.platforms)
    ? row.platforms.filter(
        (p): p is string => typeof p === 'string' && p.length <= 32
      )
    : []
  const size =
    typeof row.file_size === 'string' ? parseSize(row.file_size) : undefined
  return {
    slug: row.slug,
    title: row.name.trim(),
    steamId,
    containerId: '',
    platforms: platforms.length ? platforms : ['windows'],
    sizeBytes: Number.isSafeInteger(size) ? size : undefined,
    coverUrl: artwork(row.cover_image) || steamArt(steamId, 'library_600x900'),
    capsuleUrl: artwork(row.header_image) || steamArt(steamId, 'header')
  }
}

/** Read the same game rows from JSON, a streamed RSC response, or data
 * embedded in the initial search page. Never evaluate page scripts. */
function catalogRows(text: string, limit: number): AstralGame[] | undefined {
  const rows: unknown[] = []
  const embedded: string[] = []
  for (const match of text.matchAll(
    /self\.__next_f\.push\(\[1,\s*("(?:[^"\\]|\\.)*")\s*\]\)/g
  )) {
    try {
      embedded.push(JSON.parse(match[1]) as string)
    } catch {
      // Another frame can still contain a complete result.
    }
  }
  for (const raw of (embedded.length ? embedded.join('') : text).split('\n')) {
    const body = raw.trim().replace(/^[\da-f]+:\s*/i, '')
    if (!body.startsWith('{') && !body.startsWith('[')) continue
    try {
      rows.push(JSON.parse(body))
    } catch {
      // Ignore incomplete and non-data frames.
    }
  }
  const games = new Map<string, AstralGame>()
  let empty = false
  // Some pages wrap the list in layout data instead of a top-level object.
  for (let i = 0; i < rows.length && i < 5000; i++) {
    const row = rows[i]
    if (!row || typeof row !== 'object') continue
    if ('games' in row && Array.isArray(row.games)) {
      if (!row.games.length) empty = true
      for (const value of row.games) {
        const game = searchGame(value)
        if (game) games.set(game.slug, game)
        if (games.size >= limit) return [...games.values()]
      }
    } else {
      for (const value of Object.values(row)) {
        if (rows.length >= 5000) break
        if (value && typeof value === 'object') rows.push(value)
      }
    }
  }
  return games.size || empty ? [...games.values()] : undefined
}

export async function astralSearch(
  query: string,
  limit = 24,
  signal?: AbortSignal
): Promise<AstralGame[]> {
  const timeout = AbortSignal.timeout(15_000)
  const deadline = signal ? AbortSignal.any([signal, timeout]) : timeout
  const options = {
    signal: deadline,
    credentials: 'omit',
    redirect: 'error'
  } as const
  const term = query.trim()
  const count = Math.max(1, Math.min(100, Math.floor(limit)))
  for (let attempt = 0; attempt < 2; attempt++) {
    deadline.throwIfAborted()
    let action =
      Date.now() - actionCache.at < ACTION_TTL ? actionCache.id : undefined
    if (!action || !term) {
      const url = new URL('/search', SITE)
      // Discovery needs the search page. Keep the user's query in the POST.
      if (term) url.searchParams.set('q', 'a')
      const page = await catalogText(
        await astralFetch(url.href, options),
        deadline
      )
      const initial = catalogRows(page, count)
      if (initial?.length && !term) return initial
      action ??= await searchAction(page, deadline)
    }
    const response = await astralFetch(SITE + '/search', {
      ...options,
      method: 'POST',
      headers: {
        'next-action': action,
        'content-type': 'text/plain;charset=UTF-8',
        accept: 'text/x-component',
        origin: SITE,
        referer: SITE + '/search'
      },
      body: JSON.stringify([term, { limit: count, sortBy: 'relevance' }])
    })
    if ([404, 410].includes(response.status) && !attempt) {
      await response.body?.cancel()
      if (actionCache.id === action) actionCache = { at: 0 }
      continue
    }
    const result = catalogRows(await catalogText(response, deadline), count)
    if (result && (result.length || term)) return result
    break
  }
  throw new Error(unavailable)
}

/** `metro-warp`, a full URL, or an exact title all resolve to a slug. */
export function astralSlug(input: string): string {
  const text = String(input).trim()
  const url = text.match(/astralgames\.net\/game\/([a-z0-9-]+)/i)
  if (url) return url[1].toLowerCase()
  return text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
}

export async function astralGame(slug: string): Promise<AstralGame> {
  const res = await astralFetch(`${SITE}/game/${slug}`)
  if (!res.ok)
    throw new Error(`AstralGames has no game at "${slug}" (${res.status})`)
  const html = await res.text()
  const unescaped = html.replace(/\\"/g, '"').replace(/\\u0026/g, '&')
  const match = unescaped.match(
    /"game":\{"id":"([^"]+)","name":"((?:[^"\\]|\\.)*)","steam_id":"?(\d+)"?,"build_id":"?(\d+)"?,"download_link":"([^"]+)"/
  )
  if (!match)
    throw new Error(`Could not read the AstralGames page for "${slug}".`)
  const platforms =
    unescaped.match(/"platforms":\[([^\]]*)\]/)?.[1]?.replace(/"/g, '') ||
    'windows'
  const fileSize = unescaped.match(/"fileSize":"([^"]+)"/)?.[1]
  return {
    slug,
    title: match[2].replace(/\\n/g, '\n').replace(/\\"/g, '"'),
    steamId: match[3],
    buildId: match[4],
    containerId: match[5].split('/').pop() ?? '',
    platforms: platforms.split(','),
    sizeBytes: parseSize(fileSize),
    coverUrl: steamArt(match[3], 'library_600x900'),
    capsuleUrl: steamArt(match[3], 'header')
  }
}

function steamArt(steamId: string | undefined, file: string) {
  if (!steamId) return undefined
  return `https://cdn.cloudflare.steamstatic.com/steam/apps/${steamId}/${file}.jpg`
}

/** "50.98 MB" -> bytes. Astral mixes MB/GB with two decimals. */
export function parseSize(
  value: string | undefined | null
): number | undefined {
  if (!value) return undefined
  const match = String(value).match(/([\d.]+)\s*(B|KB|MB|GB|TB)/i)
  if (!match) return undefined
  const units: Record<string, number> = {
    B: 1,
    KB: 1024,
    MB: 1024 ** 2,
    GB: 1024 ** 3,
    TB: 1024 ** 4
  }
  const scale = units[match[2].toUpperCase()]
  return scale ? Math.round(Number(match[1]) * scale) : undefined
}

export async function astralMirrors(
  containerId: string
): Promise<AstralMirror[]> {
  if (!containerId) return []
  const res = await astralFetch(
    `${PEARCRYPT}/api/container/${containerId}/mirrors`,
    {
      headers: { accept: 'application/json' }
    }
  )
  if (!res.ok) throw new Error(`Mirror lookup failed (${res.status})`)
  const body = (await res.json()) as {
    mirrors?: {
      name: string
      links?: { url: string; alive?: boolean; size?: string }[]
    }[]
  }
  return (body.mirrors ?? []).flatMap((mirror) =>
    (mirror.links ?? []).map((link) => ({
      name: mirror.name,
      url: link.url,
      alive: link.alive !== false,
      sizeBytes: parseSize(link.size)
    }))
  )
}

/** Live mirrors first, then the cheapest to fetch. */
export function pickMirror(mirrors: AstralMirror[]): AstralMirror | undefined {
  const live = mirrors.filter((mirror) => mirror.alive)
  const pool = live.length ? live : mirrors
  return [...pool].sort((a, b) => (a.sizeBytes ?? 0) - (b.sizeBytes ?? 0))[0]
}

export function mochaToken(url: string): string | undefined {
  const match = url.match(/mocha\.my\/share\/([A-Za-z0-9_-]+)/)
  return match?.[1]
}

export async function mochaShare(
  token: string,
  fetchImpl: typeof fetch = fetch
): Promise<MochaShare> {
  const res = await fetchImpl(`https://mocha.my/api/shares/${token}`, {
    headers: { 'user-agent': UA, accept: 'application/json' }
  })
  if (!res.ok) throw new Error(`Share metadata unavailable (${res.status})`)
  const body = (await res.json()) as {
    share: {
      originalName: string
      fileSize: number
      isArchive?: boolean
    }
  }
  return {
    token,
    originalName: body.share.originalName,
    fileSize: body.share.fileSize,
    archive: body.share.isArchive !== false
  }
}

/** Steam art is the cheapest reliable cover for a Steam-backed entry. */
export function astralSummary(game: AstralGame): GameSummary {
  return {
    id: game.slug,
    provider: 'astral',
    title: game.title,
    coverUrl: game.coverUrl,
    capsuleUrl: game.capsuleUrl,
    tags: [
      'AstralGames',
      ...(game.platforms.includes('linux') ? ['Linux'] : [])
    ],
    owned: true,
    installed: false,
    sizeBytes: game.sizeBytes
  }
}
