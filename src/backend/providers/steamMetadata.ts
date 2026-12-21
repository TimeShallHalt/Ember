import { setTimeout as delay } from 'node:timers/promises'
import { z } from 'zod'
import type {
  GameDetail,
  GameSummary,
  PriceInfo,
  ReqTier
} from 'common/types/ember'
import { localCatalogImage } from './localCatalog'
import { isAppId } from './steamLibrary'
import { readData, saveData } from './steamStorage'

const named = z.array(z.object({ description: z.string() })).default([])
const specs = z
  .object({
    minimum: z.string().optional(),
    recommended: z.string().optional()
  })
  .optional()
  .catch(undefined)
const price = z
  .object({
    currency: z.string().optional(),
    initial: z.number().optional(),
    final: z.number().optional(),
    discount_percent: z.number().optional()
  })
  .optional()
  .catch(undefined)
const platforms = z
  .object({
    windows: z.boolean().optional(),
    mac: z.boolean().optional(),
    linux: z.boolean().optional()
  })
  .optional()
  .catch(undefined)
const movie = z
  .object({
    id: z.number().optional(),
    name: z.string().optional(),
    thumbnail: z.string().optional(),
    webm: z.record(z.string(), z.string()).optional().catch(undefined),
    mp4: z.record(z.string(), z.string()).optional().catch(undefined)
  })
  .optional()
  .catch(undefined)
const metadata = z.object({
  steam_appid: z.number(),
  type: z.string().optional().catch(undefined),
  name: z.string(),
  short_description: z.string().default(''),
  about_the_game: z.string().default(''),
  developers: z.array(z.string()).default([]),
  publishers: z.array(z.string()).default([]),
  release_date: z
    .object({ date: z.string().optional() })
    .optional()
    .catch(undefined),
  genres: named,
  categories: named,
  pc_requirements: specs,
  linux_requirements: specs,
  supported_languages: z.string().default(''),
  screenshots: z.array(z.object({ path_full: z.string() })).default([]),
  drm_notice: z.string().optional().catch(undefined),
  platforms,
  price_overview: price,
  is_free: z.boolean().optional().catch(undefined),
  header_image: z.string().optional().catch(undefined),
  capsule_image: z.string().optional().catch(undefined),
  movies: z.array(movie).default([])
})
export type SteamMetadata = z.infer<typeof metadata>

const steamAsset =
  /^https:\/\/(?:[a-z0-9-]+\.)+steamstatic\.com\/.+\.(?:jpe?g|webp|png)$/i
const steamVideo =
  /^https:\/\/(?:[a-z0-9-]+\.)+steamstatic\.com\/.+\.(?:mp4|webm)$/i

