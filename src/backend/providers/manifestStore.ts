import { randomUUID } from 'node:crypto'
import { mkdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { app } from 'electron'
import { z } from 'zod'
import { getSteamLibraryFolders, isAppId } from './steamLibrary'

export interface ManifestSearchHit {
  id: string
  name: string
  image?: string
}

export interface ManifestFile {
  appId: string
  branch: string
  gameName: string
  gameImage?: string
  lua: string
}

export interface ManifestRecord {
  id: string
  title: string
  branch: string
  provisionedAt: number
}

const origin = 'https://steamtools.games'
const userAgent =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'
const limits = { json: 64 * 1024, lua: 64 * 1024, text: 256 * 1024 }
const requestTimeout = () => AbortSignal.timeout(7000)

const searchItem = z.object({
  id: z.union([z.string(), z.number().int().positive()]).transform(String),
  name: z.string().trim().min(1).max(250),
  image: z.string().max(1500).optional().catch(undefined)
})
const searchResponse = z.object({
  code: z.literal(0),
  data: z.object({ results: z.array(z.unknown()).default([]) })
})

const generateResponse = z.object({
  code: z.literal(0),
  data: z.object({
    appId: z.union([z.string(), z.number().int().positive()]).transform(String),
    branch: z.string().trim().min(1).max(80).optional().catch(undefined),
    branches: z.array(z.string()).default([]).catch([]),
    gameName: z.string().trim().min(1).max(250),
    gameImage: z.string().max(1500).optional().catch(undefined)
  })
})

const recordSchema = z.object({
  id: z.string().refine(isAppId),
  title: z.string().trim().min(1).max(250),
  branch: z.string().trim().min(1).max(80),
  provisionedAt: z.number().nonnegative()
})

// Tool 1.8+ reads config/stplug-in/<appid>.lua under the Steam root. Accept only
// the two declarations such files contain so a compromised server cannot ship
// arbitrary Lua into a user's SteamTools install.
const luaLine =
  /^(?:addappid\(\d{1,10}(?:,0,"[A-Fa-f0-9]{64}")?\)|setManifestid\(\d{1,10},"\d{1,20}"(?:,\d{1,4})?\))$/
const luaMaxLines = 4096

export const manifestLua = z
  .string()
  .min(1)
  .max(limits.lua)
  .refine((text) => {
    const lines = text.split(/\r?\n/).map((line) => line.trim())
    if (lines.length > luaMaxLines) return false
    const declarations = lines.filter((line) => line.length > 0)
    return (
      declarations.length > 0 &&
      declarations.every((line) => luaLine.test(line))
    )
  }, 'The manifest file has an unsupported format.')

const backoff = new Map<string, number>()
const gates = new Map<string, number>()
const gateDelay = {
  '/api/generate': 1500,
  '/api/files/': 300,
  '/api/search': 300
}

function parseRetryAfter(raw: string | null): number {
  if (!raw) return 0
  const seconds = Number(raw)
  if (Number.isFinite(seconds) && seconds >= 0) return seconds * 1000
  const at = Date.parse(raw)
  return Number.isFinite(at) ? Math.max(0, at - Date.now()) : 0
}

async function publicRequest(
  path: string,
  init: { method?: 'GET' | 'POST'; body?: string; signal?: AbortSignal },
  maxBytes: number
): Promise<string> {
  const url = new URL(path, origin)
  if (url.origin !== origin) throw new Error('Unexpected manifest service.')
  const key = [...gates.keys()].find((prefix) =>
    url.pathname.startsWith(prefix)
  )
  if (key) {
    const wait = (gates.get(key) ?? 0) - Date.now()
    if (wait > 0) await delay(wait, undefined, { signal: init.signal })
    gates.set(key, Date.now() + gateDelay[key as keyof typeof gateDelay])
  }
  const blocked = (backoff.get(origin) ?? 0) - Date.now()
  if (blocked > 0)
    throw new Error(
      'The manifest service is rate limiting requests. Try again in a few seconds.'
    )
  init.signal?.throwIfAborted()
  const signal = init.signal
    ? AbortSignal.any([init.signal, requestTimeout()])
    : requestTimeout()
  const response = await fetch(url, {
    method: init.method ?? 'GET',
    body: init.body,
    headers: {
      accept: 'application/json, text/plain, */*',
      'user-agent': userAgent,
      ...(init.body ? { 'content-type': 'application/json' } : {})
    },
    credentials: 'omit',
    redirect: 'error',
    signal
  })
  if (response.status === 429) {
    const seconds = parseRetryAfter(response.headers.get('retry-after'))
    const wait = Math.min(Math.max(seconds, 1500), 5000)
    backoff.set(origin, Date.now() + wait)
    await response.body?.cancel().catch(() => undefined)
    throw new Error(
      'The manifest service is rate limiting requests. Try again in a few seconds.'
    )
  }
  const reader = response.body?.getReader()
  if (!reader)
    throw new Error('The manifest service returned an empty response.')
  const chunks: Uint8Array[] = []
  let size = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    size += value.byteLength
    if (size > maxBytes) {
      await reader.cancel()
      throw new Error('The manifest service response was too large.')
    }
    chunks.push(value)
  }
  const text = Buffer.concat(chunks).toString('utf8')
  if (!response.ok) {
    let message: unknown
    try {
      message = (JSON.parse(text) as { message?: unknown }).message
    } catch {
      // Non-JSON upstream errors keep their status code only.
    }
    if (response.status === 404 && typeof message === 'string')
      throw new Error(message)
    throw new Error(
      response.status === 429
        ? 'The manifest service is rate limiting requests. Try again in a few seconds.'
        : 'The manifest service is unavailable right now. Try again.'
    )
  }
  return text
}

