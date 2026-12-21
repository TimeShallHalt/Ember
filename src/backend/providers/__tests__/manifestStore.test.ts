import { mkdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { dirSync, type DirResult } from 'tmp'
import { app } from 'electron'
import * as library from '../steamLibrary'
import {
  generateManifest,
  manifestLua,
  provisionManifest,
  readProvisioned,
  searchManifests,
  writeLuaPlugin
} from '../manifestStore'

jest.mock('electron', () => ({
  app: { getPath: jest.fn() }
}))

const json = (body: unknown, init?: ResponseInit) =>
  new Response(JSON.stringify(body), {
    status: 200,
    headers: { 'content-type': 'application/json' },
    ...init
  })
const urlOf = (input: string | URL | Request) =>
  typeof input === 'string'
    ? input
    : input instanceof URL
      ? input.href
      : input.url

const lua = [
  'addappid(400)',
  'addappid(402,0,"1d9699c90f13a7549a97e5935b9eb152502aa664ce6944a56573c5f9a5c6d2f1")',
  'setManifestid(402,"7655374749121348667")'
].join('\n')

describe('Steam manifest store client', () => {
  let temp: DirResult

  beforeEach(() => {
    temp = dirSync({ unsafeCleanup: true })
    jest.spyOn(app, 'getPath').mockReturnValue(temp.name)
  })

  afterEach(() => {
    jest.restoreAllMocks()
    temp.removeCallback()
  })

  it('validates Lua files to addappid and setManifestid declarations', () => {
    expect(manifestLua.safeParse(lua).success).toBe(true)
    expect(
      manifestLua.safeParse('addappid(402,0,"' + 'A'.repeat(64) + '")').success
    ).toBe(true)
    expect(manifestLua.safeParse('').success).toBe(false)
    expect(manifestLua.safeParse(lua + '\nos.execute("whoami")').success).toBe(
      false
    )
    expect(manifestLua.safeParse('addappid(402,0,"not-a-key")').success).toBe(
      false
    )
  })

  it('searches the manifest service with a bounded response and maps hits', async () => {
    const network = jest.spyOn(global, 'fetch').mockResolvedValue(
      json({
        code: 0,
        message: 'ok',
        data: {
          results: [
            {
              id: '620',
              name: 'Portal 2',
              image: 'https://shared.akamai.steamstatic.com/portal2.jpg'
            },
            { id: 400, name: 'Portal' },
            { id: 'not-an-app', name: 'Bad' },
            { id: '400', name: 'Duplicate' }
          ]
        }
      })
    )
    const hits = await searchManifests('portal')

    expect(network).toHaveBeenCalledTimes(1)
    const [url, options] = network.mock.calls[0]
    expect(urlOf(url)).toBe('https://steamtools.games/api/search?query=portal')
    expect(options).toMatchObject({ credentials: 'omit', redirect: 'error' })
    expect(hits).toEqual([
      {
        id: '620',
        name: 'Portal 2',
        image: 'https://shared.akamai.steamstatic.com/portal2.jpg'
      },
      { id: '400', name: 'Portal', image: undefined }
    ])
  })

  it('generates a manifest, fetches its Lua, and rejects mismatched payloads', async () => {
    const network = jest
      .spyOn(global, 'fetch')
      .mockResolvedValueOnce(
        json({
          code: 0,
          data: {
            appId: '400',
            branch: 'public',
            branches: ['public'],
            gameName: 'Portal'
          }
        })
      )
      .mockResolvedValueOnce(new Response(lua, { status: 200 }))
      .mockResolvedValueOnce(
        json({
          code: 0,
          data: {
            appId: '401',
            branch: 'public',
            branches: ['public'],
            gameName: 'Portal 2'
          }
        })
      )
      .mockResolvedValueOnce(new Response(lua, { status: 200 }))
    const file = await generateManifest('400')

    expect(network).toHaveBeenCalledTimes(2)
    expect(network.mock.calls[0][1]).toMatchObject({
      method: 'POST',
      body: JSON.stringify({ appId: '400' })
    })
    expect(urlOf(network.mock.calls[1][0])).toBe(
      'https://steamtools.games/api/files/400/lua'
    )
    expect(file).toMatchObject({
      appId: '400',
      branch: 'public',
      gameName: 'Portal',
      lua
    })

    // A response naming another app is refused before any file is written.
    await expect(generateManifest('400')).rejects.toThrow('different app')
  })

  it('deploys the Lua file into the Steam config directory and records it', async () => {
    const root = join(temp.name, 'Steam')
    await mkdir(join(root, 'config'), { recursive: true })
    await mkdir(join(root, 'steamapps'), { recursive: true })
    jest.spyOn(library, 'getSteamLibraryFolders').mockResolvedValue([root])
    const fetchMock = jest
      .spyOn(global, 'fetch')
      .mockResolvedValueOnce(
        json({
          code: 0,
          data: {
            appId: '400',
            branch: 'public',
            branches: ['public'],
            gameName: 'Portal'
          }
        })
      )
      .mockResolvedValueOnce(new Response(lua, { status: 200 }))

    const record = await provisionManifest('400')

    expect(fetchMock).toHaveBeenCalledTimes(2)
    expect(record.luaPath).toBe(join(root, 'config', 'stplug-in', '400.lua'))
    expect(await readFile(record.luaPath, 'utf8')).toBe(lua + '\n')
    const provisioned = await readProvisioned()
    expect(provisioned.get('400')).toMatchObject({
      id: '400',
      title: 'Portal',
      branch: 'public'
    })
  })

  it('refuses invalid app IDs and unsafe responses before touching Steam folders', async () => {
    await expect(writeLuaPlugin('../400', lua)).rejects.toThrow(
      'Invalid Steam App ID.'
    )
    await expect(
      writeLuaPlugin('400', 'addappid(400)\nos.execute(1)')
    ).rejects.toThrow('unsupported format')
    expect(jest.spyOn(global, 'fetch')).not.toHaveBeenCalled()
  })

  it('reports upstream missing-app errors and rate limits', async () => {
    jest
      .spyOn(global, 'fetch')
      .mockResolvedValueOnce(
        json(
          {
            code: -1,
            message: 'App 99999999 is not in the ManifestHub database yet.'
          },
          { status: 404 }
        )
      )
    await expect(generateManifest('99999999')).rejects.toThrow(
      'not in the ManifestHub database yet'
    )

    jest
      .spyOn(global, 'fetch')
      .mockResolvedValueOnce(
        new Response('{}', { status: 429, headers: { 'retry-after': '2' } })
      )
    await expect(searchManifests('portal')).rejects.toThrow(/rate limiting/)
  })
})
