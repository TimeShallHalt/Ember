import {
  loadIndexedSteamGame,
  loadLocalCatalog,
  searchLocalCatalog,
  type LocalCatalogCandidate
} from '../localCatalog'
import { localJson } from '../localHttp'

const steam: LocalCatalogCandidate = {
  source: 'steam',
  title: 'Hollow Knight',
  id: '367520',
  url: 'https://store.steampowered.com/app/367520/'
}
const gog: LocalCatalogCandidate = {
  source: 'gog',
  title: 'Hollow Knight',
  id: '1308320804',
  url: 'https://www.gog.com/en/game/hollow_knight'
}
const steamHit = {
  name: steam.title,
  type: 'app',
  id: Number(steam.id),
  platforms: { linux: true }
}
const gogHit = {
  title: gog.title,
  slug: 'hollow_knight',
  productType: 'game',
  id: gog.id,
  operatingSystems: ['windows', 'linux'],
  coverVertical: 'https://images.gog-statics.com/cover.jpg'
}
const steamGame = {
  name: steam.title,
  type: 'game',
  steam_appid: Number(steam.id)
}
const gogGame = {
  releaseStatus: 'default',
  _links: { store: { href: gog.url } },
  _embedded: {
    productType: 'GAME',
    product: {
      id: Number(gog.id),
      title: gog.title,
      globalReleaseDate: '2017-02-24T10:00:00Z'
    }
  }
}
const json = (body: unknown) => new Response(JSON.stringify(body))

afterEach(() => jest.restoreAllMocks())

describe('indexed Steam identifiers', () => {
  it('makes one ID-only request and uses the store title without a filename or search', async () => {
    const data = {
      ...steamGame,
      short_description: '<b>Go underground.</b><script>ignored()</script>',
      header_image: 'file:///private.png',
      screenshots: [{ path_full: 'https://unrelated.example/image.jpg' }],
      drm_notice: 'Publisher notice',
      platforms: { linux: true },
      executable: 'unsafe',
      installed: true
    }
    const network = jest
      .spyOn(global, 'fetch')
      .mockResolvedValueOnce(json({ [steam.id]: { success: true, data } }))
      .mockResolvedValueOnce(json({ [steam.id]: { success: true, data } }))
    const game = await loadIndexedSteamGame(steam.id)
    expect(game).toMatchObject({
      ...steam,
      linux: true,
      drmNotice: 'Publisher notice',
      fields: { description: 'Go underground.', gallery: [] }
    })
    expect(game.fields.capsuleUrl).toBeUndefined()
    expect(game.fields).not.toHaveProperty('executable')
    expect(game.fields).not.toHaveProperty('installed')
    expect(network).toHaveBeenCalledTimes(1)
    expect(network.mock.calls[0][0]).toBe(
      'https://store.steampowered.com/api/appdetails?appids=367520&l=english&cc=US'
    )
    await expect(
      loadLocalCatalog({ ...steam, title: 'Another release' })
    ).rejects.toThrow('listing')
  })

  it('rejects invalid IDs and cancellation before connecting', async () => {
    const network = jest.spyOn(global, 'fetch').mockRejectedValue(new Error())
    for (const id of ['001', '0', '4294967296', '1&foo=2', '1/2', 'app.exe'])
      await expect(loadIndexedSteamGame(id)).rejects.toThrow('listing')
    await expect(
      loadIndexedSteamGame(steam.id, AbortSignal.abort())
    ).rejects.toMatchObject({ name: 'AbortError' })
    expect(network).not.toHaveBeenCalled()
  })

  it('requires a visible, matching Steam game with a safe title', async () => {
    const network = jest.spyOn(global, 'fetch')
    for (const patch of [
      { type: 'dlc' },
      { type: 'demo' },
      { steam_appid: 42 },
      { name: '<script>discard()</script>' },
      { name: 'Unsafe\0Title' },
      { name: 'X'.repeat(251) }
    ]) {
      network.mockResolvedValueOnce(
        json({
          [steam.id]: { success: true, data: { ...steamGame, ...patch } }
        })
      )
      await expect(loadIndexedSteamGame(steam.id)).rejects.toThrow('listing')
    }
    network.mockResolvedValueOnce(
      json({ '42': { success: true, data: steamGame } })
    )
    await expect(loadIndexedSteamGame(steam.id)).rejects.toThrow('listing')
    network.mockResolvedValueOnce(json({ [steam.id]: { success: false } }))
    await expect(loadIndexedSteamGame(steam.id)).rejects.toThrow('listing')
  })
})

