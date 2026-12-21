import { epicOffer, gogOffer, Catalogue } from '../officialCatalog'
import {
  bytes,
  libraryDetail,
  libraryEntry,
  libraryGame
} from '../officialData'
import { allProviders, getProvider, registerProvider } from '../registry'
import type { GameInfo } from 'common/types'
import type { Provider } from '../types'

const sample: GameInfo = {
  runner: 'legendary',
  app_name: 'game',
  title: 'Test game',
  install: { install_path: '/games/test', install_size: '3.5 GiB' },
  is_installed: true,
  art_cover: 'https://example.com/wide.jpg',
  art_square: 'https://example.com/portrait.jpg',
  cloud_save_enabled: true,
  canRunOffline: true,
  extra: {
    reqs: [{ title: 'GPU', minimum: '2 GB', recommended: '4 GB' }],
    about: {
      description: '<b>Adventure</b> &amp; strategy',
      shortDescription: 'Strategy'
    }
  }
}

describe('SPI registry', () => {
  it('isolates enumeration and rejects unknown and duplicate IDs', () => {
    const adapter: Provider = {
      id: 'epic',
      displayName: 'Epic Games',
      capabilities: new Set(['library']),
      listLibrary: jest.fn(),
      search: jest.fn(),
      getDetail: jest.fn(),
      getLibraryEntry: jest.fn(),
      authenticate: jest.fn(),
      disconnect: jest.fn(),
      refreshAccount: jest.fn(),
      install: jest.fn(),
      update: jest.fn(),
      uninstall: jest.fn(),
      launch: jest.fn()
    }
    expect(() => getProvider('epic')).toThrow('unknown provider epic')
    registerProvider(adapter)
    expect(getProvider('epic')).toBe(adapter)
    expect(() => registerProvider(adapter)).toThrow(
      'provider epic already registered'
    )
    allProviders().pop()
    expect(allProviders()).toEqual([adapter])
  })
})

describe('manager records', () => {
  it('maps play time, artwork, binary units, settings and requirements without exposing raw manager objects', () => {
    const summary = libraryGame('epic', sample, {
      lastPlayed: '2026-01-01T13:00:00Z',
      totalPlayed: 35
    })
    expect(summary).toMatchObject({
      title: 'Test game',
      sizeBytes: 3.5 * 1024 ** 3,
      playtimeMinutes: 35,
      heroUrl: sample.art_cover,
      coverUrl: sample.art_square,
      owned: true,
      installed: true
    })
    expect(summary).not.toHaveProperty('install')
    expect(libraryEntry(summary, sample, true)).toMatchObject({
      installPath: '/games/test',
      updateAvailable: true,
      playtimeMinutes: 35
    })
    expect(libraryDetail(summary, sample, sample.extra, [])).toMatchObject({
      description: 'Adventure & strategy',
      requirements: {
        windows: [
          { tier: 'minimum', specs: { GPU: '2 GB' } },
          { tier: 'recommended', specs: { GPU: '4 GB' } }
        ]
      },
      features: ['Cloud saves', 'Offline play']
    })
    expect(bytes('?? MB')).toBeUndefined()
    expect(bytes(600)).toBe(600)
    expect(bytes('1.25MB')).toBe(1310720)
  })
})

const gog = {
  id: '100000',
  slug: 'some_game',
  title: 'Some Game',
  price: {
    finalMoney: { amount: '5.29', currency: 'GBP' },
    baseMoney: { amount: '10.58', currency: 'GBP' }
  },
  storeLink: 'https://example.com/redirection',
  screenshots: [
    'https://images.gog-statics.com/test_{formatter}.jpg',
    'file:///etc/passwd'
  ]
}
const epic = {
  id: 'offer123',
  title: 'A Game',
  namespace: 'test',
  catalogNs: { mappings: [{ pageType: 'productHome', pageSlug: 'a-game' }] },
  price: {
    totalPrice: {
      originalPrice: 4000,
      discountPrice: 3000,
      currencyCode: 'JPY',
      currencyInfo: { decimals: 0 }
    }
  },
  keyImages: [{ type: 'OfferImageWide', url: 'https://cdn1.epicgames.com/art' }]
}

describe('official storefronts', () => {
  it('uses server-resolved slugs and decimal-aware prices', () => {
    const one = gogOffer(gog)
    expect(one?.url.href).toBe('https://www.gog.com/en/game/some_game')
    expect(one?.summary.price).toMatchObject({
      finalCents: 529,
      originalCents: 1058,
      discountPercent: 50
    })
    expect(one?.detail.gallery).toEqual([
      { url: 'https://images.gog-statics.com/test.jpg', kind: 'image' }
    ])
    const two = epicOffer(epic)
    expect(two?.url.href).toBe('https://store.epicgames.com/p/a-game')
    expect(two?.summary.price).toMatchObject({
      finalCents: 300000,
      currency: 'JPY',
      discountPercent: 25
    })
    expect(two?.summary.owned).toBe(false)
    expect(two?.summary.heroUrl).toBe('https://cdn1.epicgames.com/art')
  })

  it('rejects malformed offers before they reach checkout', () => {
    expect(gogOffer({ ...gog, slug: '../account' })).toBeUndefined()
    expect(
      epicOffer({
        ...epic,
        catalogNs: null,
        productSlug: 'https://example.com'
      })
    ).toBeUndefined()
    expect(epicOffer({ ...epic, price: {} })).toBeUndefined()
  })

  it('caches featured offers and never trusts a URL supplied as an ID', async () => {
    const request = jest
      .spyOn(globalThis, 'fetch')
      .mockResolvedValue(Response.json({ products: [gog] }))
    try {
      const catalogue = new Catalogue()
      expect(await catalogue.search('gog', '', 1, 'GB')).toHaveLength(1)
      await catalogue.search('gog', '', 1, 'GB')
      expect(request).toHaveBeenCalledTimes(1)
      expect(catalogue.get(gog.storeLink)).toBeUndefined()
      expect(catalogue.get(gog.id)?.summary.id).toBe(gog.id)
    } finally {
      request.mockRestore()
    }
  })
})

it('falls back to regional Epic promotions only for the first browse page', async () => {
  const request = jest
    .spyOn(globalThis, 'fetch')
    .mockResolvedValueOnce(new Response(null, { status: 403 }))
    .mockResolvedValueOnce(
      Response.json({
        data: { Catalog: { searchStore: { elements: [epic] } } }
      })
    )
    .mockResolvedValueOnce(new Response(null, { status: 403 }))
  try {
    const catalogue = new Catalogue()
    const offers = await catalogue.search('epic', '', 1, 'JP')
    expect(offers[0].url.href).toBe('https://store.epicgames.com/p/a-game')
    expect(request.mock.calls[1][0]).toMatchObject({
      search: '?locale=en-US&country=JP&allowCountries=JP'
    })
    await expect(catalogue.search('epic', 'garden', 1, 'JP')).rejects.toThrow()
    expect(request).toHaveBeenCalledTimes(3)
  } finally {
    request.mockRestore()
  }
})
