import { mkdir, readFile, realpath, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { dirSync, type DirResult } from 'tmp'
import { app, safeStorage, shell } from 'electron'
import * as auth from '../steamAuth'
import * as library from '../steamLibrary'
import { createSteamProvider, hasSteamKey, saveSteamKey } from '../steam'
import { readData, saveData } from '../steamStorage'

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

const steamId = '76561198012345678'
const exampleKey = 'A'.repeat(32)
const expected = 'http://127.0.0.1/ember/example'
const endpoint = 'https://steamcommunity.com/openid/login'
const makeAssertion = () => {
  const response = new URL(expected)
  response.search = new URLSearchParams({
    'openid.ns': 'http://specs.openid.net/auth/2.0',
    'openid.mode': 'id_res',
    'openid.op_endpoint': endpoint,
    'openid.identity': 'https://steamcommunity.com/openid/id/' + steamId,
    'openid.claimed_id': 'https://steamcommunity.com/openid/id/' + steamId,
    'openid.return_to': expected,
    'openid.response_nonce': new Date().toISOString().slice(0, 19) + 'Zexample',
    'openid.assoc_handle': 'example',
    'openid.signed':
      'signed,op_endpoint,claimed_id,identity,return_to,response_nonce,assoc_handle',
    'openid.sig': 'example'
  }).toString()
  return response
}

afterEach(() => jest.restoreAllMocks())

describe('Steam OpenID', () => {
  it('preserves SteamID64 and verifies the complete response directly with Steam', async () => {
    const network = jest
      .spyOn(global, 'fetch')
      .mockResolvedValue(new Response('is_valid:true\n'))
    await expect(
      auth.verifySteamResponse(makeAssertion(), expected)
    ).resolves.toBe(steamId)
    const [url, options] = network.mock.calls[0]
    expect(url).toBe(endpoint)
    expect(options).toMatchObject({ method: 'POST', redirect: 'error' })
    expect((options?.body as URLSearchParams).get('openid.mode')).toBe(
      'check_authentication'
    )
  })

  it.each([
    ['openid.op_endpoint', 'https://untrusted.example/'],
    [
      'openid.claimed_id',
      'https://steamcommunity.com.evil.example/openid/id/' + steamId
    ],
    ['openid.signed', 'identity,op_endpoint'],
    ['openid.response_nonce', '2020-01-01T00:00:00Ztest'],
    ['openid.return_to', 'http://127.0.0.1/ember/different'],
    ['openid.mode', 'cancel']
  ])('rejects invalid %s before contacting any host', async (key, value) => {
    const network = jest.spyOn(global, 'fetch').mockRejectedValue(new Error())
    const response = makeAssertion()
    response.searchParams.set(key, value)
    await expect(auth.verifySteamResponse(response, expected)).rejects.toThrow()
    expect(network).not.toHaveBeenCalled()
  })

  it('rejects duplicate fields and invalid signatures', async () => {
    const network = jest
      .spyOn(global, 'fetch')
      .mockResolvedValue(new Response('is_valid:false\n'))
    const response = makeAssertion()
    response.searchParams.append('openid.sig', 'second')
    await expect(auth.verifySteamResponse(response, expected)).rejects.toThrow()
    await expect(
      auth.verifySteamResponse(makeAssertion(), expected)
    ).rejects.toThrow()
    expect(network).toHaveBeenCalledTimes(1)
  })
})

describe('Local Steam files and Web API', () => {
  let temp: DirResult
  let storage: string
  beforeEach(() => {
    temp = dirSync({ unsafeCleanup: true })
    storage = join(temp.name, 'providers', 'steam')
    jest.spyOn(app, 'getPath').mockReturnValue(temp.name)
    jest.spyOn(safeStorage, 'isEncryptionAvailable').mockReturnValue(true)
    jest
      .spyOn(safeStorage, 'getSelectedStorageBackend')
      .mockReturnValue('gnome_libsecret')
    jest
      .spyOn(safeStorage, 'encryptString')
      .mockReturnValue(Buffer.from('encrypted'))
    jest.spyOn(safeStorage, 'decryptString').mockReturnValue(exampleKey)
  })
  afterEach(async () => {
    await saveSteamKey('')
    temp.removeCallback()
  })

  it('isolates automated UI runs from host Steam locations', async () => {
    const original = process.env.CI
    try {
      process.env.CI = 'e2e'
      expect(await library.getSteamLibraryFolders()).toEqual([])
      expect(await library.scanSteamGames()).toEqual([])
    } finally {
      if (original === undefined) delete process.env.CI
      else process.env.CI = original
    }
  })

  it('remembers manually selected libraries across sign-out without changing Steam files', async () => {
    const original = process.env.CI
    try {
      process.env.CI = 'e2e'
      const folder = join(temp.name, 'separate library')
      const apps = join(folder, 'steamapps')
      await mkdir(join(apps, 'common', 'Isolated'), { recursive: true })
      await writeFile(
        join(apps, 'appmanifest_117.acf'),
        '"AppState" { "appid" "117" "installdir" "Isolated" }'
      )
      await expect(library.rememberSteamFolder('relative')).rejects.toThrow()
      await expect(library.rememberSteamFolder(temp.name)).rejects.toThrow()
      await library.rememberSteamFolder(folder)
      await library.rememberSteamFolder(folder)
      const provider = createSteamProvider()
      await provider.disconnect()
      expect(await readData('folders.json')).toEqual([await realpath(folder)])
      expect(await provider.listCachedLibrary?.()).toMatchObject([
        { id: '117', installed: true, owned: false }
      ])
    } finally {
      if (original === undefined) delete process.env.CI
      else process.env.CI = original
    }
  })

  it('scans indexed libraries read-only, skipping missing, malformed and escaping records', async () => {
    const root = join(temp.name, 'testSteam')
    const extra = join(temp.name, 'second drive')
    const apps = join(extra, 'steamapps')
    await mkdir(join(root, 'steamapps'), { recursive: true })
    await mkdir(join(apps, 'common', '007'), { recursive: true })
    await writeFile(
      join(root, 'steamapps', 'libraryfolders.vdf'),
      '"LibraryFolders" { "1" { "path" ' +
        JSON.stringify(extra) +
        ' "apps" { "620" "1024" } } "2" "relative" }'
    )
    const metadata =
      '"AppState" { "appid" "620" "name" "Game" "installdir" "007" "SizeOnDisk" "1024" }'
    await writeFile(join(apps, 'appmanifest_620.acf'), metadata)
    await writeFile(join(apps, 'appmanifest_1.acf'), metadata)
    await writeFile(
      join(apps, 'appmanifest_2.acf'),
      '"AppState" { "appid" "2" "installdir" ".." }'
    )
    await writeFile(
      join(apps, 'appmanifest_3.acf'),
      '"AppState" { "appid" "3" "installdir" "Missing" }'
    )
    await writeFile(join(apps, 'appmanifest_4.acf'), '"AppState" { "appid" "4')
    const folders = await library.getSteamLibraryFolders([root])
    expect(folders).toEqual([await realpath(root), await realpath(extra)])
    const installed = await library.scanSteamGames(folders)
    expect(installed).toHaveLength(1)
    expect(installed[0]).toMatchObject({
      gameId: '620',
      title: 'Game',
      sizeOnDisk: 1024,
      installed: true,
      installPath: join(await realpath(extra), 'steamapps', 'common', '007')
    })
    expect(await readFile(join(apps, 'appmanifest_620.acf'), 'utf8')).toBe(
      metadata
    )
  })

  it('persists encrypted keys only, with an in-memory fallback when no keyring exists', async () => {
    await expect(saveSteamKey('invalid')).rejects.toThrow()
    await saveSteamKey(exampleKey)
    expect(await hasSteamKey()).toBe(true)
    const file = join(storage, 'webapi.bin')
    expect(await readFile(file, 'utf8')).toBe('encrypted')
    jest.spyOn(safeStorage, 'isEncryptionAvailable').mockReturnValue(false)
    await saveSteamKey(exampleKey)
    expect(await hasSteamKey()).toBe(true)
    await expect(readFile(file)).rejects.toMatchObject({ code: 'ENOENT' })
    await saveSteamKey('')
    expect(await hasSteamKey()).toBe(false)
  })

  const installed: library.SteamInstall = {
    gameId: '620',
    title: 'Local',
    provider: 'steam',
    installed: true,
    sizeOnDisk: 1024,
    favorite: false,
    collections: [],
    updateAvailable: false,
    playtimeMinutes: 0
  }

  it('merges by app ID, keeps the key out of URLs, caches offline and forgets remote data on disconnect', async () => {
    jest.spyOn(auth, 'signInToSteam').mockResolvedValue(steamId)
    jest.spyOn(library, 'scanSteamGames').mockResolvedValue([installed])
    const network = jest
      .spyOn(global, 'fetch')
      .mockResolvedValueOnce(
        Response.json({
          response: {
            games: [
              {
                appid: 620,
                name: 'Demo',
                playtime_forever: 98,
                rtime_last_played: 1234
              },
              { appid: 123, name: 'Other' }
            ]
          }
        })
      )
      .mockRejectedValue(new Error('Offline'))
    const provider = createSteamProvider()
    await provider.authenticate()
    expect(await provider.listLibrary()).toMatchObject([
      { id: '620', installed: true, owned: false }
    ])
    expect(network).not.toHaveBeenCalled()
    await saveSteamKey(exampleKey)
    const games = await provider.listLibrary()
    expect(games).toMatchObject([
      {
        id: '620',
        title: 'Demo',
        owned: true,
        installed: true,
        playtimeMinutes: 98,
        lastPlayed: 1234000,
        sizeBytes: 1024
      },
      { id: '123', owned: true, installed: false }
    ])
    const [input, options] = network.mock.calls[0]
    expect(input instanceof URL ? input.href : input).toBe(
      'https://api.steampowered.com/IPlayerService/GetOwnedGames/v1/?steamid=' +
        steamId +
        '&include_appinfo=1&include_played_free_games=1'
    )
    expect(options).toMatchObject({
      headers: { 'x-webapi-key': exampleKey },
      redirect: 'error'
    })
    expect(await provider.listCachedLibrary?.()).toEqual(games)
    expect(network).toHaveBeenCalledTimes(1)
    expect(await createSteamProvider().listLibrary()).toEqual(games)
    expect(await provider.listEntries?.()).toHaveLength(2)
    expect(await provider.search('demo')).toHaveLength(1)
    await provider.disconnect()
    expect(await hasSteamKey()).toBe(false)
    expect((await provider.refreshAccount()).connected).toBe(false)
    expect(await provider.listLibrary()).toMatchObject([
      { id: '620', owned: false }
    ])
    expect(await readData('account.json')).toBeUndefined()
  })

  it('rejects a private profile with no cache, without losing access to local games', async () => {
    jest.spyOn(library, 'scanSteamGames').mockResolvedValue([installed])
    jest
      .spyOn(global, 'fetch')
      .mockResolvedValue(Response.json({ response: {} }))
    await saveData('account.json', { steamId, games: [] })
    await saveSteamKey(exampleKey)
    const provider = createSteamProvider()
    await expect(provider.listLibrary()).rejects.toThrow(/public/)
    expect(await provider.listCachedLibrary?.()).toHaveLength(1)
  })

  it('only hands installed numeric IDs to the Steam protocol, never a path or user arguments', async () => {
    jest.spyOn(library, 'scanSteamGames').mockResolvedValue([installed])
    const provider = createSteamProvider()
    const protocol = jest.spyOn(shell, 'openExternal')
    await expect(provider.launch('620', ['--example'])).resolves.toBe(0)
    for (const id of ['1', '620?other', '620/../123', '4294967296', '0']) {
      await expect(provider.launch(id)).rejects.toThrow()
    }
    expect(protocol).toHaveBeenCalledTimes(1)
    expect(protocol).toHaveBeenCalledWith('steam://rungameid/620')
    expect(provider.capabilities.has('install')).toBe(false)
    expect(provider.capabilities.has('uninstall')).toBe(false)
  })

  it('coalesces requests, filters external media, and serves 24-hour cached details', async () => {
    jest.spyOn(library, 'scanSteamGames').mockResolvedValue([installed])
    const network = jest.spyOn(global, 'fetch').mockResolvedValue(
      Response.json({
        '620': {
          success: true,
          data: {
            name: 'Demo',
            steam_appid: 620,
            short_description: '<b>An</b> example',
            screenshots: [
              { path_full: 'https://shared.akamai.steamstatic.com/demo.jpg' },
              { path_full: 'file:///oops' }
            ],
            pc_requirements: { minimum: '<strong>Memory:</strong> 4 GB<br>' },
            linux_requirements: [],
            genres: [{ description: 'Puzzle' }]
          }
        }
      })
    )
    const provider = createSteamProvider()
    const [a, b] = await Promise.all([
      provider.getDetail('620'),
      provider.getDetail('620')
    ])
    expect(a).toEqual(b)
    expect(a).toMatchObject({
      title: 'Demo',
      description: 'An example',
      tags: ['Puzzle'],
      requirements: {
        windows: [{ tier: 'minimum', specs: { Memory: '4 GB' } }]
      }
    })
    expect(a.gallery).toHaveLength(1)
    expect(await provider.getDetail('620')).toEqual(a)
    expect(network).toHaveBeenCalledTimes(1)
    const original = Date.now()
    jest.spyOn(Date, 'now').mockReturnValue(original + 86400001)
    network.mockRejectedValueOnce(new Error('offline'))
    expect(await provider.getDetail('620')).toEqual(a)
    expect(network).toHaveBeenCalledTimes(2)
  })
})