describe('local catalog matching', () => {
  it('returns both editions, omits paths and excludes videos, add-ons, duplicate and bad records', async () => {
    const network = jest
      .spyOn(global, 'fetch')
      .mockResolvedValueOnce(
        json({
          items: [
            steamHit,
            steamHit,
            { ...steamHit, id: 5, type: 'sub' },
            { ...steamHit, id: 7, streamingvideo: true },
            { ...steamHit, id: 1, name: 'Hollow Knight Soundtrack' }
          ]
        })
      )
      .mockResolvedValueOnce(
        json({
          products: [
            gogHit,
            { ...gogHit, id: '500', productType: 'dlc' },
            { ...gogHit, id: '400', slug: '../other' },
            { ...gogHit, id: '100', productState: 'unavailable' }
          ]
        })
      )
    const result = await searchLocalCatalog('HollowKnight.exe')
    expect(result).toMatchObject([
      { ...steam, linux: true },
      { ...gog, linux: true }
    ])
    for (const [resource, options] of network.mock.calls) {
      if (typeof resource !== 'string') throw new Error('Expected URL string')
      const url = new URL(resource)
      expect(
        url.searchParams.get('term') ?? url.searchParams.get('query')
      ).toBe('Hollow Knight')
      expect(options).toMatchObject({ credentials: 'omit', redirect: 'error' })
    }
    result[0].title = 'Changed by caller'
    expect(await searchLocalCatalog('Hollow Knight')).toMatchObject([
      steam,
      gog
    ])
    expect(network).toHaveBeenCalledTimes(2)
  })

  it('rejects unsafe search values and non-decimal identifiers before any request', async () => {
    const network = jest.spyOn(global, 'fetch').mockRejectedValue(new Error())
    for (const input of [
      'C:\\Games\\Hollow Knight.exe',
      '/home/user/game',
      'private key',
      'setup.exe'
    ])
      await expect(searchLocalCatalog(input)).resolves.toEqual([])
    for (const id of ['../999', '0', '-2', '4294967296', '5&secret=abc']) {
      await expect(loadLocalCatalog({ ...steam, id })).rejects.toThrow(
        'listing'
      )
    }
    expect(network).not.toHaveBeenCalled()
  })

  it('preserves successful results during an outage and retries only the failed source', async () => {
    const network = jest
      .spyOn(global, 'fetch')
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValueOnce(json({ products: [gogHit] }))
      .mockResolvedValueOnce(json({ items: [steamHit] }))
    await expect(searchLocalCatalog('Hollow')).resolves.toMatchObject([gog])
    await expect(searchLocalCatalog('Hollow')).resolves.toMatchObject([
      steam,
      gog
    ])
    expect(network).toHaveBeenCalledTimes(3)
  })

  it('distinguishes no results, offline and cancellation', async () => {
    const network = jest
      .spyOn(global, 'fetch')
      .mockResolvedValueOnce(json({ items: [] }))
      .mockResolvedValueOnce(json({ products: [] }))
      .mockRejectedValue(new Error('network failure'))
    await expect(searchLocalCatalog('Empty Search')).resolves.toEqual([])
    await expect(searchLocalCatalog('Offline Search')).rejects.toThrow(
      'unavailable'
    )
    const signal = AbortSignal.abort()
    await expect(
      searchLocalCatalog('Cancelled Search', signal)
    ).rejects.toMatchObject({ name: 'AbortError' })
    await expect(loadLocalCatalog(steam, signal)).rejects.toMatchObject({
      name: 'AbortError'
    })
    expect(network).toHaveBeenCalledTimes(4)
  })

  it('normalizes a Steam game, reports notice and native support, strips active markup and ignores non-store media', async () => {
    const shot = 'https://shared.akamai.steamstatic.com/screenshot.jpg?t=20'
    const network = jest.spyOn(global, 'fetch').mockResolvedValue(
      json({
        [steam.id]: {
          success: true,
          data: {
            ...steamGame,
            short_description: '<b>A &amp; B</b><script>bad()</script>',
            drm_notice: 'Publisher notice',
            platforms: { linux: false },
            developers: ['Developer'],
            publishers: ['Publisher'],
            genres: [{ description: 'Action' }],
            categories: [{ description: 'Single-player' }],
            release_date: { date: 'Feb 24, 2017' },
            supported_languages: 'English<strong>*</strong>, French<br>note',
            pc_requirements: {
              minimum:
                '<strong>Minimum:</strong><br><ul><li>Memory: 4 GB</li></ul>'
            },
            linux_requirements: [],
            screenshots: [
              shot,
              'http://shared.steamstatic.com/no.jpg',
              'https://user@shared.steamstatic.com/bad.png',
              'https://static.steamstatic.com.bad.example/image.png',
              'https://images.gog-statics.com/file.jpg',
              'https://shared.steamstatic.com/file.svg'
            ].map((path_full) => ({ path_full })),
            price_overview: { final: 1299 },
            owned: true,
            provider: 'gog',
            executable: 'fake'
          }
        }
      })
    )
    const result = await loadLocalCatalog({
      ...steam,
      url: 'https://wrong.example/'
    })
    expect(result).toMatchObject({
      ...steam,
      linux: false,
      drmNotice: 'Publisher notice',
      fields: {
        description: 'A & B',
        gallery: [{ kind: 'image', url: shot }],
        developers: ['Developer'],
        publishers: ['Publisher'],
        genres: ['Action'],
        features: ['Single-player'],
        languages: ['English', 'French'],
        releaseDate: 'Feb 24, 2017',
        requirements: {
          windows: [{ tier: 'minimum', specs: { Memory: '4 GB' } }]
        }
      }
    })
    for (const key of [
      'id',
      'provider',
      'price',
      'owned',
      'installed',
      'executable'
    ])
      expect(result.fields).not.toHaveProperty(key)
    expect(network.mock.calls[0][0]).toBe(
      'https://store.steampowered.com/api/appdetails?appids=367520&l=english&cc=US'
    )
  })

  it('hydrates GOG game descriptions, languages and Linux requirements via the product ID', async () => {
    const image = 'https://images.gog-statics.com/f45'
    const network = jest.spyOn(global, 'fetch').mockResolvedValue(
      json({
        ...gogGame,
        overview: 'Note',
        description: '<b>Description</b>',
        _links: { ...gogGame._links, boxArtImage: { href: image + '.jpg' } },
        _embedded: {
          ...gogGame._embedded,
          developers: [{ name: 'Developer' }],
          publishers: [{ name: 'Publisher' }],
          tags: [{ name: 'Adventure' }],
          features: [{ name: 'Controller support' }],
          screenshots: [
            { _links: { self: { href: image + '_{formatter}.png' } } }
          ],
          localizations: [{ _embedded: { language: { name: 'Japanese' } } }],
          supportedOperatingSystems: [
            {
              operatingSystem: { name: 'linux' },
              systemRequirements: [
                {
                  type: 'minimum',
                  requirements: [{ name: 'System:', description: 'Linux' }]
                }
              ]
            }
          ]
        }
      })
    )
    const result = await loadLocalCatalog(gog)
    expect(result).toMatchObject({
      ...gog,
      linux: true,
      fields: {
        coverUrl: image + '.jpg',
        gallery: [{ kind: 'image', url: image + '.png' }],
        tagline: 'Note',
        description: 'Description',
        developers: ['Developer'],
        publishers: ['Publisher'],
        genres: ['Adventure'],
        features: ['Controller support'],
        languages: ['Japanese'],
        releaseDate: '2017-02-24',
        requirements: {
          linux: [{ tier: 'minimum', specs: { System: 'Linux' } }]
        }
      }
    })
    expect(network.mock.calls[0][0]).toBe(
      'https://api.gog.com/v2/games/1308320804?locale=en-US'
    )
  })

  it('requires the selected game identity and rejects DLC, invalid links and unavailable editions', async () => {
    const network = jest.spyOn(global, 'fetch')
    for (const patch of [
      { type: 'dlc' },
      { name: 'Hollow Knight: Silksong' },
      { steam_appid: 2 }
    ]) {
      network.mockResolvedValueOnce(
        json({
          [steam.id]: { success: true, data: { ...steamGame, ...patch } }
        })
      )
      await expect(loadLocalCatalog(steam)).rejects.toThrow('listing')
    }
    for (const patch of [
      {
        _links: {
          store: {
            href: 'https://www.gog.com.bad.example/en/game/hollow_knight'
          }
        }
      },
      { releaseStatus: 'unavailable' },
      { _embedded: { ...gogGame._embedded, productType: 'DLC' } }
    ]) {
      network.mockResolvedValueOnce(json({ ...gogGame, ...patch }))
      await expect(loadLocalCatalog(gog)).rejects.toThrow('listing')
    }
  })
})

