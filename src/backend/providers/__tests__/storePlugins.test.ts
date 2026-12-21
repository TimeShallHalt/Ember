import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createStorePlugin, loadStorePlugins } from '../storePlugins'

const mockOpenExternal = jest
  .fn<Promise<void>, [string]>()
  .mockResolvedValue(undefined)
jest.mock('electron', () => ({
  shell: { openExternal: (url: string) => mockOpenExternal(url) }
}))
const origin = 'https://example.com'
const game = { id: 'planet', title: 'Planet', url: origin + '/planet' }
const plugin = {
  version: 1,
  name: 'Example',
  id: 'example',
  origin,
  games: [game]
}

describe('community store plugins', () => {
  it('isolates invalid manifests during startup discovery', () => {
    const root = mkdtempSync(join(tmpdir(), 'ember-plugin-'))
    const folder = join(root, 'store-plugins')
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined)
    try {
      mkdirSync(folder)
      writeFileSync(join(folder, 'a.json'), '{')
      writeFileSync(join(folder, 'b.json'), JSON.stringify(plugin))
      writeFileSync(join(folder, 'c.js'), JSON.stringify(plugin))
      const found: string[] = []
      loadStorePlugins(root, (store) => found.push(store.id))
      expect(found).toEqual(['plugin-example'])
      expect(warn).toHaveBeenCalledTimes(1)
    } finally {
      warn.mockRestore()
      rmSync(root, { recursive: true, force: true })
    }
  })
  it('lists unowned products and checks out only known IDs', async () => {
    const store = createStorePlugin(plugin)
    expect(store.id).toBe('plugin-example')
    expect(await store.search('LAN')).toMatchObject([
      { owned: false, installed: false, title: 'Planet' }
    ])
    expect(await store.getDetail('planet')).toMatchObject({
      provider: store.id
    })
    await expect(store.buy!('unknown')).rejects.toThrow()
    await store.buy!('planet')
    expect(mockOpenExternal).toHaveBeenCalledWith(game.url)
  })
  it.each([
    { version: 2 },
    { id: '../../test' },
    { feed: 'https://other.example' },
    { games: [game, game] },
    { games: [{ ...game, url: 'file:///test' }] },
    { games: [{ ...game, owned: true }] }
  ])('rejects invalid manifest %p', (patch) => {
    expect(() => createStorePlugin({ ...plugin, ...patch })).toThrow()
  })
  it('retains the last catalog when a feed switches checkout origins', async () => {
    const old = global.fetch
    global.fetch = jest
      .fn()
      .mockResolvedValueOnce(Response.json([{ ...game, title: 'New' }]))
      .mockResolvedValueOnce(
        Response.json([{ ...game, url: 'https://other.example' }])
      )
    try {
      const store = createStorePlugin({ ...plugin, feed: origin + '/feed' })
      expect(await store.search('')).toMatchObject([{ title: 'New' }])
      await expect(store.search('')).rejects.toThrow()
      expect(await store.getDetail('planet')).toMatchObject({ title: 'New' })
      expect(global.fetch).toHaveBeenCalledWith(
        origin + '/feed',
        expect.objectContaining({ credentials: 'omit', redirect: 'error' })
      )
    } finally {
      global.fetch = old
    }
  })
})
