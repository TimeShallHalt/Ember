import { z } from 'zod'
import type {
  GameDetail,
  LocalGameCandidate,
  ReqTier
} from 'common/types/ember'
import { localJson } from './localHttp'
import { localSearchTitle, sameLocalTitle } from './localMatch'
import { plainText } from './officialData'

export type LocalCatalogCandidate = LocalGameCandidate
export interface LocalCatalogRecord extends LocalCatalogCandidate {
  fields: Partial<GameDetail>
  drmNotice?: string
}

const unavailable = 'Game information is temporarily unavailable.'
const mismatch = 'This listing does not match an available game.'
const numericId = z.number().int().positive().max(0xffffffff)
const textId = z
  .string()
  .regex(/^[1-9]\d{0,9}$/)
  .refine((id) => Number(id) <= 0xffffffff)
const title = z.string().trim().min(1).max(250).transform(plainText)
const linux = z.object({ linux: z.boolean() }).optional().catch(undefined)
const steamApp = z.object({
  id: numericId,
  name: title,
  type: z.literal('app'),
  platforms: linux,
  streamingvideo: z.literal(false).optional()
})
const gogGame = z.object({
  id: textId,
  title,
  slug: z.string().regex(/^[a-z0-9_-]{1,200}$/i),
  productType: z.literal('game'),
  productState: z.string().optional(),
  coverVertical: z.string().optional(),
  operatingSystems: z.array(z.string()).optional()
})
const steamImage = (id: string, file: string) =>
  'https://shared.akamai.steamstatic.com/store_item_assets/steam/apps/' +
  id +
  '/' +
  file
const steamPage = (id: string) =>
  'https://store.steampowered.com/app/' + id + '/'

export function localCatalogImage(
  raw: string | undefined,
  source: LocalGameCandidate['source']
) {
  if (!raw || raw.length > 1500 || !URL.canParse(raw)) return
  const url = new URL(raw.replace('_{formatter}', ''))
  const host =
    source === 'steam'
      ? /^(?:[a-z0-9-]+\.)+steamstatic\.com$/
      : /^images(?:-\d+)?\.gog-statics\.com$/
  if (
    url.protocol !== 'https:' ||
    url.username ||
    url.password ||
    url.port ||
    !host.test(url.hostname) ||
    !/\.(?:jpe?g|webp|png)$/i.test(url.pathname)
  )
    return
  return url.href
}

function gallery(
  raw: string[],
  source: LocalGameCandidate['source']
): GameDetail['gallery'] {
  return raw.slice(0, 24).flatMap((entry) => {
    const url = localCatalogImage(entry, source)
    return url ? [{ url, kind: 'image' as const }] : []
  })
}

function steamCandidate(raw: unknown): LocalGameCandidate | undefined {
  const parsed = steamApp.safeParse(raw)
  if (!parsed.success) return
  const { data } = parsed
  // Store search uses "app" for base games and add-ons alike. Recheck the
  // selected record's exact type in appdetails before applying any metadata.
  if (
    !data.name ||
    /\b(?:demo|dlc|soundtrack|artbook|playtest)$/i.test(data.name)
  )
    return
  const id = String(data.id)
  return {
    source: 'steam',
    id,
    title: data.name,
    url: steamPage(id),
    coverUrl: steamImage(id, 'library_600x900.jpg'),
    linux: data.platforms?.linux
  }
}

function gogCandidate(raw: unknown): LocalGameCandidate | undefined {
  const parsed = gogGame.safeParse(raw)
  if (!parsed.success) return
  const { data } = parsed
  if (!data.title || data.productState === 'unavailable') return
  return {
    source: 'gog',
    id: data.id,
    title: data.title,
    url: 'https://www.gog.com/en/game/' + data.slug,
    coverUrl: localCatalogImage(data.coverVertical, 'gog'),
    linux: data.operatingSystems?.includes('linux')
  }
}

const searches = new Map<
  string,
  { expires: number; items: LocalGameCandidate[] }
