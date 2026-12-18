import { createHash } from 'node:crypto'
import fs, {
  mkdir,
  readFile,
  readdir,
  symlink,
  truncate,
  writeFile
} from 'node:fs/promises'
import { join } from 'node:path'
import { dirSync, type DirResult } from 'tmp'
import { DatabaseCache } from '../databaseCache'

const blob = '1'.repeat(40)
const other = '2'.repeat(40)
const checked = Date.now() - 10000
const updated = checked - 1000
const rows = Array.from({ length: 40000 }, (_, n) => [
  String(n + 1),
  'Game ' + (n + 1),
  'bin/launch.exe'
])
const json = JSON.stringify(rows) + '\n'
const first = JSON.stringify(rows[0])
let temp: DirResult
let app: string
let folder: string
let file: string
let marker: string
let cache: DatabaseCache

beforeEach(() => {
  temp = dirSync({ unsafeCleanup: true })
  app = join(temp.name, 'profile')
  folder = join(app, 'updates')
  file = join(folder, 'game-index.json')
  marker = join(folder, 'game-index-check.json')
  cache = new DatabaseCache(app)
})
afterEach(() => {
  jest.restoreAllMocks()
  temp.removeCallback()
})

it('tracks checks for the bundled version even before an update is available', async () => {
  expect(await cache.read()).toBeUndefined()
  expect(await cache.lastCheck(blob)).toBeUndefined()
  expect(await readdir(temp.name)).toEqual([])
  await cache.touch(blob, checked)
  expect(await cache.read()).toBeUndefined()
  expect(await new DatabaseCache(app).lastCheck(blob)).toBe(checked)
  expect(await cache.lastCheck(other)).toBeUndefined()
  expect(await readdir(folder)).toEqual(['game-index-check.json'])
  await writeFile(marker, (await readFile(marker, 'utf8')).replace(blob, other))
  expect(await cache.lastCheck(other)).toBeUndefined()
})

it('round-trips multiple paths per ID and does not rewrite the index on an unchanged check', async () => {
  const multi = json.replace(first, '["2","Game 2","bin/game.x86_64"]')
  await cache.save(multi, blob, checked, updated)
  const before = await readFile(file, 'utf8')
  await cache.touch(blob, checked + 100)
  const reboot = new DatabaseCache(app)
  const stored = await reboot.read()
  expect(stored?.blob).toBe(blob)
  expect(stored?.updatedAt).toBe(updated)
  expect(stored?.checkedAt).toBe(checked + 100)
  expect(JSON.stringify(stored?.rows) + '\n').toBe(multi)
  expect(await reboot.lastCheck(blob)).toBe(checked + 100)
  expect(await readFile(file, 'utf8')).toBe(before)
  await writeFile(marker, 'not json')
  expect((await cache.read())?.checkedAt).toBe(checked)
})

it('preserves the last good snapshot on malformed, unsafe or duplicate rows', async () => {
  await cache.save(json, blob, checked, updated)
  const before = await readFile(file, 'utf8')
  for (const row of [
    null,
    [1, 'Game', 'bin/game.exe'],
    ['4294967296', 'Game', 'game.exe'],
    ['1', '../other', 'game.exe'],
    ['1', 'Game', 'bin/../outside.exe'],
    ['1', 'Game', '/bin/game.exe'],
    ['1', 'Game', 'C:\\Games\\game.exe'],
    ['1', 'Game', 'https://example.invalid/game.exe'],
    ['1', 'Game', 'bin/game.exe --play'],
    ['1', 'Game', 'bin/powershell.exe'],
    ['1', 'Game', 'setup.cmd'],
    ['1', 'Game', 'game.exe', 'extra'],
    ['2', 'Game 2', 'BIN/LAUNCH.EXE'],
    ['2', 'Wrong folder', 'different.exe']
  ]) {
    const bad = json.replace(first, JSON.stringify(row))
    await expect(cache.save(bad, other, checked, updated)).rejects.toThrow(
      'Invalid game database'
    )
  }
  expect(await readFile(file, 'utf8')).toBe(before)
  expect(await readdir(folder)).toEqual(['game-index.json'])
})

it('enforces byte, row and distinct game limits before writing', async () => {
  const tooFewIds = rows.map((_, n) => [
    String((n % 34999) + 1),
    'Game',
    n < 34999 ? 'main.exe' : 'second.exe'
  ])
  for (const bad of [
    '{',
    'null',
    ' '.repeat(8 * 1024 * 1024) + '[]',
    JSON.stringify(rows.slice(0, -1)),
    JSON.stringify(Array.from({ length: 120001 }, () => [])),
    JSON.stringify(tooFewIds)
  ]) {
    await expect(cache.save(bad, blob, checked, updated)).rejects.toThrow(
      'Invalid game database'
    )
  }
  expect(await readdir(temp.name)).toEqual([])
})