export function plainText(html: string): string {
  return html
    .replace(/<[^>]*>/g, '')
    .replace(/&quot;/g, '"')
    .replace(/&#(?:039|39);/g, "'")
    .replace(/&nbsp;/g, ' ')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&')
    .trim()
}

function requirements(data: z.infer<typeof specs>) {
  const tiers: ReqTier[] = []
  for (const tier of ['minimum', 'recommended'] as const) {
    const html = data?.[tier]
    if (!html) continue
    const rows: [string, string][] = []
    for (const item of html.split(/<br\s*\/?>|<\/li>/i)) {
      const text = plainText(item)
      const split = text.indexOf(':')
      if (split > 0 && split < text.length - 1) {
        rows.push([
          text.slice(0, split).replace(/ \*$/, ''),
          text.slice(split + 1).trim()
        ])
      }
    }
    if (rows.length) tiers.push({ tier, specs: Object.fromEntries(rows) })
  }
  return tiers.length ? tiers : undefined
}

export function steamPrice(data?: SteamMetadata): PriceInfo | undefined {
  if (!data) return
  const currency = data.price_overview?.currency
  if (data.is_free)
    return {
      currency:
        currency && /^[A-Za-z]{3}$/.test(currency)
          ? currency.toUpperCase()
          : 'USD',
      finalCents: 0,
      available: true
    }
  const overview = data.price_overview
  if (
    !overview ||
    !overview.currency ||
    !/^[A-Za-z]{3}$/.test(overview.currency) ||
    typeof overview.final !== 'number' ||
    !Number.isFinite(overview.final) ||
    overview.final < 0 ||
    typeof overview.initial !== 'number' ||
    !Number.isFinite(overview.initial) ||
    overview.initial < 0
  )
    return
  const finalCents = Math.round(overview.final)
  const originalCents = Math.round(overview.initial)
  const discount = Number.isFinite(overview.discount_percent)
    ? Math.round(overview.discount_percent || 0)
    : originalCents > finalCents
      ? Math.round(((originalCents - finalCents) / originalCents) * 100)
      : 0
  return {
    currency: overview.currency.toUpperCase(),
    finalCents,
    originalCents: originalCents > finalCents ? originalCents : undefined,
    discountPercent: discount > 0 && discount <= 100 ? discount : undefined,
    available: true
  }
}

export function steamGallery(data?: SteamMetadata): GameDetail['gallery'] {
  if (!data) return []
  const items: GameDetail['gallery'] = []
  for (const shot of data.screenshots.slice(0, 24)) {
    if (!steamAsset.test(shot.path_full)) continue
    items.push({ url: shot.path_full, kind: 'image' })
  }
  for (const clip of data.movies) {
    if (!clip) continue
    const candidate =
      clip.mp4?.max || clip.mp4?.['480'] || clip.webm?.max || clip.webm?.['480']
    if (candidate && steamVideo.test(candidate))
      items.push({ url: candidate, kind: 'video' })
  }
  return items
}

export function steamSummary(id: string, data: SteamMetadata): GameSummary {
  const base =
    'https://shared.akamai.steamstatic.com/store_item_assets/steam/apps/' + id
  const capsule = localCatalogImage(data.capsule_image, 'steam')
  const hero = localCatalogImage(data.header_image, 'steam')
  return {
    id,
    provider: 'steam',
    title: data.name,
    tags: data.genres.map((genre) => genre.description).filter(Boolean),
    owned: false,
    installed: false,
    coverUrl: base + '/library_600x900.jpg',
    capsuleUrl: capsule ?? base + '/capsule_616x353.jpg',
    heroUrl: hero ?? base + '/header.jpg',
    price: steamPrice(data)
  }
}

function detail(game: GameSummary, data?: SteamMetadata): GameDetail {
  const genres = data?.genres.map((item) => item.description) ?? []
  const capsule = localCatalogImage(data?.capsule_image, 'steam')
  const hero = localCatalogImage(data?.header_image, 'steam')
  return {
    ...game,
    title: data?.name || game.title,
    description:
      plainText(data?.about_the_game || '') ||
      plainText(data?.short_description || ''),
    gallery: steamGallery(data),
    developers: data?.developers || [],
    publishers: data?.publishers || [],
    releaseDate: data?.release_date?.date,
    genres,
    tags: genres,
    features: data?.categories.map((item) => item.description),
    languages: plainText((data?.supported_languages || '').split(/<br/i)[0])
      .replace(/\*/g, '')
      .split(',')
      .map((lang) => lang.trim())
      .filter(Boolean),
    requirements: {
      windows: requirements(data?.pc_requirements),
      linux: requirements(data?.linux_requirements)
    },
    coverUrl: game.coverUrl,
    capsuleUrl: capsule ?? game.capsuleUrl,
    heroUrl: hero ?? game.heroUrl,
    price: steamPrice(data) ?? game.price
  }
}

const cachedMetadata = z.object({
  fetchedAt: z.number(),
  data: metadata.nullable()
})
const ttl = 24 * 60 * 60 * 1000
const pending = new Map<string, Promise<SteamMetadata | undefined>>()
let nextRequest = 0
let backoffUntil = 0

async function request(id: string): Promise<SteamMetadata | undefined> {
  const name = 'detail-' + id + '.json'
  const cached = cachedMetadata.safeParse(await readData(name))
  const record = cached.success ? cached.data : undefined
  const stale =
    record?.data?.steam_appid === Number(id) ? record.data : undefined
  const now = Date.now()
  if (record && now >= record.fetchedAt && now < record.fetchedAt + ttl)
    return stale
  if (now < backoffUntil || nextRequest > now + 5000) return stale
  // Per-process reservation, including hover prefetches. Never queue a whole library.
  const slot = Math.max(now, nextRequest)
  nextRequest = slot + 1600
  if (slot > now) await delay(slot - now)
  if (Date.now() < backoffUntil) return stale

  try {
    const response = await fetch(
      'https://store.steampowered.com/api/appdetails?appids=' + id,
      {
        redirect: 'error',
        signal: AbortSignal.timeout(7000)
      }
    )
    if (response.status === 429) {
      backoffUntil = Date.now() + 60000
      return stale
    }
    if (!response.ok) return stale
    const body = (await response.json()) as Record<string, unknown>
    const entry = body?.[id] as
      | { success?: unknown; data?: unknown }
      | undefined
    let data: SteamMetadata | undefined
    if (entry?.success === true) {
      const parsed = metadata.safeParse(entry.data)
      if (parsed.success && parsed.data.steam_appid === Number(id))
        data = parsed.data
    }
    await saveData(name, { fetchedAt: Date.now(), data }).catch(() => undefined)
    return data || undefined
  } catch {
    return stale
  }
}

/** Public store detail, sharing the same pacing and 24-hour disk cache. */
export async function steamAppDetails(
  id: string
): Promise<SteamMetadata | undefined> {
  if (!isAppId(id)) return undefined
  let result = pending.get(id)
  if (!result) {
    result = request(id).finally(() => pending.delete(id))
    pending.set(id, result)
  }
  return result
}

export async function steamDetail(game: GameSummary): Promise<GameDetail> {
  if (!isAppId(game.id)) throw new Error('Invalid Steam game ID.')
  return detail(game, await steamAppDetails(game.id))
}
