import {
  mkdir,
  readFile,
  readdir,
  symlink,
  truncate,
  writeFile
} from 'node:fs/promises'
import { join } from 'node:path'
import { dirSync, type DirResult } from 'tmp'
import { LocalDetection } from '../localDetection'
import * as identity from '../localIdentity'

const stock = [['620', 'Portal 2', 'portal2.exe']]
const refreshed = [['400', 'Portal', 'portal.exe']]
const newGame = 'C:/Games/Portal/portal.exe'
const portal = 'C:/Games/Portal 2/portal2.exe'
const game = '/games/Moonlight Hollow/moonlight.x86_64'
const items = [
  {
    name: 'Moonlight Hollow',
    token: 'omit-me',
    cover: 'https://example.invalid/omit-me',
    executables: [
      { name: 'moonlight.x86_64', os: 'linux', extra: 'omit-me' },
      { name: 'bin\\moonlight.exe', os: 'win32', token: 'omit-me' },
      { name: '/private/omit-me.exe' },
      { name: '../omit-me.exe' },
      { name: 'https://example.invalid/omit-me.exe' }
    ]
  },
  { name: 'Ignore this record', executables: [{ name: 'C:/omit-me.exe' }] }
]

let temp: DirResult
let root: string
let assets: string
let index: string
let saved: string
let source: string
let detection: LocalDetection
beforeEach(async () => {
  temp = dirSync({ unsafeCleanup: true })
  root = join(temp.name, 'profile')
  assets = join(temp.name, 'assets')
  index = join(assets, 'game-index.json')
  saved = join(root, 'providers', 'local', 'discord-games.json')
  source = join(temp.name, 'selected.json')
  await mkdir(assets)
  await writeFile(index, JSON.stringify(stock))
  await writeFile(source, JSON.stringify(items))
  detection = new LocalDetection(root, assets)
})
afterEach(() => {
  jest.restoreAllMocks()
  temp.removeCallback()
})

it('loads the bundled index lazily once and never opens a game', async () => {
  expect(detection.identify(portal)).toBeUndefined()
  const loading = detection.ready()
  expect(detection.ready()).toBe(loading)
  await loading
  await writeFile(index, '[]')
  await detection.ready()
  expect(detection.identify(portal)).toEqual({ source: 'index', appId: '620' })
  expect(detection.identify('C:/Games/Other/portal2.exe')).toBeUndefined()
  expect(detection.count).toBe(0)
  expect((await readdir(temp.name)).sort()).toEqual(['assets', 'selected.json'])
})

it('keeps only usable names and relative executables in the profile, including after restart', async () => {
  await detection.importFile(source)
  expect(detection.count).toBe(1)
  const actual: unknown = JSON.parse(await readFile(saved, 'utf8'))
  expect(actual).toEqual([
    {
      name: 'Moonlight Hollow',
      executables: [
        { name: 'moonlight.x86_64', os: 'linux' },
        { name: 'bin/moonlight.exe', os: 'win32' }
      ]
    }
  ])
  const restarted = new LocalDetection(root, assets)
  await restarted.ready()
  expect(restarted.count).toBe(1)
  for (const file of [game, 'C:/Games/bin/moonlight.exe'])
    expect(restarted.identify(file)).toEqual({
      source: 'discord',
      title: 'Moonlight Hollow'
    })
  await restarted.remove()
  await restarted.remove()
  expect(restarted.count).toBe(0)
  expect(restarted.identify(game)).toBeUndefined()
  expect(restarted.identify(portal)).toEqual({ source: 'index', appId: '620' })
  expect(await readdir(join(root, 'providers', 'local'))).toEqual([])
  expect(await readFile(source, 'utf8')).toBe(JSON.stringify(items))
  expect(await readFile(index, 'utf8')).toBe(JSON.stringify(stock))
})

