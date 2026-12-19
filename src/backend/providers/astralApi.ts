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

/** The search action id lives in the client bundle under `searchGames`. */
async function searchAction(): Promise<string> {
  if (actionCache.id && Date.now() - actionCache.at < ACTION_TTL)
    return actionCache.id
  const page = await (await astralFetch(`${SITE}/search?q=a`)).text()
  const chunks = [
    ...new Set(
      [...page.matchAll(/src="(\/_next\/static\/chunks\/[^"]+\.js)"/g)].map(
        (match) => match[1]
      )
    )
  ]
  for (const chunk of chunks) {
    const js = await astralFetch(SITE + chunk)
      .then((res) => res.text())
      .catch(() => '')
    const found = js.match(
      /createServerReference\)?\("([a-f0-9]{20,})"[^)]{0,120}?"searchGames"/
    )
    if (found) {
      actionCache = { id: found[1], at: Date.now() }
      return found[1]
    }
  }
  throw new Error('AstralGames search is unavailable. Try again later.')
}

/** RSC lines are `<hex>:<json>`; only the JSON rows are useful here. */
function rscRows(text: string): unknown[] {
  const rows: unknown[] = []
  for (const line of text.split('\n')) {
    const match = line.match(/^[0-9a-f]+:(.*)$/i)
    if (!match) continue
    const body = match[1]
    if (!body.startsWith('{') && !body.startsWith('[')) continue
    try {
      rows.push(JSON.parse(body))
    } catch {
      // A truncated row is not fatal; the payload row is still in the stream.
    }
  }
  return rows
}

interface AstralSearchRow {
  games?: {
    id: string
    name: string
    slug: string
    steam_id?: string
    file_size?: string
    cover_image?: string
    header_image?: string
    platforms?: string[]
  }[]
  hasMore?: boolean
  total?: number
}

export async function astralSearch(
  query: string,
  limit = 24,
  signal?: AbortSignal
): Promise<AstralGame[]> {
  const action = await searchAction()
  const res = await astralFetch(`${SITE}/search`, {
    method: 'POST',
    signal,
    headers: {
      'next-action': action,
      'content-type': 'text/plain;charset=UTF-8',
      accept: 'text/x-component',
      origin: SITE,
      referer: `${SITE}/search`
    },
    body: JSON.stringify([query, { limit, sortBy: 'relevance' }])
  })
  if (!res.ok) throw new Error(`AstralGames search failed (${res.status})`)
  const text = await res.text()
  for (const row of rscRows(text)) {
    const payload = row as AstralSearchRow
    if (!Array.isArray(payload?.games)) continue
    return payload.games.map((game) => ({
      slug: game.slug,
      title: game.name,
      steamId: game.steam_id,
      containerId: '',
      platforms: game.platforms ?? ['windows'],
      sizeBytes: parseSize(game.file_size),
      coverUrl: game.cover_image,
      capsuleUrl: game.header_image
    }))
  }
  throw new Error('AstralGames returned no results. Try another search.')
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
  if (!match) throw new Error(`Could not read the AstralGames page for "${slug}".`)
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
export function parseSize(value: string | undefined | null): number | undefined {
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
  const res = await astralFetch(`${PEARCRYPT}/api/container/${containerId}/mirrors`, {
    headers: { accept: 'application/json' }
  })
  if (!res.ok) throw new Error(`Mirror lookup failed (${res.status})`)
  const body = (await res.json()) as {
    mirrors?: { name: string; links?: { url: string; alive?: boolean; size?: string }[] }[]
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
    tags: ['AstralGames', ...(game.platforms.includes('linux') ? ['Linux'] : [])],
    owned: true,
    installed: false,
    sizeBytes: game.sizeBytes
  }
}
