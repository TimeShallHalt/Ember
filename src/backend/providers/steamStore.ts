import { z } from 'zod'
import type {
  GameDetail,
  GameSummary,
  LocalGameInfo,
  PriceInfo,
  ProviderId
} from 'common/types/ember'
import { localCompatibility } from './localCompatibility'
import { localDrm } from './localDrm'
import { localJson } from './localHttp'
import type { SteamMetadata } from './steamMetadata'
import { steamAppDetails, steamDetail, steamSummary } from './steamMetadata'

const numericId = z.number().int().positive().max(0xffffffff)
const priceFields = z
  .object({
    currency: z.string().optional(),
    initial: z.number().optional(),
    final: z.number().optional(),
    original_price: z.number().optional(),
    final_price: z.number().optional(),
    discount_percent: z.number().optional()
  })
  .optional()
  .catch(undefined)

const searchItem = z.object({
  type: z.literal('app'),
  id: numericId,
  name: z.string().trim().min(1).max(250),
  price: priceFields,
  tiny_image: z.string().optional().catch(undefined),
  platforms: z
    .object({ linux: z.boolean().optional() })
    .optional()
    .catch(undefined)
})
const searchResponse = z.object({
  items: z.array(z.unknown()).default([])
})

const featuredItem = z.object({
  id: numericId,
  name: z.string().trim().min(1).max(250),
  type: z.number().optional().catch(undefined),
  discounted: z.boolean().optional().catch(undefined),
  discount_percent: z.number().optional().catch(undefined),
  original_price: z.number().optional().catch(undefined),
  final_price: z.number().optional().catch(undefined),
  currency: z.string().optional().catch(undefined),
  large_capsule_image: z.string().optional().catch(undefined),
  header_image: z.string().optional().catch(undefined),
  linux_available: z.boolean().optional().catch(undefined)
})
const featuredSection = z
  .object({ items: z.array(z.unknown()).default([]) })
  .optional()
  .catch(undefined)
const featuredResponse = z.object({
  specials: featuredSection,
  new_releases: featuredSection,
  top_sellers: featuredSection
})

const steamPage = (id: string) =>
  'https://store.steampowered.com/app/' + id + '/'
const assetBase = (id: string) =>
  'https://shared.akamai.steamstatic.com/store_item_assets/steam/apps/' + id
const addonName = /\b(?:demo|dlc|soundtrack|artbook|playtest)$/i

function priceInfo(
  fields:
    | {
        currency?: string
        initial?: number
        final?: number
        original_price?: number
        final_price?: number
        discount_percent?: number
      }
    | undefined
): PriceInfo | undefined {
  if (!fields) return
  const currency = fields.currency
  const final = fields.final ?? fields.final_price
  const original = fields.initial ?? fields.original_price
  if (!currency || !/^[A-Za-z]{3}$/.test(currency)) return
  if (typeof final !== 'number' || !Number.isFinite(final) || final < 0) return
  const finalCents = Math.round(final)
  const originalCents =
    typeof original === 'number' && Number.isFinite(original) && original >= 0
      ? Math.round(original)
      : finalCents
  const discount =
    typeof fields.discount_percent === 'number' &&
    Number.isFinite(fields.discount_percent)
      ? Math.round(fields.discount_percent)
      : originalCents > finalCents
        ? Math.round(((originalCents - finalCents) / originalCents) * 100)
        : 0
  return {
    currency: currency.toUpperCase(),
    finalCents,
    originalCents: originalCents > finalCents ? originalCents : undefined,
    discountPercent: discount > 0 && discount <= 100 ? discount : undefined,
    available: true
  }
}

function searchSummary(
  raw: unknown,
  provider: ProviderId = 'steam'
): GameSummary | undefined {
  const parsed = searchItem.safeParse(raw)
  if (!parsed.success) return
  const { data } = parsed
  if (addonName.test(data.name)) return
  const id = String(data.id)
  const cover = localImage(data.tiny_image, id)
  return {
    id,
    provider,
    title: data.name,
    tags: [],
    owned: false,
    installed: false,
    coverUrl: assetBase(id) + '/library_600x900.jpg',
    capsuleUrl: cover ?? assetBase(id) + '/capsule_616x353.jpg',
    heroUrl: assetBase(id) + '/header.jpg',
    price:
      priceInfo(data.price) ??
      (data.price
        ? undefined
        : { currency: 'USD', finalCents: 0, available: true })
  }
}

function localImage(raw: string | undefined, id: string): string | undefined {
  if (!raw || raw.length > 1500 || !URL.canParse(raw)) return
  const url = new URL(raw)
  if (
    url.protocol !== 'https:' ||
    !/(?:^|\.)steamstatic\.com$/i.test(url.hostname) ||
    url.pathname.split('/').includes(id) === false ||
    !/\.(?:jpe?g|webp|png)$/i.test(url.pathname)
  )
    return
  return url.href
}