async function requestJson(
  path: string,
  init: { method?: 'GET' | 'POST'; body?: string; signal?: AbortSignal } = {}
): Promise<unknown> {
  const text = await publicRequest(path, init, limits.json)
  try {
    return JSON.parse(text) as unknown
  } catch {
    throw new Error('The manifest service returned invalid data.')
  }
}

export async function searchManifests(
  query: string,
  signal?: AbortSignal
): Promise<ManifestSearchHit[]> {
  const term = query.trim().slice(0, 200)
  if (!term) return []
  const body = await requestJson(
    '/api/search?query=' + encodeURIComponent(term),
    {
      signal
    }
  )
  const parsed = searchResponse.safeParse(body)
  if (!parsed.success)
    throw new Error('The manifest service returned invalid data.')
  const hits = new Map<string, ManifestSearchHit>()
  for (const raw of parsed.data.data.results) {
    const item = searchItem.safeParse(raw)
    if (!item.success || !isAppId(item.data.id)) continue
    const image = imageUrl(item.data.image)
    if (!hits.has(item.data.id))
      hits.set(item.data.id, { id: item.data.id, name: item.data.name, image })
  }
  return [...hits.values()]
}

export function imageUrl(raw: string | undefined): string | undefined {
  if (!raw || raw.length > 1500 || !URL.canParse(raw)) return
  const url = new URL(raw)
  if (
    url.protocol !== 'https:' ||
    !/(?:^|\.)steamstatic\.com$/i.test(url.hostname) ||
    !/\.(?:jpe?g|webp|png)$/i.test(url.pathname)
  )
    return
  return url.href
}

