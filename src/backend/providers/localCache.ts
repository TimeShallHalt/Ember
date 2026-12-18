import { createHash, randomUUID } from 'node:crypto'
import { lstat, mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { z } from 'zod'
import type { GameDetail, LocalGameInfo } from 'common/types/ember'
import { localCatalogImage } from './localCatalog'

export type LocalCacheEntry = {
  info: LocalGameInfo
  fields?: Partial<GameDetail>
  lookupKey?: string
}

const maxBytes = 256 * 1024
const counter = z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER)
const text = (max: number) =>
  z
    .string()
    .max(max)
    .refine((value) => !value.includes('\0'))
const list = z.array(text(500)).max(60)
const image = z.string().min(1).max(1500)
const specs = z
  .array(
    z.object({
      tier: z.enum(['minimum', 'recommended', 'high']),
      specs: z.record(
        z
          .string()
          .min(1)
          .max(128)
          .refine(
            (key) => !['__proto__', 'prototype', 'constructor'].includes(key)
          ),
        text(2048)
      )
    })
  )
  .max(3)

// Strip anything outside the catalog's display fields, including identity,
// ownership, install state, launch settings, activity and raw API responses.
const display = z
  .object({
    coverUrl: image,
    capsuleUrl: image,
    heroUrl: image,
    logoUrl: image,
    gallery: z
      .array(z.object({ kind: z.literal('image'), url: image }))
      .max(24),
    description: text(5000),
    tagline: text(240),
    developers: list,
    publishers: list,
    genres: list,
    tags: list,
    features: list,
    languages: list,
    releaseDate: text(128),
    requirements: z.object({
      windows: specs.optional(),
      linux: specs.optional()
    })
  })
  .partial()

const match = z
  .object({
    source: z.enum(['steam', 'gog']),
    id: z
      .string()
      .regex(/^[1-9]\d{0,9}$/)
      .refine((id) => Number(id) <= 0xffffffff),
    title: z.string().trim().min(1).max(250),
    url: z.string().max(512),
    coverUrl: image.optional(),
    linux: z.boolean().optional()
  })
  .refine(({ source, id, url }) =>
    source === 'steam'
      ? url === 'https://store.steampowered.com/app/' + id + '/'
      : /^https:\/\/www\.gog\.com\/en\/game\/[a-zA-Z0-9_-]{1,200}$/.test(url)
  )

const compatibility = z
  .object({
    protonTier: z.enum([
      'platinum',
      'gold',
      'silver',
      'bronze',
      'borked',
      'pending'
    ]),
    protonReports: counter.max(0xffffffff),
    steamDeck: z.enum(['unknown', 'unsupported', 'playable', 'verified']),
    steamOs: z.enum(['unknown', 'unsupported', 'compatible'])
  })
  .partial()
const drm = z.union([
  z.object({ status: z.literal('reported'), notice: text(240) }),
  z.object({ status: z.enum(['drm-free', 'unknown']) })
])
const ign = z.object({
  url: z
    .string()
    .max(1100)
    .regex(/^https:\/\/www\.ign\.com\/games\/[a-z0-9]+(?:-[a-z0-9]+)*$/)
    .optional(),
  score: z
    .string()
    .regex(/^(?:\d(?:\.\d{1,2})?|10(?:\.00?)?)\/10$/)
    .optional(),
  reviewUrl: z
    .string()
    .max(1100)
    .regex(
      /^https:\/\/www\.ign\.com\/articles\/(?:\d{4}\/\d{2}\/\d{2}\/)?[a-z0-9]+(?:-[a-z0-9]+)*$/
    )
    .optional(),
  wikidataUrl: z
    .string()
    .max(1100)
    .regex(/^https:\/\/www\.wikidata\.org\/wiki\/Q[1-9]\d*$/)
})
const base = {
  revision: counter,
  updatedAt: counter.optional(),
  manual: z.boolean().optional()
}
const entry = z.union([
  z
    .object({
      info: z.object({
        ...base,
        status: z.literal('matched'),
        identifiedBy: z.enum(['index', 'discord']).optional(),
        match,
        compatibility: compatibility.optional(),
        drm: drm.optional(),
        ign: ign.optional()
      }),
      fields: display.optional()
    })
    .refine(({ info, fields }) =>
      [
        info.match.coverUrl,
        fields?.coverUrl,
        fields?.capsuleUrl,
        fields?.heroUrl,
        fields?.logoUrl,
        ...(fields?.gallery ?? []).map(({ url }) => url)
      ].every(
        (url) =>
          url === undefined || localCatalogImage(url, info.match.source) === url
      )
    ),
  z.object({
    lookupKey: z
      .string()
      .regex(/^[a-f0-9]{64}$/)
      .optional(),
    info: z.object({
      ...base,
      status: z.enum(['unmatched', 'ignored', 'error'])
    })
  })
])

// Order operations even across window reloads. Other game IDs remain independent.
const pending = new Map<string, Promise<unknown>>()
async function serialize<T>(file: string, operation: () => Promise<T>) {
  const previous = pending.get(file) ?? Promise.resolve()
  const task = previous.then(operation, operation)
  pending.set(file, task)
  try {
    return await task
  } finally {
    if (pending.get(file) === task) pending.delete(file)
  }
}

export class LocalCache {
  private readonly directory: string

  constructor(root: string) {
    this.directory = join(root, 'providers', 'local')
  }

  private file(id: string) {
    const hash = createHash('sha256').update(id).digest('hex')
    return join(this.directory, hash + '.json')
  }

  read(id: string): Promise<LocalCacheEntry | undefined> {
    const file = this.file(id)
    return serialize(file, async () => {
      try {
        const stat = await lstat(file)
        if (!stat.isFile() || stat.size > maxBytes) return
        return entry.parse(JSON.parse(await readFile(file, 'utf8')))
      } catch {
        return undefined
      }
    })
  }

  async write(id: string, record: LocalCacheEntry): Promise<LocalCacheEntry> {
    const parsed = entry.safeParse(record)
    if (!parsed.success) throw new Error('Invalid local game metadata.')
    const data = JSON.stringify(parsed.data)
    if (Buffer.byteLength(data) > maxBytes)
      throw new Error('Invalid local game metadata.')
    const file = this.file(id)
    return serialize(file, async () => {
      await mkdir(this.directory, { recursive: true, mode: 0o700 })
      const temp = join(this.directory, randomUUID() + '.tmp')
      try {
        await writeFile(temp, data, { flag: 'wx', mode: 0o600 })
        await rename(temp, file)
        return parsed.data
      } finally {
        await rm(temp, { force: true })
      }
    })
  }

  remove(id: string): Promise<void> {
    const file = this.file(id)
    return serialize(file, () => rm(file, { force: true }))
  }
}