function featuredSummary(
  raw: unknown,
  flags: { featured?: boolean; trending?: boolean },
  provider: ProviderId = 'steam'
): GameSummary | undefined {
  const parsed = featuredItem.safeParse(raw)
  if (!parsed.success) return
  const { data } = parsed
  if (addonName.test(data.name)) return
  const id = String(data.id)
  const capsule = localImage(data.large_capsule_image, id)
  const hero = localImage(data.header_image, id)
  return {
    id,
    provider,
    title: data.name,
    tags: [],
    owned: false,
    installed: false,
    coverUrl: assetBase(id) + '/library_600x900.jpg',
    capsuleUrl: capsule ?? assetBase(id) + '/capsule_616x353.jpg',
    heroUrl: hero ?? assetBase(id) + '/header.jpg',
    price: priceInfo({
      currency: data.currency,
      original_price: data.original_price,
      final_price: data.final_price,
      discount_percent: data.discounted ? data.discount_percent : 0
    }),
    ...flags
  }
}

const timeout = () => AbortSignal.timeout(7000)
const searchCache = new Map<string, { expires: number; games: GameSummary[] }>()
const searchTtl = 5 * 60 * 1000
const featuredCache = new Map<
  ProviderId,
  { expires: number; games: GameSummary[] }
>()
const featuredPending = new Map<ProviderId, Promise<GameSummary[]>>()
const featuredTtl = 10 * 60 * 1000

export async function steamStoreSearch(
  query: string,
  page = 1,
  signal?: AbortSignal,
  provider: ProviderId = 'steam'
): Promise<GameSummary[]> {
  const term = query.trim()
  if (!term || page > 1) return []
  const key = provider + ':' + term.toLowerCase()
  const now = Date.now()
  const cached = searchCache.get(key)
  if (cached && cached.expires > now) return cached.games
  const request = signal ? AbortSignal.any([signal, timeout()]) : timeout()
  const url =
    'https://store.steampowered.com/api/storesearch/?term=' +
    encodeURIComponent(term) +
    '&l=english&cc=US'
  const body = await localJson(url, request, 512 * 1024, {
    accept: 'application/json'
  })
  const parsed = searchResponse.parse(body)
  const seen = new Set<string>()
  const games: GameSummary[] = []
  for (const item of parsed.items) {
    const game = searchSummary(item, provider)
    if (!game || seen.has(game.id)) continue
    seen.add(game.id)
    games.push(game)
  }
  if (searchCache.size >= 64) searchCache.clear()
  searchCache.set(key, { expires: now + searchTtl, games })
  return games
}

export async function steamStoreCatalog(
  provider: ProviderId = 'steam'
): Promise<GameSummary[]> {
  const now = Date.now()
  const cached = featuredCache.get(provider)
  if (cached && cached.expires > now) return cached.games
  const pending = featuredPending.get(provider)
  if (pending) return pending
  const request = (async () => {
    try {
      const body = await localJson(
        'https://store.steampowered.com/api/featuredcategories?cc=US&l=english',
        timeout(),
        1024 * 1024,
        { accept: 'application/json' }
      )
      const parsed = featuredResponse.parse(body)
      const seen = new Set<string>()
      const games: GameSummary[] = []
      const add = (
        rows: unknown[],
        flags: { featured?: boolean; trending?: boolean }
      ) => {
        for (const row of rows) {
          const game = featuredSummary(row, flags, provider)
          if (!game || seen.has(game.id)) continue
          seen.add(game.id)
          games.push(game)
        }
      }
      add(parsed.specials?.items ?? [], { featured: true })
      add(parsed.top_sellers?.items ?? [], { trending: true })
      add(parsed.new_releases?.items ?? [], {})
      if (!games.length)
        throw new Error('The Steam store returned no featured games.')
      featuredCache.set(provider, {
        expires: Date.now() + featuredTtl,
        games
      })
      return games
    } finally {
      featuredPending.delete(provider)
    }
  })()
  featuredPending.set(provider, request)
  return request
}

function storeSummary(id: string, data: SteamMetadata): GameSummary {
  return steamSummary(id, data)
}

function storeInfo(
  id: string,
  data: SteamMetadata,
  compatibility: LocalGameInfo['compatibility']
): LocalGameInfo {
  const summary = storeSummary(id, data)
  return {
    status: 'matched',
    revision: 1,
    match: {
      source: 'steam',
      id,
      title: data.name,
      url: steamPage(id),
      coverUrl: summary.coverUrl,
      linux: data.platforms?.linux
    },
    compatibility,
    drm: localDrm({ source: 'steam', drmNotice: data.drm_notice })
  }
}

/** Store listing detail for an app ID that is not in the signed-in library. */
export async function steamStoreDetail(id: string): Promise<GameDetail> {
  const data = await steamAppDetails(id)
  if (!data || (data.type && data.type !== 'game'))
    throw new Error('This title is not available in the Steam store.')
  const summary = storeSummary(id, data)
  const compatibility = await localCompatibility(id)
  const game: GameSummary = {
    ...summary,
    localInfo: storeInfo(id, data, compatibility)
  }
  // Reuse the same detail mapping as library entries; details are cached.
  const detail = await steamDetail(game)
  return {
    ...detail,
    owned: false,
    installed: false,
    price: summary.price ?? detail.price,
    localInfo: game.localInfo
  }
}
