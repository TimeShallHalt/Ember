import { dirSync, type DirResult } from 'tmp'
import { app, safeStorage } from 'electron'
import { openStoreWindow } from '../storeWindow'
jest.mock('../storeWindow', () => ({ openStoreWindow: jest.fn() }))
import * as library from '../steamLibrary'
import { createSteamProvider } from '../steam'

jest.mock('electron', () => ({
  app: { getPath: jest.fn() },
  shell: { openExternal: jest.fn() },
  safeStorage: {
    isEncryptionAvailable: jest.fn(),
    getSelectedStorageBackend: jest.fn(),
    encryptString: jest.fn(),
    decryptString: jest.fn()
  }
}))

const json = (body: unknown) => Response.json(body)
const urlOf = (input: string | URL | Request) =>
  typeof input === 'string'
    ? input
    : input instanceof URL
      ? input.href
      : input.url

describe('Steam public store', () => {
  let temp: DirResult

  beforeEach(() => {
    temp = dirSync({ unsafeCleanup: true })
    jest.spyOn(app, 'getPath').mockReturnValue(temp.name)
    jest.spyOn(safeStorage, 'isEncryptionAvailable').mockReturnValue(false)
    jest.spyOn(library, 'scanSteamGames').mockResolvedValue([])
  })

  afterEach(() => {
    temp.removeCallback()
  })

  it('search maps store results, filters add-ons, prices, and limits to page one', async () => {
    const items = [
      {
        type: 'app',
        id: 1145350,
        name: 'Hades II',
        price: { currency: 'USD', initial: 2999, final: 1799 },
        tiny_image:
          'https://shared.akamai.steamstatic.com/store_item_assets/steam/apps/1145350/abc/capsule_231x87.jpg'
      },
      {
        type: 'app',
        id: 1145351,
        name: 'Hades II Soundtrack',
        price: { currency: 'USD', initial: 999, final: 999 }
      },
      {
        type: 'app',
        id: 1085660,
        name: 'Destiny 2',
        platforms: { windows: true, linux: false }
      },
      { type: 'sub', id: 5, name: 'Package' }
    ]
    const network = jest
      .spyOn(global, 'fetch')
      .mockResolvedValueOnce(json({ items }))

    const provider = createSteamProvider()
    expect(provider.capabilities.has('store')).toBe(true)
    const results = await provider.search('hades')

    expect(network).toHaveBeenCalledTimes(1)
    const options = network.mock.calls[0][1]
    expect(options).toMatchObject({ credentials: 'omit', redirect: 'error' })
    expect(results).toMatchObject([
      {
        id: '1145350',
        provider: 'steam',
        title: 'Hades II',
        owned: false,
        installed: false,
        price: {
          currency: 'USD',
          finalCents: 1799,
          originalCents: 2999,
          discountPercent: 40,
          available: true
        }
      },
      {
        id: '1085660',
        title: 'Destiny 2',
        price: { currency: 'USD', finalCents: 0, available: true }
      }
    ])
    // Cached in memory for repeated searches; page 2 is intentionally empty.
    await provider.search('hades')
    expect(await provider.search('hades', 2)).toEqual([])
    expect(network).toHaveBeenCalledTimes(1)
  })

  it('builds a featured catalog with artwork, flags, and deals', async () => {
    const network = jest.spyOn(global, 'fetch').mockResolvedValue(
      json({
        specials: {
          items: [
            {
              id: 1245620,
              name: 'ELDEN RING',
              discounted: true,
              discount_percent: 35,
              original_price: 5999,
              final_price: 3899,
              currency: 'USD',
              large_capsule_image:
                'https://shared.akamai.steamstatic.com/store_item_assets/steam/apps/1245620/capsule_616x353.jpg?t=1',
              header_image:
                'https://shared.akamai.steamstatic.com/store_item_assets/steam/apps/1245620/header.jpg?t=1'
            }
          ]
        },
        top_sellers: {
          items: [{ id: 730, name: 'Counter-Strike 2' }]
        },
        new_releases: {
          items: [{ id: 730, name: 'Counter-Strike 2' }]
        }
      })
    )
    const provider = createSteamProvider()
    const games = await provider.search('', 1)
    expect(network).toHaveBeenCalledTimes(1)
    expect(games).toMatchObject([
      {
        id: '1245620',
        featured: true,
        capsuleUrl:
          'https://shared.akamai.steamstatic.com/store_item_assets/steam/apps/1245620/capsule_616x353.jpg?t=1',
        price: { finalCents: 3899, originalCents: 5999, discountPercent: 35 }
      },
      { id: '730', trending: true }
    ])
    // Second call uses the in-memory catalog cache.
    expect(await provider.search('', 1)).toEqual(games)
    expect(network).toHaveBeenCalledTimes(1)
    expect(await provider.search('', 2)).toEqual([])
  })

  it('returns store detail with DRM and Linux compatibility for non-library apps', async () => {
    const network = jest.spyOn(global, 'fetch').mockImplementation((input) => {
      const url = urlOf(input)
      if (url.includes('appdetails')) {
        return Promise.resolve(
          json({
            '1145350': {
              success: true,
              data: {
                steam_appid: 1145350,
                type: 'game',
                name: 'Hades II',
                short_description: '<b>A rogue-like</b>',
                about_the_game: '<p>Fight out of the Underworld.</p>',
                developers: ['Supergiant Games'],
                publishers: ['Supergiant Games'],
                release_date: { date: '6 May, 2024' },
                genres: [{ description: 'Action' }],
                categories: [{ description: 'Single-player' }],
                supported_languages: 'English, French',
                screenshots: [
                  {
                    path_full:
                      'https://shared.akamai.steamstatic.com/store_item_assets/steam/apps/1145350/shot.jpg'
                  }
                ],
                header_image:
                  'https://shared.akamai.steamstatic.com/store_item_assets/steam/apps/1145350/header.jpg',
                capsule_image:
                  'https://shared.akamai.steamstatic.com/store_item_assets/steam/apps/1145350/capsule_616x353.jpg',
                drm_notice: 'Requires third-party DRM (Denuvo Anti-tamper)',
                platforms: { windows: true, mac: true, linux: false },
                price_overview: {
                  currency: 'USD',
                  initial: 2999,
                  final: 1799,
                  discount_percent: 40
                }
              }
            }
          })
        )
      }
      if (url.includes('ajaxgetdeckappcompatibilityreport')) {
        return Promise.resolve(
          json({
            success: 1,
            results: {
              appid: 1145350,
              resolved_category: 3,
              steamos_resolved_category: 2
            }
          })
        )
      }
      if (url.includes('protondb.com')) {
        return Promise.resolve(json({ tier: 'gold', total: 42 }))
      }
      throw new Error('Unexpected request ' + url)
    })

    const provider = createSteamProvider()
    const detail = await provider.getDetail('1145350')
    expect(detail).toMatchObject({
      id: '1145350',
      provider: 'steam',
      title: 'Hades II',
      owned: false,
      installed: false,
      description: 'Fight out of the Underworld.',
      developers: ['Supergiant Games'],
      releaseDate: '6 May, 2024',
      genres: ['Action'],
      languages: ['English', 'French'],
      price: { finalCents: 1799, originalCents: 2999, discountPercent: 40 },
      localInfo: {
        status: 'matched',
        match: {
          source: 'steam',
          id: '1145350',
          title: 'Hades II',
          url: 'https://store.steampowered.com/app/1145350/',
          linux: false
        },
        compatibility: {
          protonTier: 'gold',
          protonReports: 42,
          steamDeck: 'verified',
          steamOs: 'compatible'
        },
        drm: {
          status: 'reported',
          notice: 'Requires third-party DRM (Denuvo Anti-tamper)'
        }
      }
    })
    expect(detail.gallery).toEqual([
      {
        url: 'https://shared.akamai.steamstatic.com/store_item_assets/steam/apps/1145350/shot.jpg',
        kind: 'image'
      }
    ])
    // App details are cached for 24 hours on disk; compatibility is still queried.
    const appDetails = () =>
      network.mock.calls.filter(([url]) => urlOf(url).includes('appdetails'))
        .length
    expect(appDetails()).toBe(1)
    await expect(provider.getDetail('1145350')).resolves.toEqual(detail)
    expect(appDetails()).toBe(1)
  })

  it('rejects non-game software and invalid IDs, and opens the store page for buy', async () => {
    jest.spyOn(global, 'fetch').mockResolvedValue(
      json({
        '10': {
          success: true,
          data: {
            steam_appid: 10,
            type: 'advertising',
            name: 'Counter-Strike'
          }
        }
      })
    )
    const provider = createSteamProvider()
    await expect(provider.getDetail('10')).rejects.toThrow(
      'not available in the Steam store'
    )
    await expect(provider.getDetail('abc')).rejects.toThrow(
      'missing from your Steam library'
    )
    const open = openStoreWindow
    await provider.buy?.('1145350')
    expect(open).toHaveBeenCalledWith(
      'https://store.steampowered.com/app/1145350/'
    )
    await expect(provider.buy?.('0')).rejects.toThrow('Invalid Steam game ID.')
  })
})