it('retains built-in precedence and never resolves a built-in collision via a fallback', async () => {
  await writeFile(
    index,
    JSON.stringify([
      ...stock,
      ['10', 'Shared', 'shared.exe'],
      ['20', 'Shared', 'shared.exe']
    ])
  )
  await writeFile(
    source,
    JSON.stringify([
      {
        name: 'Wrong Edition',
        executables: [{ name: 'portal2.exe' }, { name: 'shared.exe' }]
      }
    ])
  )
  await detection.importFile(source)
  expect(detection.identify(portal)).toEqual({ source: 'index', appId: '620' })
  expect(detection.identify('C:/Games/Other/shared.exe')?.source).toBe(
    'discord'
  )
  expect(detection.identify('C:/Games/Shared/shared.exe')).toBeUndefined()
})

it('preserves the last good list when a file is unreadable, unsafe, invalid or over 20 MiB', async () => {
  await detection.importFile(source)
  const previous = await readFile(saved, 'utf8')
  for (const value of [
    '{"secret":"omit-me" bad',
    '{}',
    '[]',
    '[{"name":"Test"}]',
    '[null]'
  ]) {
    await writeFile(source, value)
    await expect(detection.importFile(source)).rejects.toThrow(
      /^Choose a JSON array|^No supported/
    )
  }
  await expect(detection.importFile(assets)).rejects.toThrow('readable local')
  await expect(
    detection.importFile('https://example.invalid/games.json')
  ).rejects.toThrow('readable local')
  await truncate(source, 20 * 1024 * 1024 + 1)
  await expect(detection.importFile(source)).rejects.toThrow('20 MiB')
  expect(await readFile(saved, 'utf8')).toBe(previous)
  expect(detection.identify(game)?.title).toBe('Moonlight Hollow')
})

it('isolates damaged profile and bundled files from the other source', async () => {
  await mkdir(join(root, 'providers', 'local'), { recursive: true })
  await writeFile(saved, '{')
  await detection.ready()
  expect(detection.count).toBe(0)
  expect(detection.identify(portal)?.appId).toBe('620')
  await detection.importFile(source)
  await writeFile(index, '{')
  const restarted = new LocalDetection(root, assets)
  await restarted.ready()
  expect(restarted.identify(portal)).toBeUndefined()
  expect(restarted.identify(game)?.title).toBe('Moonlight Hollow')
})

it('orders import and removal initiated during startup', async () => {
  await Promise.all([detection.importFile(source), detection.remove()])
  expect(detection.count).toBe(0)
  expect(detection.identify(game)).toBeUndefined()
  expect(await readdir(join(root, 'providers', 'local'))).toEqual([])
})

it('refuses a linked profile directory before overwriting or removing files', async () => {
  const target = join(temp.name, 'game')
  const original = join(target, 'discord-games.json')
  await mkdir(target)
  await mkdir(join(root, 'providers'), { recursive: true })
  await writeFile(original, JSON.stringify(items))
  await symlink(target, join(root, 'providers', 'local'), 'junction')
  await detection.ready()
  expect(detection.count).toBe(0)
  await expect(detection.importFile(source)).rejects.toThrow('Ember profile')
  await expect(detection.remove()).rejects.toThrow('Ember profile')
  expect(await readFile(original, 'utf8')).toBe(JSON.stringify(items))
})

it('loads the updater cache on restart and keeps the original files untouched', async () => {
  await detection.importFile(source)
  const before = await readFile(saved)
  const readCached = jest.fn().mockResolvedValue(refreshed)
  const restarted = new LocalDetection(root, assets, readCached)
  expect(readCached).not.toHaveBeenCalled()
  await Promise.all([restarted.ready(), restarted.ready()])
  expect(readCached).toHaveBeenCalledTimes(1)
  expect(restarted.identify(newGame)?.appId).toBe('400')
  expect(restarted.identify(portal)).toBeUndefined()
  expect(restarted.identify(game)?.title).toBe('Moonlight Hollow')
  expect(restarted.count).toBe(1)
  expect(await readFile(saved)).toEqual(before)
  expect(await readFile(index, 'utf8')).toBe(JSON.stringify(stock))
})

it('retains bundled matches if the saved update is missing, malformed or unusable', async () => {
  for (const cached of [
    undefined,
    [],
    [null],
    [['12', 'x', '../bad.exe']],
    [...stock, ['bad']]
  ]) {
    const local = new LocalDetection(root, assets, () =>
      Promise.resolve(cached)
    )
    await local.ready()
    expect(local.identify(portal)?.appId).toBe('620')
  }
  const offline = new LocalDetection(root, assets, () =>
    Promise.reject(new Error('disk error'))
  )
  await offline.ready()
  expect(offline.identify(portal)?.appId).toBe('620')
})