it('rejects invalid source IDs and nonsensical timestamps', async () => {
  await expect(cache.touch('../../outside', checked)).rejects.toThrow()
  await expect(cache.touch(blob, NaN)).rejects.toThrow()
  await expect(cache.touch(blob, -1)).rejects.toThrow()
  await expect(cache.touch(blob, Date.now() + 86400000)).rejects.toThrow()
  await expect(
    cache.save(json, 'not-a-git-blob', checked, updated)
  ).rejects.toThrow()
  await expect(cache.save(json, blob, checked, checked + 1)).rejects.toThrow()
  await expect(cache.save(json, blob, checked, 1.5)).rejects.toThrow()
  expect(await readdir(temp.name)).toEqual([])
})

it('ignores tampering, bad data with a matching checksum, and oversized files', async () => {
  await cache.save(json, blob, checked, updated)
  const valid = await readFile(file, 'utf8')
  for (const damaged of [
    valid.replace(blob, other),
    valid.replace('Game 2', 'Game 3'),
    '{'
  ]) {
    await writeFile(file, damaged)
    expect(await cache.read()).toBeUndefined()
  }
  const data = { blob, checkedAt: checked, updatedAt: updated, rows: [] }
  const sha256 = createHash('sha256').update(JSON.stringify(data)).digest('hex')
  await writeFile(file, JSON.stringify({ sha256, data }))
  expect(await cache.read()).toBeUndefined()
  await truncate(file, 8 * 1024 * 1024 + 1024)
  expect(await cache.read()).toBeUndefined()
})

it('skips cancelled writes before touching the profile', async () => {
  const controller = new AbortController()
  controller.abort()
  await expect(
    cache.save(json, blob, checked, updated, controller.signal)
  ).rejects.toMatchObject({ name: 'AbortError' })
  expect(await readdir(temp.name)).toEqual([])
})

it('removes a cancelled temporary file after flushing and keeps the previous snapshot', async () => {
  await cache.save(json, blob, checked, updated)
  const before = await readFile(file, 'utf8')
  const controller = new AbortController()
  const open = fs.open
  jest.spyOn(fs, 'open').mockImplementationOnce(async (...args) => {
    const handle = await open(...args)
    const sync = handle.sync.bind(handle)
    jest.spyOn(handle, 'sync').mockImplementationOnce(async () => {
      await sync()
      controller.abort()
    })
    return handle
  })
  await expect(
    cache.save(json, other, checked, updated, controller.signal)
  ).rejects.toMatchObject({ name: 'AbortError' })
  expect(await readFile(file, 'utf8')).toBe(before)
  expect(await readdir(folder)).toEqual(['game-index.json'])
})

it('reports a committed update if cancellation arrives after the atomic rename', async () => {
  const controller = new AbortController()
  const rename = fs.rename
  jest.spyOn(fs, 'rename').mockImplementationOnce(async (...args) => {
    await rename(...args)
    controller.abort()
  })
  await cache.save(json, blob, checked, updated, controller.signal)
  expect(controller.signal.aborted).toBe(true)
  expect((await cache.read())?.blob).toBe(blob)
  expect(await readdir(folder)).toEqual(['game-index.json'])
})

it('serializes competing replacements across instances and keeps no temporary files', async () => {
  const second = new DatabaseCache(app)
  await Promise.all([
    cache.save(json, blob, checked, updated),
    second.touch(blob, checked + 500),
    second.save(json, other, checked + 100, updated + 100)
  ])
  const saved = await cache.read()
  expect(saved?.blob).toBe(other)
  expect(saved?.checkedAt).toBe(checked + 100)
  expect((await readdir(folder)).sort()).toEqual([
    'game-index-check.json',
    'game-index.json'
  ])
})

it('refuses redirected profile folders and non-file targets', async () => {
  const outside = join(temp.name, 'unrelated')
  await mkdir(app)
  await mkdir(outside)
  await symlink(outside, folder, 'junction')
  expect(await cache.read()).toBeUndefined()
  await expect(cache.touch(blob, checked)).rejects.toThrow('Ember profile')
  await expect(cache.save(json, blob, checked, updated)).rejects.toThrow(
    'Ember profile'
  )
  expect(await readdir(outside)).toEqual([])
  const separate = new DatabaseCache(join(temp.name, 'other'))
  await mkdir(join(temp.name, 'other', 'updates', 'game-index-check.json'), {
    recursive: true
  })
  await expect(separate.touch(blob, checked)).rejects.toThrow('Ember profile')
  expect(await separate.lastCheck(blob)).toBeUndefined()
})
