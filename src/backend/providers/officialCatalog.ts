import { z } from 'zod'
import type { GameDetail, GameSummary, PriceInfo } from 'common/types/ember'
import { imageUrl, plainText, type StoreId } from './officialData'

interface Offer {
  url: URL
  summary: GameSummary
  detail: GameDetail
  namespace?: string
}

const pageSize = 24
const cacheTime = 15 * 60 * 1000
const unavailable = 'This store is unreachable right now.'

function money(
  currency: string,
  finalCents: number,
  originalCents: number
): PriceInfo {
  const discount = originalCents > finalCents
  return {
    currency,
    finalCents,
    originalCents: discount ? originalCents : undefined,
    discountPercent: discount
      ? Math.round((1 - finalCents / originalCents) * 100)
      : undefined,
    available: true
  }
}

function gallery(urls: string[]): GameDetail['gallery'] {
  return urls.flatMap((candidate) => {
    const url = imageUrl(candidate)
    return url ? [{ url, kind: 'image' as const }] : []
  })
}

const gogMoney = z.object({
  amount: z.string().regex(/^\d+(\.\d+)?$/),
  currency: z.string().regex(/^[A-Z]{3}$/)
})
const named = z.object({ name: z.string() })
const gogProduct = z.object({
  id: z.string().regex(/^\d+$/),
  slug: z.string().regex(/^[a-z0-9_-]+$/i),
  title: z.string().min(1),
  price: z.object({ finalMoney: gogMoney, baseMoney: gogMoney.optional() }),
  coverVertical: z.string().optional(),
  coverHorizontal: z.string().optional(),
  galaxyBackgroundImage: z.string().optional(),
  logo: z.string().optional(),
  developers: z.array(z.string()).default([]),
  publishers: z.array(z.string()).default([]),
  screenshots: z.array(z.string()).default([]),
  genres: z.array(named).default([]),
  features: z.array(named).default([]),
  releaseDate: z.string().optional(),
  reviewsRating: z.number().optional(),
  reviewsCount: z.number().optional()
})

export function gogOffer(value: unknown): Offer | undefined {
  const parsed = gogProduct.safeParse(value)
  if (!parsed.success) return
  const p = parsed.data
  const { finalMoney, baseMoney } = p.price
  const summary: GameSummary = {
    id: p.id,
    provider: 'gog',
    title: p.title,
    coverUrl: imageUrl(p.coverVertical),
    capsuleUrl: imageUrl(p.coverHorizontal),
    heroUrl: imageUrl(p.galaxyBackgroundImage ?? p.coverHorizontal),
    logoUrl: imageUrl(p.logo),
    tags: p.genres.map((genre) => genre.name),
    owned: false,
    installed: false,
    price: money(
      finalMoney.currency,
      Math.round(Number(finalMoney.amount) * 100),
      Math.round(Number(baseMoney?.amount ?? finalMoney.amount) * 100)
    )
  }
  const detail: GameDetail = {
    ...summary,
    description: '',
    gallery: gallery(
      p.screenshots.map((url) => url.replace('_{formatter}', ''))
    ),
    genres: summary.tags,
    developers: p.developers,
    publishers: p.publishers,
    features: p.features.map((feature) => feature.name),
    languages: [],
    releaseDate: p.releaseDate?.replaceAll('.', '-'),
    reviewSummary:
      p.reviewsRating && p.reviewsCount
        ? {
            score: p.reviewsRating * 2,
            count: p.reviewsCount,
            label: p.reviewsRating / 10 + '/5'
          }
        : undefined
  }
  return {
    summary,
    detail,
    url: new URL('https://www.gog.com/en/game/' + p.slug)
  }
}

const epicOfferSchema = z.object({
  id: z.string().regex(/^[a-z0-9_-]+$/i),
  namespace: z.string(),
  title: z.string().min(1),
  description: z.string().nullish(),
  effectiveDate: z.string().nullish(),
  productSlug: z.string().nullish(),
  keyImages: z.array(z.object({ type: z.string(), url: z.string() })),
  catalogNs: z
    .object({
      mappings: z.array(
        z.object({ pageType: z.string(), pageSlug: z.string() })
      )
    })
    .nullish(),
  seller: named.nullish(),
  price: z.object({
    totalPrice: z.object({
      discountPrice: z.number().nonnegative(),
      originalPrice: z.number().nonnegative(),
      currencyCode: z.string().regex(/^[A-Z]{3}$/),
      currencyInfo: z
        .object({ decimals: z.number().int().min(0).max(4) })
        .nullish()
    })
  })
})

export function epicOffer(value: unknown): Offer | undefined {
  const parsed = epicOfferSchema.safeParse(value)
  if (!parsed.success) return
  const p = parsed.data
  const slug =
    p.catalogNs?.mappings.find((m) => m.pageType === 'productHome')?.pageSlug ??
    p.productSlug?.split('/')[0]
  if (!slug || !/^[a-z0-9_-]+$/i.test(slug)) return
  const price = p.price.totalPrice
  const scale = 10 ** (2 - (price.currencyInfo?.decimals ?? 2))
  const image = (...kinds: string[]) =>
    imageUrl(p.keyImages.find((item) => kinds.includes(item.type))?.url)
  const description = plainText(p.description ?? '')
  const summary: GameSummary = {
    id: 'offer-' + p.id,
    provider: 'epic',
    title: p.title,
    coverUrl: image('OfferImageTall', 'DieselGameBoxTall', 'Thumbnail'),
    capsuleUrl: image('OfferImageWide', 'DieselGameBox'),
    heroUrl: image('OfferImageWide', 'DieselStoreFrontWide', 'DieselGameBox'),
    logoUrl: image('DieselGameBoxLogo'),
    tags: [],
    tagline: description.slice(0, 240),
    owned: false,
    installed: false,
    price: money(
      price.currencyCode,
      Math.round(price.discountPrice * scale),
      Math.round(price.originalPrice * scale)
    )
  }
  const detail: GameDetail = {
    ...summary,
    description,
    gallery: gallery(
      p.keyImages.filter((i) => i.type === 'featuredMedia').map((i) => i.url)
    ),
    genres: [],
    developers: [],
    publishers: p.seller?.name ? [p.seller.name] : [],
    languages: [],
    releaseDate: p.effectiveDate ?? undefined
  }
  return {
    summary,
    detail,
    namespace: p.namespace,
    url: new URL('https://store.epicgames.com/p/' + slug)
  }
}