it('swaps a full snapshot without merging obsolete IDs or replacing user hints', async () => {
  await detection.importFile(source)
  const before = await readFile(saved)
  const correction = [['999', 'Portal 2', 'portal2.exe']]
  const updating = detection.applyIndex(correction)
  expect(detection.identify(portal)?.appId).toBe('620')
  await updating
  expect(detection.identify(portal)?.appId).toBe('999')
  expect(detection.identify(game)?.source).toBe('discord')
  for (const bad of [[], [null], [['123', 'A', '../invalid.exe']]]) {
    await expect(detection.applyIndex(bad)).rejects.toThrow('invalid')
    expect(detection.identify(portal)?.appId).toBe('999')
  }
  expect(await readFile(saved)).toEqual(before)
  await detection.remove()
  expect(detection.identify(portal)?.appId).toBe('999')
  expect(detection.identify(game)).toBeUndefined()
})

it('prepares a usable lookup before saving and preserves both lookups on failed save', async () => {
  await detection.importFile(source)
  const before = await readFile(saved, 'utf8')
  const commit = jest
    .fn<Promise<void>, []>()
    .mockRejectedValueOnce(new Error('Storage full'))
  const ambiguous = [...stock, ['999', 'Portal 2', 'portal2.exe']]
  await expect(detection.applyIndex(ambiguous, commit)).rejects.toThrow(
    'invalid'
  )
  expect(commit).not.toHaveBeenCalled()
  await expect(detection.applyIndex(refreshed, commit)).rejects.toThrow(
    'Storage full'
  )
  expect(commit).toHaveBeenCalledTimes(1)
  expect(detection.identify(portal)?.appId).toBe('620')
  expect(detection.identify(newGame)).toBeUndefined()
  expect(detection.identify(game)?.title).toBe('Moonlight Hollow')
  expect(await readFile(saved, 'utf8')).toBe(before)
  await detection.remove()
  expect(detection.identify(portal)?.appId).toBe('620')
})

it('keeps the previous matches live and serializes edits during the save', async () => {
  await detection.importFile(source)
  let finish!: () => void
  let saving!: () => void
  const pending = new Promise<void>((resolve) => {
    finish = resolve
  })
  const started = new Promise<void>((resolve) => {
    saving = resolve
  })
  const update = detection.applyIndex(refreshed, () => {
    saving()
    return pending
  })
  await started
  const removal = detection.remove()
  expect(detection.identify(portal)?.appId).toBe('620')
  expect(detection.identify(newGame)).toBeUndefined()
  expect(detection.identify(game)?.source).toBe('discord')
  finish()
  await update
  expect(detection.identify(portal)).toBeUndefined()
  expect(detection.identify(newGame)?.appId).toBe('400')
  expect(detection.identify(game)?.source).toBe('discord')
  await removal
  expect(detection.identify(game)).toBeUndefined()
})

it('serializes simultaneous automatic refreshes, imports and removals', async () => {
  await Promise.all([
    detection.applyIndex(refreshed),
    detection.importFile(source)
  ])
  expect(detection.identify(newGame)?.appId).toBe('400')
  expect(detection.identify(game)?.source).toBe('discord')
  await Promise.all([
    detection.applyIndex(stock),
    detection.remove(),
    detection.applyIndex(refreshed)
  ])
  expect(detection.count).toBe(0)
  expect(detection.identify(newGame)?.appId).toBe('400')
  expect(detection.identify(game)).toBeUndefined()
})

it('retries initialization after a failed edit instead of reusing a rejected promise', async () => {
  jest
    .spyOn(identity, 'createIdentityIndexAsync')
    .mockRejectedValueOnce(new Error('interrupted'))
  await expect(detection.importFile(source)).rejects.toThrow('interrupted')
  await detection.importFile(source)
  expect(detection.identify(game)?.source).toBe('discord')
  expect(detection.identify(portal)?.appId).toBe('620')
})