>()
const rows = z.array(z.unknown()).max(100)
async function findGames(
  source: LocalGameCandidate['source'],
  query: string,
  signal: AbortSignal
) {
  const key = source + ':' + query.toLowerCase()
  const cached = searches.get(key)
  if (cached && Date.now() < cached.expires) return cached.items
  const steam = source === 'steam'
  const url = new URL(
    steam
      ? 'https://store.steampowered.com/api/storesearch/'
      : 'https://catalog.gog.com/v1/catalog'
  )
  url.search = new URLSearchParams(
    steam
      ? { term: query, l: 'english', cc: 'US' }
      : {
          query,
          limit: '12',
          order: 'desc:score',
          productType: 'in:game',
          page: '1',
          countryCode: 'US',
          locale: 'en-US',
          currencyCode: 'USD'
        }
  ).toString()
  const data = await localJson(url.href, signal, 1024 * 1024)
  const candidates = steam
    ? z.object({ items: rows }).parse(data).items
    : z.object({ products: rows }).parse(data).products
  const unique = new Map<string, LocalGameCandidate>()
  for (const raw of candidates.slice(0, 12)) {
    const item = steam ? steamCandidate(raw) : gogCandidate(raw)
    if (item) unique.set(item.id, item)
  }
  const items = [...unique.values()]
  // The metadata service persists selected games and paces library scans.
  // Keep recent manual searches in memory only, separately per store.
  searches.delete(key)
  if (searches.size >= 128) searches.delete(searches.keys().next().value ?? '')
  searches.set(key, { expires: Date.now() + 5 * 60 * 1000, items })
  return items
}

function deadline(signal?: AbortSignal) {
  const timeout = AbortSignal.timeout(7000)
  return signal ? AbortSignal.any([signal, timeout]) : timeout
}

/** Only the sanitized game title reaches the two public catalogs. */
export async function searchLocalCatalog(
  input: string,
  signal?: AbortSignal
): Promise<LocalCatalogCandidate[]> {
  signal?.throwIfAborted()
  const query = localSearchTitle(input)
  if (!query) return []
  const request = deadline(signal)
  const results = await Promise.allSettled([
    findGames('steam', query, request),
    findGames('gog', query, request)
  ])
  signal?.throwIfAborted()
  if (results.every((result) => result.status === 'rejected'))
    throw new Error(unavailable)
  return results.flatMap((result) =>
    result.status === 'fulfilled'
      ? result.value.map((item) => ({ ...item }))
      : []
  )
}

const list = z.array(z.string()).catch([])
const details = z.array(z.object({ description: z.string() })).catch([])
function prose(html: string) {
  return plainText(
    html.replace(/<br\s*\/?>|<\/(?:p|div|li|h[1-6])>/gi, ' ')
  ).slice(0, 5000)
}
function clean(values: string[]) {
  const names = values
    .slice(0, 60)
    .map((value) => plainText(value).slice(0, 500))
  return [...new Set(names.filter(Boolean))]
}
const specs = z
  .object({
    minimum: z.string().optional(),
    recommended: z.string().optional()
  })
  .optional()
  .catch(undefined)

function addTier(
  tiers: ReqTier[],
  tier: ReqTier['tier'],
  entries: [string, string][]
) {
  if (tiers.some((item) => item.tier === tier)) return
  const rows = entries
    .filter(
      ([key, value]) =>
        key &&
        key.length <= 128 &&
        value &&
        value.length <= 2048 &&
        !['__proto__', 'constructor', 'prototype'].includes(key)
    )
    .slice(0, 32)
  if (rows.length) tiers.push({ tier, specs: Object.fromEntries(rows) })
}

function steamSpecs(data: z.infer<typeof specs>) {
  const tiers: ReqTier[] = []
  for (const tier of ['minimum', 'recommended'] as const) {
    const html = data?.[tier]
    if (!html) continue
    const entries: [string, string][] = []
    for (const line of html.split(/<br\s*\/?>|<\/li>/i)) {
      const text = plainText(line)
      const split = text.indexOf(':')
      if (split > 0 && split + 1 < text.length)
        entries.push([
          text.slice(0, split).replace(/ \*$/, ''),
          text.slice(split + 1).trim()
        ])
    }
    addTier(tiers, tier, entries)
  }
  return tiers.length ? tiers : undefined
}

