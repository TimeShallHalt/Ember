/**
 * AstralGames has no public API. Search is a Next.js server action and game
 * pages are React Server Components, so this module reads the same payloads the
 * site's own client reads. Action ids change when the bundle is rebuilt, so they
 * are scraped once and cached rather than pinned.
 */
import type { GameSummary } from 'common/types/ember'
import { CatalogError } from './astralCatalogError'
import { catalogCards } from './astralCards'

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

async function catalogText(response: Response, signal: AbortSignal) {
  const maxBytes = 4 * 1024 * 1024
  if (
    !response.ok ||
    !response.body ||
    Number(response.headers.get('content-length')) > maxBytes
  ) {
    await response.body?.cancel()
    if (response.status === 429) throw new CatalogError('rate')
    if ([401, 403].includes(response.status)) throw new CatalogError('denied')
    throw new CatalogError(response.ok ? 'format' : 'unavailable')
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
      if (bytes > maxBytes) throw new CatalogError('format')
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
  throw new CatalogError('format')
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

function searchGame(
  row: Record<string, unknown>,
  explicit: boolean
): AstralGame | undefined {
  const slug = row.slug ?? row.game_slug ?? row.gameSlug
  const name = row.name ?? row.title ?? row.game_name ?? row.gameName
  if (
    typeof slug !== 'string' ||
    !/^[a-z0-9][a-z0-9_-]{0,199}$/i.test(slug) ||
    /^(constructor|prototype)$/i.test(slug) ||
    typeof name !== 'string' ||
    !name.trim() ||
    name.length > 512 ||
    /\p{Cc}/u.test(name)
  )
    return
  const steam =
    row.steam_id ??
    row.steamId ??
    row.steam_app_id ??
    row.steamAppId ??
    row.steam_appid
  const id =
    typeof steam === 'number' || typeof steam === 'string' ? String(steam) : ''
  const steamId =
    /^[1-9]\d{0,9}$/.test(id) && Number(id) <= 0xffffffff ? id : undefined
  const platforms = Array.isArray(row.platforms)
    ? row.platforms
        .slice(0, 16)
        .filter(
          (p): p is string =>
            typeof p === 'string' && /^[a-z0-9 _-]{1,32}$/i.test(p)
        )
        .map((p) => p.trim().toLowerCase())
        .filter(Boolean)
    : []
  const file = row.file_size ?? row.fileSize
  const size =
    typeof file === 'string' &&
    file.length <= 64 &&
    /^\d+(?:\.\d+)?\s*[KMGT]?B$/i.test(file.trim())
      ? parseSize(file.trim())
      : (row.sizeBytes ?? row.size_bytes ?? file)
  const sizeBytes =
    typeof size === 'number' && Number.isSafeInteger(size) && size > 0
      ? size
      : undefined
  const image = (value: unknown) =>
    typeof value === 'string' && value.trim() && !value.startsWith('$')
      ? artwork(value)
      : undefined
  const cover = image(
    row.cover_image ?? row.coverImage ?? row.cover_url ?? row.coverUrl
  )
  const header = image(
    row.header_image ??
      row.headerImage ??
      row.header_url ??
      row.headerUrl ??
      row.capsuleUrl
  )
  // A category or navigation link may also have a slug and a title. Outside
  // an explicit game field, insist on a game-specific part of the model.
  if (
    !explicit &&
    !steamId &&
    !sizeBytes &&
    !(cover && header) &&
    !platforms.some((p) => /^(windows|linux|macos|mac|win32)$/.test(p))
  )
    return
  return {
    slug,
    title: name.trim(),
    steamId,
    containerId: '',
    platforms: platforms.length ? platforms : ['windows'],
    sizeBytes,
    coverUrl: cover || steamArt(steamId, 'library_600x900'),
    capsuleUrl: header || steamArt(steamId, 'header')
  }
}

function catalogModels(text: string) {
  const models = new Map<string, unknown>()
  const frames: string[] = []
  // Flight frames are pieces of one stream, including when a JSON string or
  // a row identifier straddles two scripts. Only decode JSON string literals.
  for (const match of text.matchAll(
    /\b(?:self|window)\.__next_f\.push\(\s*\[\s*1\s*,\s*("(?:[^"\\]|\\.)*")\s*\]\s*\)/g
  )) {
    if (frames.length >= 4096) break
    try {
      frames.push(JSON.parse(match[1]) as string)
    } catch {
      // A malformed frame need not invalidate later rows.
    }
  }
  const stream = (frames.length ? frames.join('') : text).trim()
  if (stream.startsWith('{') || stream.startsWith('[')) {
    try {
      models.set('', JSON.parse(stream) as unknown)
      return models
    } catch {
      // A stream can also contain multiple newline-separated JSON values.
    }
  }
  if (stream.startsWith('<')) return models
  let budget = 4096
  for (const [, id, body] of stream.matchAll(
    /^[ \t]*(?:([a-f0-9]{1,8}):[ \t]*J?)?([[{][^\r\n]*)/gim
  )) {
    if (--budget < 0) break
    try {
      models.set(id?.toLowerCase() ?? '#' + budget, JSON.parse(body) as unknown)
    } catch {
      // Skip non-model rows and incomplete fragments.
    }
  }
  return models
}

const gameField =
  /^(?:game|games|gameData|gameList|gamesData|gameInfo|gameDetails|gameCard|[a-z]{1,32}Games)$/i
const wrapper =
  /^(?:data|props|children|results|items|rows|node|nodes|edges|pages|list|entries|value|cards|content)$/i
const unrelated =
  /^(?:categories|genres|tags|navigation|links|users|authors|publishers|platforms|metadata|menu|__proto__|constructor|prototype)$/i

/** Extract catalog rows from JSON or Flight models without executing scripts. */
export function catalogRows(
  text: string,
  limit: number
): AstralGame[] | undefined {
  if (
    !text ||
    text.length > 4 * 1024 * 1024 ||
    !Number.isFinite(limit) ||
    limit < 1
  )
    return
  const models = catalogModels(text)
  const count = Math.min(100, Math.floor(limit))
  const games = new Map<string, AstralGame>()
  const seen = new Map<object, boolean>()
  let budget = 12000
  const root = models.get('')
  let empty = Array.isArray(root) && root.length === 0

  function visit(value: unknown, explicit: boolean, depth: number) {
    if (--budget < 0 || depth > 32 || games.size >= count) return
    if (typeof value === 'string') {
      // A list and its individual game props can arrive in separate rows.
      const ref = /^\$(?:L|@)?([0-9a-f]{1,8})$/i.exec(value)
      if (ref) visit(models.get(ref[1].toLowerCase()), explicit, depth + 1)
      return
    }
    if (!value || typeof value !== 'object') return
    // A later explicit game prop can identify a previously unlabelled row.
    if (seen.has(value) && (!explicit || seen.get(value))) return
    seen.set(value, explicit)
    if (Array.isArray(value)) {
      if (explicit && !value.length) empty = true
      for (const child of value) {
        if (budget <= 0 || games.size >= count) break
        visit(child, explicit, depth + 1)
      }
      return
    }
    const row = value as Record<string, unknown>
    const game = searchGame(row, explicit)
    if (game) {
      if (!games.has(game.slug)) games.set(game.slug, game)
      return
    }
    for (const key in row) {
      if (budget <= 0 || games.size >= count) break
      if (unrelated.test(key)) continue
      const field = key.replaceAll('_', '')
      visit(
        row[key],
        gameField.test(field) || (explicit && wrapper.test(field)),
        depth + 1
      )
    }
  }
  for (const model of models.values()) {
    if (budget <= 0 || games.size >= count) break
    visit(model, false, 0)
  }
  return games.size || empty ? [...games.values()] : undefined
}

/** Only follow same-site redirects of public, credential-free page requests.
 * Never forward a search term or a server action to a redirect target. */
async function catalogPage(path: string, signal: AbortSignal) {
  let url = new URL(path, SITE)
  for (let hop = 0; hop <= 2; hop++) {
    signal.throwIfAborted()
    const response = await astralFetch(url.href, {
      signal,
      credentials: 'omit',
      redirect: 'manual',
      headers: { accept: 'text/html,application/xhtml+xml,application/json' }
    })
    if (path === '/' && [404, 410].includes(response.status)) {
      await response.body?.cancel()
      return ''
    }
    if (![301, 302, 303, 307, 308].includes(response.status))
      return catalogText(response, signal)
    await response.body?.cancel()
    const location = response.headers.get('location')
    const next = location && URL.parse(location, url)
    if (!next || next.origin !== SITE || next.username || next.password)
      throw new CatalogError('unavailable')
    url = next
  }
  throw new CatalogError('unavailable')
}

function browseRows(page: string, count: number) {
  const rows = catalogRows(page, count)
  if (rows?.length) return rows
  const cards = catalogCards(page, count)
  return cards.length ? cards : rows
}

async function queryCatalog(
  term: string,
  count: number,
  deadline: AbortSignal
): Promise<AstralGame[]> {
  if (!term) {
    // A search page may require a title or contain no games. Browse the
    // landing page first, without depending on a blank search action.
    const home = await catalogPage('/', deadline)
    const listings = browseRows(home, count)
    if (listings) return listings
  }
  for (let attempt = 0; attempt < 2; attempt++) {
    deadline.throwIfAborted()
    let action =
      Date.now() - actionCache.at < ACTION_TTL ? actionCache.id : undefined
    if (!action || (!term && !attempt)) {
      // Discovery uses a fixed public URL. Keep the user's query in the POST.
      const page = await catalogPage(term ? '/search?q=a' : '/search', deadline)
      if (!term) {
        const initial = browseRows(page, count)
        if (initial) return initial
      }
      action ??= await searchAction(page, deadline)
    }
    const response = await astralFetch(SITE + '/search', {
      signal: deadline,
      credentials: 'omit',
      redirect: 'error',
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
    if (result) return result
    break
  }
  throw new CatalogError('format')
}

export async function astralSearch(
  query: string,
  limit = 24,
  signal?: AbortSignal
): Promise<AstralGame[]> {
  const timeout = AbortSignal.timeout(15_000)
  const deadline = signal ? AbortSignal.any([signal, timeout]) : timeout
  const count = Math.max(1, Math.min(100, Math.floor(limit)))
  try {
    const games = await queryCatalog(query.trim(), count, deadline)
    deadline.throwIfAborted()
    return games
  } catch (error) {
    signal?.throwIfAborted()
    if (timeout.aborted) throw new CatalogError('timeout')
    if (error instanceof CatalogError) throw error
    throw new CatalogError('network')
  }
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