const epicQuery = `query CatalogSearch($country:String!, $count:Int!, $start:Int!, $keywords:String, $date:String!) {
  Catalog {
    searchStore(country:$country, count:$count, start:$start, keywords:$keywords, category:"games/edition/base", effectiveDate:$date, sortBy:"releaseDate", sortDir:"DESC") {
      elements {
        id title description effectiveDate namespace productSlug
        keyImages { type url }
        seller { name }
        catalogNs { mappings { pageType pageSlug } }
        price(country:$country) { totalPrice { discountPrice originalPrice currencyCode currencyInfo { decimals } } }
      }
    }
  }
}`

const epicResponse = z.object({
  data: z.object({
    Catalog: z.object({
      searchStore: z.object({ elements: z.array(z.unknown()) })
    })
  })
})
const gogResponse = z.object({ products: z.array(z.unknown()) })

export async function fetchOffers(
  store: StoreId,
  query: string,
  page: number,
  country: string,
  signal?: AbortSignal
) {
  const timeout = AbortSignal.timeout(10000)
  const requestSignal = signal ? AbortSignal.any([timeout, signal]) : timeout
  const start = Math.max(0, Math.trunc(page) - 1)
  if (store === 'epic') {
    let response = await fetch('https://launcher.store.epicgames.com/graphql', {
      method: 'POST',
      redirect: 'error',
      headers: {
        'content-type': 'application/json',
        'user-agent':
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) EpicGamesLauncher'
      },
      signal: requestSignal,
      body: JSON.stringify({
        query: epicQuery,
        variables: {
          country,
          count: pageSize,
          start: start * pageSize,
          keywords: query,
          date: '[,' + new Date().toISOString() + ']'
        }
      })
    })
    // Epic may challenge catalog requests. The public promotions feed still
    // provides real product pages and regional prices, but has no search API.
    if (response.status === 403 && !query && start === 0) {
      const promotions = new URL(
        'https://store-site-backend-static.ak.epicgames.com/freeGamesPromotions'
      )
      promotions.search = new URLSearchParams({
        locale: 'en-US',
        country,
        allowCountries: country
      }).toString()
      response = await fetch(promotions, {
        signal: requestSignal,
        redirect: 'error'
      })
    }
    if (!response.ok) throw new Error(unavailable)
    const data = epicResponse.parse(await response.json())
    return data.data.Catalog.searchStore.elements.flatMap(
      (item) => epicOffer(item) ?? []
    )
  }

  const currency: Record<string, string> = {
    AU: 'AUD',
    BR: 'BRL',
    CA: 'CAD',
    CN: 'CNY',
    GB: 'GBP',
    PL: 'PLN',
    DE: 'EUR',
    FR: 'EUR',
    ES: 'EUR',
    AT: 'EUR',
    IT: 'EUR',
    NL: 'EUR',
    PT: 'EUR'
  }
  const url = new URL('https://catalog.gog.com/v1/catalog')
  url.search = new URLSearchParams({
    limit: String(pageSize),
    order: query ? 'desc:score' : 'desc:trending',
    productType: 'in:game',
    page: String(start + 1),
    countryCode: country,
    locale: 'en-US',
    currencyCode: currency[country] ?? 'USD',
    ...(query ? { query } : {})
  }).toString()
  const response = await fetch(url, {
    signal: requestSignal,
    redirect: 'error'
  })
  if (!response.ok) throw new Error(unavailable)
  const data = gogResponse.parse(await response.json())
  return data.products.flatMap((item) => gogOffer(item) ?? [])
}

/** Only product IDs returned by this store can resolve to checkout URLs. */
export class Catalogue {
  private readonly offers = new Map<string, Offer>()
  private featured?: { expires: number; offers: Offer[] }

  get(id: string) {
    return this.offers.get(id)
  }

  async search(
    store: StoreId,
    query: string,
    page: number,
    country: string,
    signal?: AbortSignal
  ) {
    const featured = !query && page === 1
    if (featured && this.featured && Date.now() < this.featured.expires)
      return this.featured.offers
    const offers = await fetchOffers(store, query, page, country, signal)
    if (featured) this.featured = { expires: Date.now() + cacheTime, offers }
    for (const offer of offers) {
      this.offers.delete(offer.summary.id)
      this.offers.set(offer.summary.id, offer)
    }
    // Keep featured offers addressable when a long search session evicts older pages.
    while (this.offers.size > 320) {
      const id = this.offers.keys().next().value
      if (!id) break
      this.offers.delete(id)
    }
    for (const offer of this.featured?.offers ?? []) {
      if (!this.offers.has(offer.summary.id))
        this.offers.set(offer.summary.id, offer)
    }
    return offers
  }
}