/** Resolve the manifest bundle for one app. The Lua file carries the depot keys. */
export async function generateManifest(
  appId: string,
  signal?: AbortSignal
): Promise<ManifestFile> {
  if (!isAppId(appId)) throw new Error('Invalid Steam App ID.')
  const generated = generateResponse.safeParse(
    await requestJson('/api/generate', {
      method: 'POST',
      body: JSON.stringify({ appId }),
      signal
    })
  )
  if (!generated.success)
    throw new Error('The manifest service returned invalid data.')
  const data = generated.data.data
  if (data.appId !== appId)
    throw new Error('The manifest service returned a different app.')
  const lua = manifestLua.parse(
    await publicRequest('/api/files/' + appId + '/lua', { signal }, limits.lua)
  )
  if (!new RegExp('addappid\\(' + appId + '(?:,|[,)])').test(lua))
    throw new Error('The manifest file does not cover this app.')
  const branch =
    data.branch && data.branches.includes(data.branch)
      ? data.branch
      : (data.branches[0] ?? data.branch ?? 'public')
  return {
    appId,
    branch,
    gameName: data.gameName,
    gameImage: imageUrl(data.gameImage),
    lua
  }
}

function storageFile() {
  return join(
    app.getPath('userData'),
    'providers',
    'manifests',
    'provisioned.json'
  )
}

async function writeAtomic(path: string, data: string) {
  await mkdir(dirname(path), { recursive: true })
  const temp = path + '.' + randomUUID() + '.tmp'
  try {
    await writeFile(temp, data, { flag: 'wx' })
    await rename(temp, path)
  } finally {
    await rm(temp, { force: true })
  }
}

const storageSchema = z.object({
  games: z.record(z.string(), z.unknown()).default({})
})

export async function readProvisioned(): Promise<Map<string, ManifestRecord>> {
  const games = new Map<string, ManifestRecord>()
  try {
    const parsed = storageSchema.safeParse(
      JSON.parse(await readFile(storageFile(), 'utf8')) as unknown
    )
    if (!parsed.success) return games
    for (const [id, raw] of Object.entries(parsed.data.games)) {
      const record = recordSchema.safeParse(raw)
      if (record.success && record.data.id === id && isAppId(id))
        games.set(id, record.data)
    }
  } catch {
    // Missing or unreadable storage is treated as an empty provisioned list.
  }
  return games
}

let mutations = Promise.resolve()
export function saveProvisioned(record: ManifestRecord): Promise<void> {
  const run = mutations.then(async () => {
    const games = await readProvisioned()
    games.set(record.id, record)
    const serialized = Object.fromEntries([...games.entries()])
    await writeAtomic(
      storageFile(),
      JSON.stringify({ version: 1, games: serialized })
    )
  })
  mutations = run.catch(() => undefined)
  return run
}

/** Locate the Steam installation root (not a secondary library folder). */
export async function findSteamRoot(): Promise<string> {
  const folders = await getSteamLibraryFolders()
  for (const folder of folders) {
    try {
      if ((await stat(join(folder, 'config'))).isDirectory()) return folder
    } catch {
      // Libraries on external drives have no Steam config directory.
    }
  }
  throw new Error(
    'Start Steam once so Ember can locate its config folder, then try again.'
  )
}

/** Directory SteamTools reads Lua unlock files from. */
export async function steamPluginDir(root?: string): Promise<string> {
  return join(root ?? (await findSteamRoot()), 'config', 'stplug-in')
}

export async function writeLuaPlugin(
  appId: string,
  lua: string
): Promise<string> {
  if (!isAppId(appId)) throw new Error('Invalid Steam App ID.')
  const checked = manifestLua.parse(lua)
  const dir = await steamPluginDir()
  const path = join(dir, appId + '.lua')
  await mkdir(dir, { recursive: true })
  await writeAtomic(path, checked + (checked.endsWith('\n') ? '' : '\n'))
  return path
}

/** Fetch, validate and deploy one app's manifest file. */
export async function provisionManifest(
  appId: string,
  signal?: AbortSignal
): Promise<ManifestRecord & { luaPath: string }> {
  const file = await generateManifest(appId, signal)
  const luaPath = await writeLuaPlugin(appId, file.lua)
  const record: ManifestRecord = {
    id: appId,
    title: file.gameName,
    branch: file.branch,
    provisionedAt: Date.now()
  }
  await saveProvisioned(record)
  return { ...record, luaPath }
}
