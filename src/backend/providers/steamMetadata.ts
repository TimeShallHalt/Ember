import { setTimeout as delay } from 'node:timers/promises'
import { z } from 'zod'
import type { GameDetail, GameSummary, ReqTier } from 'common/types/ember'
import { isAppId } from './steamLibrary'
import { readData, saveData } from './steamStorage'

const named = z.array(z.object({ description: z.string() })).default([])
const specs = z
  .object({
    minimum: z.string().optional(),
    recommended: z.string().optional()
  })
  .optional()
  .catch(undefined)
const metadata = z.object({
  steam_appid: z.number(),
  name: z.string(),
  short_description: z.string().default(''),
  developers: z.array(z.string()).default([]),
  publishers: z.array(z.string()).default([]),
  release_date: z.object({ date: z.string() }).optional(),
  genres: named,
  categories: named,
  pc_requirements: specs,
  linux_requirements: specs,
  supported_languages: z.string().default(''),
  screenshots: z.array(z.object({ path_full: z.string() })).default([])
})
type Metadata = z.infer<typeof metadata>

function plainText(html: string): string {
  return html
    .replace(/<[^>]*>/g, '')
    .replace(/&quot;/g, '"')
    .replace(/&#(?:039|39);/g, "'")
    .replace(/&nbsp;/g, ' ')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&')
    .trim()
}

function requirements(data: z.infer<typeof specs>) {
  const tiers: ReqTier[] = []
  for (const tier of ['minimum', 'recommended'] as const) {
    const html = data?.[tier]
    if (!html) continue
    const rows: [string, string][] = []
    for (const item of html.split(/<br\s*\/?>|<\/li>/i)) {
      const text = plainText(item)
      const split = text.indexOf(':')
      if (split > 0 && split < text.length - 1) {
        rows.push([
          text.slice(0, split).replace(/ \*$/, ''),
          text.slice(split + 1).trim()
        ])
      }
    }
    if (rows.length) tiers.push({ tier, specs: Object.fromEntries(rows) })
  }
  return tiers.length ? tiers : undefined
}

function detail(game: GameSummary, data?: Metadata): GameDetail {
  const genres = data?.genres.map((item) => item.description) ?? []
  return {
    ...game,
    title: data?.name || game.title,
    description: plainText(data?.short_description || ''),
    gallery: (data?.screenshots || [])
      .filter(({ path_full }) =>
        /^https:\/\/(?:[a-z0-9-]+\.)+steamstatic\.com\//i.test(path_full)
      )
      .map(({ path_full }) => ({ url: path_full, kind: 'image' })),
    developers: data?.developers || [],
    publishers: data?.publishers || [],
    releaseDate: data?.release_date?.date,
    genres,
    tags: genres,
    features: data?.categories.map((item) => item.description),
    languages: plainText((data?.supported_languages || '').split(/<br/i)[0])
      .replace(/\*/g, '')
      .split(',')
      .map((lang) => lang.trim())
      .filter(Boolean),
    requirements: {
      windows: requirements(data?.pc_requirements),
      linux: requirements(data?.linux_requirements)
    }
  }
}

const cachedMetadata = z.object({
  fetchedAt: z.number(),
  data: metadata.nullable()
})
const ttl = 24 * 60 * 60 * 1000
const pending = new Map<string, Promise<Metadata | undefined>>()
let nextRequest = 0
let backoffUntil = 0

async function request(id: string): Promise<Metadata | undefined> {
  const name = 'detail-' + id + '.json'
  const cached = cachedMetadata.safeParse(await readData(name))
  const record = cached.success ? cached.data : undefined
  const stale =
    record?.data?.steam_appid === Number(id) ? record.data : undefined
  const now = Date.now()
  if (record && now >= record.fetchedAt && now < record.fetchedAt + ttl)
    return stale
  if (now < backoffUntil || nextRequest > now + 5000) return stale
  // Per-process reservation, including hover prefetches. Never queue a whole library.
  const slot = Math.max(now, nextRequest)
  nextRequest = slot + 1600
  if (slot > now) await delay(slot - now)
  if (Date.now() < backoffUntil) return stale

  try {
    const response = await fetch(
      'https://store.steampowered.com/api/appdetails?appids=' + id,
      {
        redirect: 'error',
        signal: AbortSignal.timeout(7000)
      }
    )
    if (response.status === 429) {
      backoffUntil = Date.now() + 60000
      return stale
    }
    if (!response.ok) return stale
    const result = z
      .record(z.object({ success: z.boolean(), data: z.unknown() }))
      .parse(await response.json())[id]
    const data = result.success ? metadata.parse(result.data) : null
    if (data && data.steam_appid !== Number(id)) return stale
    await saveData(name, { fetchedAt: Date.now(), data }).catch(() => undefined)
    return data || undefined
  } catch {
    return stale
  }
}

export async function steamDetail(game: GameSummary): Promise<GameDetail> {
  if (!isAppId(game.id)) throw new Error('Invalid Steam game ID.')
  let result = pending.get(game.id)
  if (!result) {
    result = request(game.id).finally(() => pending.delete(game.id))
    pending.set(game.id, result)
  }
  return detail(game, await result)
}
