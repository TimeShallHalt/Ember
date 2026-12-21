import { mkdir, readFile, realpath, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { dirSync, type DirResult } from 'tmp'
import { app, safeStorage, shell } from 'electron'
import * as auth from '../steamAuth'
import * as library from '../steamLibrary'
import * as steamStorage from '../steamStorage'
import { createSteamProvider, hasSteamKey, saveSteamKey } from '../steam'
import { SteamSyncError, steamSyncMessage } from '../steamErrors'
import { readData, saveData } from '../steamStorage'

jest.mock('../storeWindow', () => ({ openStoreWindow: jest.fn() }))
const mockSession = {
  cookies: { get: jest.fn() },
  fetch: jest.fn(),
  clearStorageData: jest.fn()
}
jest.mock('electron', () => ({
  session: { fromPartition: () => mockSession },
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

  it('imports uninstalled games without a key and rejects a changed account', async () => {
    const provider = createSteamProvider()
    jest.spyOn(library, 'scanSteamGames').mockResolvedValue([installed])
    await saveData('account.json', { steamId, games: [] })
    mockSession.cookies.get.mockResolvedValue([
      { value: steamId + '%7C%7Cexample' }
    ])
    mockSession.fetch.mockResolvedValueOnce(
      Response.json({ rgOwnedApps: [620, 4000, 101], rgOwnedPackages: [987] })
    )
    const request = jest.spyOn(global, 'fetch').mockResolvedValueOnce(
      Response.json({
        response: {
          store_items: [
            { id: 620, name: 'Portal 2', type: 0 },
            { id: 4000, name: 'Demo', type: 0 },
            { id: 101, name: 'DLC', type: 4 }
          ]
        }
      })
    )
    const games = await provider.listLibrary()
    expect(games).toMatchObject([
      { id: '620', installed: true, owned: true },
      { id: '4000', installed: false, owned: true, title: 'Demo' }
    ])
    expect(request).toHaveBeenCalledTimes(1)
    mockSession.cookies.get.mockResolvedValue([
      { value: '76561198012345679%7C%7Cexample' }
    ])
    await expect(provider.listLibrary()).rejects.toMatchObject({
      reason: 'session'
    })
    expect(await provider.listCachedLibrary?.()).toEqual(games)
  })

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
    mockSession.cookies.get.mockResolvedValue([])
    await expect(provider.listLibrary()).rejects.toMatchObject({
      reason: 'session'
    })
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
      credentials: 'omit',
      redirect: 'error'
    })
    expect(await provider.listCachedLibrary?.()).toEqual(games)
    expect(network).toHaveBeenCalledTimes(1)
    const offline = createSteamProvider()
    await expect(offline.listLibrary()).rejects.toMatchObject({
      reason: 'offline'
    })
    expect(await offline.listCachedLibrary?.()).toEqual(games)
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

  const goodCache = {
    steamId,
    lastSync: 1234567890,
    games: [{ appid: 10, name: 'Saved game' }]
  }

  async function connected() {
    jest.spyOn(library, 'scanSteamGames').mockResolvedValue([installed])
    await saveData('account.json', goodCache)
    await saveSteamKey(exampleKey)
    return createSteamProvider()
  }

  it('keeps valid IDs with malformed optional details and salvages readable cache records', async () => {
    const provider = await connected()
    await saveData('account.json', {
      ...goodCache,
      games: [...goodCache.games, null, { appid: 0 }]
    })
    expect(await provider.refreshAccount()).toMatchObject({
      connected: true,
      displayName: steamId
    })
    expect(await provider.listCachedLibrary?.()).toMatchObject([
      { id: '10' },
      { id: '620' }
    ])
    const network = jest
      .spyOn(global, 'fetch')
      .mockResolvedValueOnce(
        Response.json({
          response: {
            game_count: 2,
            games: [
              { appid: 620, name: null, playtime_forever: -1 },
              {
                appid: 11,
                name: '  Another game  ',
                rtime_last_played: 'invalid'
              }
            ]
          }
        })
      )
      .mockResolvedValueOnce(Response.json({ response: { game_count: 0 } }))
    await expect(provider.listLibrary()).resolves.toMatchObject([
      {
        id: '620',
        title: 'Local',
        owned: true,
        installed: true,
        playtimeMinutes: 0
      },
      { id: '11', title: 'Another game', owned: true, installed: false }
    ])
    await expect(provider.listLibrary()).resolves.toMatchObject([
      { id: '620', owned: false }
    ])
    expect(await readData('account.json')).toMatchObject({ games: [] })
    expect(network).toHaveBeenCalledTimes(2)
  })

  it('refuses private, contradictory and partial ownership responses without deleting the old cache', async () => {
    const provider = await connected()
    const network = jest
      .spyOn(global, 'fetch')
      .mockRejectedValue(new Error('Unexpected request'))
    for (const response of [
      { game_count: 4 },
      { game_count: 4, games: [] },
      { games: [] },
      { game_count: 0, games: [{ appid: 11 }] },
      { game_count: 2, games: [{ appid: 11 }, { appid: 11 }] },
      { game_count: 2, games: [{ appid: 11 }, { appid: -1 }] },
      { games: [{ appid: '1234' }] },
      { game_count: null, games: null }
    ]) {
      network.mockResolvedValueOnce(Response.json({ response }))
      await expect(provider.listLibrary()).rejects.toMatchObject({
        reason: 'malformed'
      })
    }
    network.mockResolvedValueOnce(Response.json({ response: {} }))
    await expect(provider.listLibrary()).rejects.toMatchObject({
      reason: 'private'
    })
    expect(await readData('account.json')).toEqual(goodCache)
    expect(await provider.listCachedLibrary?.()).toMatchObject([
      { id: '10', owned: true },
      { id: '620', owned: false, installed: true }
    ])
  })

  it.each([
    [401, 'key'],
    [403, 'key'],
    [408, 'timeout'],
    [429, 'rate'],
    [502, 'unavailable'],
    [504, 'timeout'],
    [200, 'malformed']
  ] as const)(
    'reports a safe error for HTTP %s and retains synced games',
    async (status, reason) => {
      const provider = await connected()
      jest
        .spyOn(global, 'fetch')
        .mockResolvedValue(new Response('secret ' + exampleKey, { status }))
      const error: unknown = await provider
        .listLibrary()
        .catch((cause: unknown) => cause)
      expect(error).toBeInstanceOf(SteamSyncError)
      expect(error).toMatchObject({ reason })
      expect(steamSyncMessage(error)).toBeTruthy()
      expect(steamSyncMessage(error)).not.toContain(exampleKey)
      expect(await readData('account.json')).toEqual(goodCache)
      expect(await provider.listEntries?.()).toHaveLength(2)
    }
  )

  it('never exposes a transport or storage exception and preserves the last completed sync', async () => {
    const provider = await connected()
    const secret = new Error(exampleKey)
    const timeout = Object.assign(new Error(exampleKey), {
      name: 'TimeoutError'
    })
    jest
      .spyOn(global, 'fetch')
      .mockRejectedValueOnce(timeout)
      .mockRejectedValueOnce(secret)
      .mockResolvedValueOnce(
        Response.json({ response: { games: [{ appid: 99 }] } })
      )
    jest.spyOn(steamStorage, 'saveData').mockRejectedValueOnce(secret)
    for (const reason of ['timeout', 'offline', 'storage']) {
      const error: unknown = await provider
        .listLibrary()
        .catch((cause: unknown) => cause)
      expect(error).toMatchObject({ reason })
      expect(String(error)).not.toContain(exampleKey)
      expect(steamSyncMessage(error)).toBeTruthy()
    }
    expect(steamSyncMessage(secret)).toBeUndefined()
    expect(
      steamSyncMessage({ reason: 'key', message: exampleKey })
    ).toBeUndefined()
    const changed = new SteamSyncError('key')
    changed.message = exampleKey
    expect(steamSyncMessage(changed)).not.toContain(exampleKey)
    expect(await readData('account.json')).toEqual(goodCache)
    expect(await provider.search('Saved')).toContainEqual(
      expect.objectContaining({ id: '10' })
    )
  })

  function delayedRequest() {
    let start!: () => void
    let finish!: (response: Response) => void
    const started = new Promise<void>((resolve) => {
      start = resolve
    })
    const result = new Promise<Response>((resolve) => {
      finish = resolve
    })
    const network = jest
      .spyOn(global, 'fetch')
      .mockRejectedValue(new Error('Unexpected request'))
      .mockImplementationOnce(() => {
        start()
        return result
      })
    return { started, finish, network }
  }

  it('does not repopulate a disconnected account from a pending response', async () => {
    const provider = await connected()
    const { started, finish } = delayedRequest()
    const old = provider.listLibrary()
    await started
    await provider.disconnect()
    finish(Response.json({ response: { games: [{ appid: 99 }] } }))
    await expect(old).resolves.toMatchObject([{ id: '620', owned: false }])
    expect(await readData('account.json')).toBeUndefined()
    expect(await provider.listEntries?.()).toHaveLength(1)
  })

  it('does not surface an old failure after changing accounts', async () => {
    const provider = await connected()
    const { started, finish } = delayedRequest()
    const next = '76561198012345679'
    jest.spyOn(auth, 'signInToSteam').mockResolvedValue(next)
    const old = provider.listLibrary()
    await started
    await provider.authenticate()
    finish(new Response('', { status: 403 }))
    await expect(old).resolves.toMatchObject([{ id: '620', owned: false }])
    expect(await readData('account.json')).toEqual({ steamId: next, games: [] })
    expect(await hasSteamKey()).toBe(false)
  })

  it('discards a sync that started while a different account was signing in', async () => {
    const provider = await connected()
    const { started, finish } = delayedRequest()
    const next = '76561198012345679'
    let signIn!: (id: string) => void
    const login = new Promise<string>((resolve) => {
      signIn = resolve
    })
    jest.spyOn(auth, 'signInToSteam').mockReturnValue(login)
    const connecting = provider.authenticate()
    const old = provider.listLibrary()
    await started
    signIn(next)
    await connecting
    finish(Response.json({ response: { games: [{ appid: 99 }] } }))
    await expect(old).resolves.toMatchObject([{ id: '620', owned: false }])
    expect(await readData('account.json')).toEqual({ steamId: next, games: [] })
    expect(await provider.listCachedLibrary?.()).toMatchObject([
      { id: '620', owned: false, title: 'Local' }
    ])
  })

  it('keeps the latest sync when requests complete out of order', async () => {
    const provider = await connected()
    const { started, finish, network } = delayedRequest()
    const old = provider.listLibrary()
    await started
    network.mockResolvedValueOnce(
      Response.json({ response: { games: [{ appid: 101 }] } })
    )
    const fresh = await provider.listLibrary()
    finish(Response.json({ response: { games: [{ appid: 99 }] } }))
    await expect(old).resolves.toEqual(fresh)
    expect(await provider.listCachedLibrary?.()).toEqual(fresh)
    expect(await readData('account.json')).toMatchObject({
      games: [{ appid: 101 }]
    })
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