const steamRecord = z.object({
  success: z.literal(true),
  data: z.object({
    type: z.literal('game'),
    steam_appid: numericId,
    name: title.refine(
      (name) => !!name && !/[\p{Cc}\u202a-\u202e\u2066-\u2069]/u.test(name)
    ),
    short_description: z.string().catch(''),
    about_the_game: z.string().catch(''),
    platforms: linux,
    drm_notice: z.string().optional().catch(undefined),
    header_image: z.string().optional(),
    screenshots: z.array(z.object({ path_full: z.string() })).catch([]),
    developers: list,
    publishers: list,
    genres: details,
    categories: details,
    supported_languages: z.string().catch(''),
    release_date: z.object({ date: z.string() }).optional(),
    pc_requirements: specs,
    linux_requirements: specs
  })
})

function steamDetails(
  id: string,
  raw: unknown,
  candidate?: LocalGameCandidate
): LocalCatalogRecord {
  const entry = z.record(z.unknown()).parse(raw)[id]
  const { data } = steamRecord.parse(entry)
  if (
    String(data.steam_appid) !== id ||
    (candidate && !matches(candidate.title, data.name))
  )
    throw new Error(mismatch)
  const genres = clean(data.genres.map((x) => x.description))
  const coverUrl = steamImage(id, 'library_600x900.jpg')
  const short = prose(data.short_description)
  const description = prose(data.about_the_game) || short
  return {
    source: 'steam',
    id,
    title: data.name,
    url: steamPage(id),
    coverUrl,
    linux: data.platforms?.linux ?? candidate?.linux,
    drmNotice: data.drm_notice?.slice(0, 2000),
    fields: {
      coverUrl,
      capsuleUrl: localCatalogImage(data.header_image, 'steam'),
      heroUrl: steamImage(id, 'library_hero.jpg'),
      gallery: gallery(
        data.screenshots.map((x) => x.path_full),
        'steam'
      ),
      description,
      tagline: (short || description).slice(0, 240),
      developers: clean(data.developers),
      publishers: clean(data.publishers),
      genres,
      tags: genres,
      features: clean(data.categories.map((x) => x.description)),
      languages: clean(
        data.supported_languages.split(/<br/i)[0].replaceAll('*', '').split(',')
      ),
      releaseDate:
        plainText(data.release_date?.date).slice(0, 128) || undefined,
      requirements: {
        windows: steamSpecs(data.pc_requirements),
        linux: steamSpecs(data.linux_requirements)
      }
    }
  }
}

const link = z.object({ href: z.string() })
const named = z.array(z.object({ name: z.string() })).catch([])
const operatingSystems = z
  .array(
    z.object({
      operatingSystem: z.object({ name: z.string() }),
      systemRequirements: z
        .array(
          z.object({
            type: z.string(),
            requirements: z
              .array(z.object({ name: z.string(), description: z.string() }))
              .catch([])
          })
        )
        .catch([])
    })
  )
  .optional()
  .catch(undefined)

function gogSpecs(systems: z.infer<typeof operatingSystems>, os: string) {
  const tiers: ReqTier[] = []
  const selected = systems?.find((item) => item.operatingSystem.name === os)
  for (const { type, requirements } of selected?.systemRequirements ?? []) {
    if (type !== 'minimum' && type !== 'recommended') continue
    const entries = requirements.map((item): [string, string] => [
      plainText(item.name).replace(/:$/, ''),
      plainText(item.description)
    ])
    addTier(tiers, type, entries)
  }
  return tiers.length ? tiers : undefined
}

const gogRecord = z.object({
  releaseStatus: z.string(),
  overview: z.string().catch(''),
  description: z.string().catch(''),
  _links: z.object({
    store: link,
    boxArtImage: link.optional(),
    backgroundImage: link.optional(),
    galaxyBackgroundImage: link.optional(),
    logo: link.optional()
  }),
  _embedded: z.object({
    productType: z.literal('GAME'),
    product: z.object({
      id: numericId,
      title,
      isSecret: z.literal(false).optional(),
      globalReleaseDate: z.string().nullish()
    }),
    screenshots: z
      .array(z.object({ _links: z.object({ self: link }) }))
      .catch([]),
    localizations: z
      .array(
        z.object({
          _embedded: z.object({ language: z.object({ name: z.string() }) })
        })
      )
      .catch([]),
    publishers: named,
    developers: named,
    tags: named,
    features: named,
    supportedOperatingSystems: operatingSystems
  })
})