describe('public metadata transport', () => {
  const endpoint = 'https://store.steampowered.com/api/storesearch/'
  const signal = new AbortController().signal
  it('allows only public API origins and non-sensitive headers', async () => {
    const network = jest.spyOn(global, 'fetch').mockResolvedValue(json({}))
    for (const target of [
      'file:///tmp/foo',
      'https://store.steampowered.com.example/',
      'https://user@api.gog.com/',
      'http://api.gog.com/'
    ]) {
      await expect(localJson(target, signal, 64)).rejects.toThrow()
    }
    await expect(
      localJson(endpoint, signal, 64, { Authorization: 'invalid' })
    ).rejects.toThrow()
    expect(network).not.toHaveBeenCalled()
  })

  it('enforces the decoded byte limit with and without Content-Length', async () => {
    jest
      .spyOn(global, 'fetch')
      .mockResolvedValueOnce(
        new Response('{}', { headers: { 'Content-Length': '50000' } })
      )
      .mockResolvedValueOnce(json(['🐈']))
    await expect(localJson(endpoint, signal, 5)).rejects.toThrow()
    await expect(localJson(endpoint, signal, 5)).rejects.toThrow()
  })

  it('backs off per origin for Retry-After and resumes afterward', async () => {
    const now = Date.now()
    const clock = jest.spyOn(Date, 'now').mockReturnValue(now)
    const network = jest
      .spyOn(global, 'fetch')
      .mockResolvedValueOnce(
        new Response('', { status: 429, headers: { 'Retry-After': '120' } })
      )
      .mockResolvedValueOnce(json({}))
      .mockResolvedValueOnce(json({}))
    await expect(localJson(endpoint, signal, 64)).rejects.toThrow()
    clock.mockReturnValue(now + 90000)
    await expect(localJson(endpoint, signal, 64)).rejects.toThrow()
    await expect(
      localJson('https://api.gog.com/', signal, 64)
    ).resolves.toEqual({})
    clock.mockReturnValue(now + 121000)
    await expect(localJson(endpoint, signal, 64)).resolves.toEqual({})
    expect(network).toHaveBeenCalledTimes(3)
  })
})
