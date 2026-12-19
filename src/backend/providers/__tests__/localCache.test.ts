import { createHash } from 'node:crypto'
import { mkdir, readdir, readFile, rmdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { dirSync, type DirResult } from 'tmp'
import { LocalCache, type LocalCacheEntry } from '../localCache'

const id = 'local-123'
const filename = createHash('sha256').update(id).digest('hex') + '.json'
const cover =
  'https://shared.akamai.steamstatic.com/apps/620/library_600x900.jpg'
const steam = {
  source: 'steam' as const,
  id: '620',
  title: 'Portal 2',
  url: 'https://store.steampowered.com/app/620/',
  linux: true,
  coverUrl: cover
}
const ign = {
  url: 'https://www.ign.com/games/portal-2',
  score: '9.5/10',
  reviewUrl: 'https://www.ign.com/articles/2011/04/19/portal-2-review',
  wikidataUrl: 'https://www.wikidata.org/wiki/Q279446'
}
const record: LocalCacheEntry = {
  info: {
    status: 'matched',
    match: steam,
    revision: 3,
    updatedAt: 1780000000000,
    manual: true,
    compatibility: {
      protonTier: 'platinum',
      protonReports: 42,
      steamDeck: 'verified',
      steamOs: 'compatible'
    },
    drm: { status: 'unknown' },
    ign
  },
  fields: {
    coverUrl: cover,
    description: 'A puzzle game.',
    gallery: [{ kind: 'image', url: cover + '?t=2' }],
    genres: ['Puzzle'],
    requirements: { linux: [{ tier: 'minimum', specs: { Memory: '4 GB' } }] }
  }
}

let directory: DirResult
let folder: string
let cache: LocalCache
beforeEach(() => {
  directory = dirSync({ unsafeCleanup: true })
  folder = join(directory.name, 'providers', 'local')
  cache = new LocalCache(directory.name)
})
afterEach(() => directory.removeCallback())

it('persists only validated display data under a hash of the local ID', async () => {
  expect(await cache.read(id)).toBeUndefined()
  const extra = {
    info: { ...record.info, raw: 'private' },
    fields: {
      ...record.fields,
      provider: 'steam' as const,
      id: '620',
      installed: false,
      owned: false,
      installPath: 'private',
      raw: 'private',
      events: [{ label: 'private', date: 10 }]
    }
  }
  const saved = await cache.write(id, extra)
  expect(saved).toEqual(record)
  expect(saved).not.toBe(extra)
  expect(saved.fields).not.toBe(extra.fields)
  expect(await readdir(folder)).toEqual([filename])
  expect(JSON.parse(await readFile(join(folder, filename), 'utf8'))).toEqual(
    record
  )
  expect(await new LocalCache(directory.name).read(id)).toEqual(record)
  expect(await cache.read(steam.id)).toBeUndefined()
})

it('accepts matched GOG records and keeps their own CDN artwork', async () => {
  const url = 'https://images-1.gog-statics.com/cover.webp'
  const gog: LocalCacheEntry = {
    info: {
      status: 'matched',
      revision: 1,
      match: {
        source: 'gog',
        title: 'Example',
        url: 'https://www.gog.com/en/game/example',
        id: '1234'
      },
      drm: { status: 'drm-free' }
    },
    fields: { coverUrl: url, gallery: [{ kind: 'image', url }] }
  }
  await cache.write(id, gog)
  expect(await cache.read(id)).toEqual(gog)
})

it.each(['unmatched', 'ignored', 'error'] as const)(
  'stores %s without retaining old art or links',
  async (status) => {
    const info = { status, revision: 4, updatedAt: 42 }
    await cache.write(id, { ...record, info: { ...record.info, ...info } })
    expect(await cache.read(id)).toEqual({ info: { ...info, manual: true } })
  }
)

it('accepts only fixed-length hashed keys for a negative lookup', async () => {
  const info = { status: 'unmatched' as const, revision: 8 }
  const lookupKey = createHash('sha256').update('a local query').digest('hex')
  await cache.write(id, { info, lookupKey })
  await expect(
    cache.write(id, { info, lookupKey: 'a local query' })
  ).rejects.toThrow()
  expect(await cache.read(id)).toEqual({ info, lookupKey })
})

it.each(['disabled', 'pending'] as const)(
  'rejects a temporary %s state and keeps the good record',
  async (status) => {
    await cache.write(id, record)
    await expect(
      cache.write(id, { info: { status, revision: 5 } })
    ).rejects.toThrow('Invalid local game metadata.')
    expect(await cache.read(id)).toEqual(record)
  }
)

it('treats malformed, oversized or unsafe cache files as misses', async () => {
  await mkdir(folder, { recursive: true })
  const invalid = [
    '{',
    JSON.stringify({ ...record, unknown: 'x'.repeat(256 * 1024) }),
    ...[
      { status: 'pending' },
      { match: undefined },
      { match: { ...steam, id: '621' } },
      {
        match: {
          ...steam,
          url: 'https://store.steampowered.com.bad.test/app/620/'
        }
      },
      { match: { ...steam, coverUrl: 'file:///private.jpg' } },
      { ign: { ...ign, url: 'https://www.ign.com@fake.test/games/portal-2' } },
      { ign: { ...ign, reviewUrl: 'http://www.ign.com/articles/review' } },
      { ign: { ...ign, wikidataUrl: 'https://www.wikidata.org/wiki/Q0' } },
      { ign: { ...ign, score: '11/10' } },
      { drm: { status: 'unverified' } },
      { compatibility: { protonReports: -1 } }
    ].map((patch) => JSON.stringify({ info: { ...record.info, ...patch } })),
    ...[
      { gallery: [{ kind: 'image', url: 'data:text/plain,hello' }] },
      { logoUrl: 'http://shared.akamai.steamstatic.com/cover.jpg' },
      { coverUrl: 'https://images.gog-statics.com/wrong-source.png' },
      { heroUrl: 'https://example.test/hero.jpg' }
    ].map((fields) => JSON.stringify({ info: record.info, fields }))
  ]
  for (const contents of invalid) {
    await writeFile(join(folder, filename), contents)
    expect(await cache.read(id)).toBeUndefined()
  }
})

it('orders replacement and removal across instances without retaining temporary files', async () => {
  const other = new LocalCache(directory.name)
  const last: LocalCacheEntry = { info: { status: 'ignored', revision: 6 } }
  await Promise.all([
    cache.write(id, record),
    other.remove(id),
    cache.write(id, last)
  ])
  expect(await other.read(id)).toEqual(last)
  await Promise.all([
    cache.write(id, record),
    other.remove(id),
    other.remove(id)
  ])
  expect(await cache.read(id)).toBeUndefined()
  expect(await readdir(folder)).toEqual([])
})

it('cleans up after a failed atomic replacement and allows later writes', async () => {
  const path = join(folder, filename)
  await mkdir(path, { recursive: true })
  await expect(cache.write(id, record)).rejects.toThrow()
  expect(await readdir(folder)).toEqual([filename])
  await rmdir(path)
  await cache.write(id, record)
  expect(await cache.read(id)).toEqual(record)
})
