import { dirSync, type DirResult } from 'tmp'
import { app, shell } from 'electron'
import * as library from '../steamLibrary'
import * as store from '../manifestStore'
import { createSteamManifestsProvider } from '../steamManifests'

jest.mock('electron', () => ({
  app: { getPath: jest.fn() },
  shell: { openExternal: jest.fn() },
  safeStorage: {
    isEncryptionAvailable: jest.fn(),
    encryptString: jest.fn(),
    decryptString: jest.fn()
  }
}))

const urlOf = (input: string | URL | Request) =>
  typeof input === 'string'
    ? input
    : input instanceof URL
      ? input.href
      : input.url

describe('Steam manifests storefront', () => {
  let temp: DirResult
  let provisioned: Map<string, store.ManifestRecord>
  let openExternal: jest.SpiedFunction<typeof shell.openExternal>
  const steamSearch = {
    items: [
      {
        type: 'app',
        id: 400,
        name: 'Portal',
        price: { currency: 'USD', initial: 999, final: 999 },
        tiny_image: 'https://shared.akamai.steamstatic.com/portal.jpg'
      },
      {
        type: 'app',
        id: 620,
        name: 'Portal 2',
        price: { currency: 'USD', initial: 1999, final: 1999 }
      }
    ]
  }

  beforeEach(() => {
    temp = dirSync({ unsafeCleanup: true })
    provisioned = new Map()
    jest.spyOn(app, 'getPath').mockReturnValue(temp.name)
    jest.spyOn(library, 'scanSteamGames').mockResolvedValue([])
    jest
      .spyOn(store, 'readProvisioned')
      .mockImplementation(() => Promise.resolve(provisioned))
    jest.spyOn(store, 'provisionManifest').mockImplementation((id) => {
      const record: store.ManifestRecord = {
        id,
        title: id === '400' ? 'Portal' : 'Portal 2',
        branch: 'public',
        provisionedAt: Date.now()
      }
      provisioned.set(id, record)
      return Promise.resolve({ ...record, luaPath: temp.name + '/400.lua' })
    })
    openExternal = jest.spyOn(shell, 'openExternal').mockResolvedValue()
  })

  afterEach(() => {
    jest.restoreAllMocks()
    temp.removeCallback()
  })

  it('is a connected public storefront with its own capability set', async () => {
    const provider = createSteamManifestsProvider()
    expect(provider.id).toBe('manifests')
    expect(provider.displayName).toBe('Manifests')
    expect(provider.capabilities.has('store')).toBe(true)
    expect(provider.capabilities.has('library')).toBe(true)
    expect(provider.capabilities.has('install')).toBe(true)
    expect(provider.capabilities.has('launch')).toBe(true)
    expect(provider.capabilities.has('update')).toBe(false)
    expect(provider.capabilities.has('uninstall')).toBe(false)

    const account = await provider.refreshAccount()
    expect(account).toMatchObject({
      provider: 'manifests',
      connected: true,
      disconnectable: false
    })
    await expect(provider.disconnect()).rejects.toThrow('no account')
  })

  it('searches Steam and offers every result for free', async () => {
    jest
      .spyOn(global, 'fetch')
      .mockResolvedValueOnce(Response.json(steamSearch))
    const provider = createSteamManifestsProvider()
    const results = await provider.search('portal')

    expect(results.map((game) => game.provider)).toEqual([
      'manifests',
      'manifests'
    ])
    for (const game of results) {
      expect(game).toMatchObject({
        provider: 'manifests',
        owned: false,
        installed: false,
        price: {
          currency: 'USD',
          finalCents: 0,
          originalCents: 0,
          discountPercent: 0,
          available: true
        }
      })
    }
    expect(results[0].coverUrl).toContain('/400/')
  })

  it('provisions a manifest for free and exposes the game as owned', async () => {
    const provider = createSteamManifestsProvider()
    provisioned.set('620', {
      id: '620',
      title: 'Portal 2',
      branch: 'public',
      provisionedAt: 1
    })
    // Empty query lists the featured catalog.
    jest.spyOn(global, 'fetch').mockResolvedValueOnce(
      Response.json({
        specials: { items: [{ id: 620, name: 'Portal 2' }] }
      })
    )
    const catalog = await provider.search('', 1)
    expect(catalog[0]).toMatchObject({ id: '620', provider: 'manifests' })

    await provider.buy!('400')
    const owned = await provider.listLibrary()
    expect(owned.map((game) => game.id).sort()).toEqual(['400', '620'])
    expect(owned.every((game) => game.owned)).toBe(true)
    expect(owned.every((game) => game.installed)).toBe(false)

    // Already provisioned games do not hit the service again.
    ;(store.provisionManifest as jest.Mock).mockClear()
    await provider.buy!('400')
    expect(store.provisionManifest).not.toHaveBeenCalled()
  })

  it('writes a manifest, opens the Steam install dialog, and logs progress', async () => {
    const provider = createSteamManifestsProvider()
    const events = []
    for await (const event of provider.install('400', {
      path: '',
      platform: 'windows'
    }))
      events.push(event)

    expect(events.filter((event) => event.type === 'log')).toHaveLength(2)
    expect(provisioned.has('400')).toBe(true)
    expect(openExternal.mock.calls).toEqual([['steam://install/400']])
    const invalid = provider
      .install('not-an-id', { path: '', platform: 'windows' })
      [Symbol.asyncIterator]()
    await expect(invalid.next()).rejects.toThrow('Invalid Steam App ID.')
  })

  it('launches installed Steam games through steam:// and requires installation first', async () => {
    const provider = createSteamManifestsProvider()
    provisioned.set('400', {
      id: '400',
      title: 'Portal',
      branch: 'public',
      provisionedAt: 1
    })
    await expect(provider.launch('400')).rejects.toThrow('not installed')

    jest.spyOn(library, 'scanSteamGames').mockResolvedValue([
      {
        gameId: '400',
        provider: 'steam',
        installed: true,
        installPath: 'D:/SteamLibrary/steamapps/common/Portal',
        sizeOnDisk: 4,
        title: 'Portal',
        favorite: false,
        collections: [],
        updateAvailable: false,
        playtimeMinutes: 0
      }
    ])
    const fresh = createSteamManifestsProvider()
    await expect(fresh.launch('400')).resolves.toBe(0)
    expect(openExternal.mock.calls).toEqual([['steam://rungameid/400']])
    const entries = await fresh.listEntries!()
    expect(entries.find((entry) => entry.gameId === '400')).toMatchObject({
      installed: true,
      provider: 'manifests'
    })
  })

  it('serves detail pages with the free price and catalog art', async () => {
    const provider = createSteamManifestsProvider()
    jest.spyOn(global, 'fetch').mockImplementation((input) => {
      const url = urlOf(input)
      if (!url.includes('appdetails'))
        return Promise.resolve(new Response('{}', { status: 404 }))
      return Promise.resolve(
        Response.json({
          '620': {
            success: true,
            data: {
              type: 'game',
              steam_appid: 620,
              name: 'Portal 2',
              short_description: 'Wheatley.',
              platforms: { windows: true, linux: true },
              price_overview: {
                currency: 'USD',
                final: 1999,
                initial: 1999,
                discount_percent: 0
              }
            }
          }
        })
      )
    })
    const detail = await provider.getDetail('620')
    expect(detail).toMatchObject({
      id: '620',
      provider: 'manifests',
      title: 'Portal 2',
      owned: false,
      installed: false,
      price: { finalCents: 0, available: true }
    })
  })
})