function gogDetails(
  candidate: LocalGameCandidate,
  raw: unknown
): LocalCatalogRecord {
  const { id } = candidate
  const {
    _links: links,
    _embedded: data,
    releaseStatus,
    overview,
    description
  } = gogRecord.parse(raw)
  const { product, supportedOperatingSystems: systems } = data
  const url = links.store.href
  if (
    releaseStatus === 'unavailable' ||
    String(product.id) !== id ||
    !matches(candidate.title, product.title) ||
    !/^https:\/\/www\.gog\.com\/en\/game\/[a-z0-9_-]{1,200}$/i.test(url)
  )
    throw new Error(mismatch)
  const coverUrl = localCatalogImage(
    links.boxArtImage?.href ?? candidate.coverUrl,
    'gog'
  )
  const capsuleUrl = localCatalogImage(links.backgroundImage?.href, 'gog')
  const genres = clean(data.tags.map((x) => x.name))
  const summary = prose(overview)
  const full = prose(description) || summary
  return {
    source: 'gog',
    id,
    title: product.title,
    url,
    coverUrl,
    linux:
      systems?.some((item) => item.operatingSystem.name === 'linux') ??
      candidate.linux,
    fields: {
      coverUrl,
      capsuleUrl,
      logoUrl: localCatalogImage(links.logo?.href, 'gog'),
      heroUrl:
        localCatalogImage(links.galaxyBackgroundImage?.href, 'gog') ??
        capsuleUrl,
      gallery: gallery(
        data.screenshots.map((x) => x._links.self.href),
        'gog'
      ),
      description: full,
      tagline: (summary || full).slice(0, 240),
      genres,
      tags: genres,
      developers: clean(data.developers.map((x) => x.name)),
      publishers: clean(data.publishers.map((x) => x.name)),
      features: clean(data.features.map((x) => x.name)),
      languages: clean(
        data.localizations.map((x) => x._embedded.language.name)
      ),
      releaseDate: product.globalReleaseDate?.slice(0, 10),
      requirements: {
        windows: gogSpecs(systems, 'windows'),
        linux: gogSpecs(systems, 'linux')
      }
    }
  }
}

function matches(expected: string, actual: string) {
  return (
    Boolean(actual) && (expected === actual || sameLocalTitle(expected, actual))
  )
}

/** Resolve only typed game listings. Local identity, launch, ownership and
 * purchase fields are deliberately absent from the returned field patch. */
async function loadDetails(
  source: LocalCatalogCandidate['source'],
  id: string,
  read: (raw: unknown) => LocalCatalogRecord,
  signal?: AbortSignal
): Promise<LocalCatalogRecord> {
  signal?.throwIfAborted()
  if ((source !== 'steam' && source !== 'gog') || !textId.safeParse(id).success)
    throw new Error(mismatch)
  const url =
    source === 'steam'
      ? 'https://store.steampowered.com/api/appdetails?appids=' +
        id +
        '&l=english&cc=US'
      : 'https://api.gog.com/v2/games/' + id + '?locale=en-US'
  try {
    const raw = await localJson(url, deadline(signal), 2 * 1024 * 1024)
    signal?.throwIfAborted()
    return read(raw)
  } catch (error) {
    signal?.throwIfAborted()
    if (
      error instanceof z.ZodError ||
      (error instanceof Error && error.message === mismatch)
    )
      throw new Error(mismatch)
    throw new Error(unavailable)
  }
}

export function loadLocalCatalog(
  candidate: LocalCatalogCandidate,
  signal?: AbortSignal
): Promise<LocalCatalogRecord> {
  const { source, id } = candidate
  return loadDetails(
    source,
    id,
    (raw) =>
      source === 'steam'
        ? steamDetails(id, raw, candidate)
        : gogDetails(candidate, raw),
    signal
  )
}

/** A validated offline index identifies the game by ID. The executable and
 * directory names never enter the query or supply the catalog display title. */
export function loadIndexedSteamGame(
  appId: string,
  signal?: AbortSignal
): Promise<LocalCatalogRecord> {
  return loadDetails('steam', appId, (raw) => steamDetails(appId, raw), signal)
}
