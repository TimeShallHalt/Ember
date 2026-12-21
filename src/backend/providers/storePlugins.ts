import { lstatSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { shell } from 'electron'
import { z } from 'zod'
import type { Account, GameDetail } from 'common/types/ember'
import { boundedJson } from './localHttp'
import type { Provider } from './types'

const limit = 2 * 1024 * 1024
const https = z
  .string()
  .max(2048)
  .url()
  .refine((value) => {
    if (!URL.canParse(value)) return false
    const url = new URL(value)
    return url.protocol === 'https:' && !url.username && !url.password
  })
const products = z
  .array(
    z
      .object({
        id: z.string().regex(/^[a-zA-Z0-9_-]{1,80}$/),
        title: z.string().trim().min(1).max(200),
        description: z.string().max(8192).default(''),
        coverUrl: https.optional(),
        heroUrl: https.optional(),
        url: https
      })
      .strict()
  )
  .max(1000)
const manifest = z
  .object({
    version: z.literal(1),
    id: z.string().regex(/^[a-z][a-z0-9-]{0,40}$/),
    name: z.string().trim().min(1).max(60),
    origin: https,
    feed: https.optional(),
    games: products.optional()
  })
  .strict()

function unsupported(): never {
  throw new Error('Unsupported store operation.')
}

/** Community manifests are data only. They cannot import code or access accounts. */
export function createStorePlugin(input: unknown): Provider {
  const config = manifest.parse(input)
  const id = `plugin-${config.id}` as const
  const origin = new URL(config.origin).origin
  const account: Account = {
    provider: id,
    connected: true,
    disconnectable: false,
    capabilities: ['store', 'search']
  }
  const check = (url: string) => {
    if (new URL(url).origin !== origin)
      throw new Error('Unexpected plugin origin.')
  }
  if (config.feed) check(config.feed)
  else if (!config.games) throw new Error('Missing plugin catalog.')
  function catalog(rows: z.infer<typeof products>) {
    const games = new Map<string, { detail: GameDetail; url: string }>()
    for (const { url, ...row } of rows) {
      check(url)
      if (row.coverUrl) check(row.coverUrl)
      if (row.heroUrl) check(row.heroUrl)
      if (games.has(row.id)) throw new Error('Duplicate product.')
      games.set(row.id, {
        url,
        detail: {
          ...row,
          provider: id,
          owned: false,
          installed: false,
          tags: [],
          gallery: [],
          developers: [],
          publishers: [],
          genres: [],
          languages: []
        }
      })
    }
    return games
  }
  let games = catalog(config.games ?? [])
  let pending: Promise<void> | undefined
  async function refresh(feed: string) {
    const response = await fetch(feed, {
      credentials: 'omit',
      redirect: 'error',
      signal: AbortSignal.timeout(10000)
    })
    if (!response.ok) {
      await response.body?.cancel()
      throw new Error('Plugin catalog unavailable.')
    }
    games = catalog(products.parse(await boundedJson(response, limit)))
  }
  const product = (key: string) => {
    const game = games.get(key)
    if (!game) throw new Error('Unknown product.')
    return game
  }
  return {
    id,
    displayName: config.name,
    capabilities: new Set(account.capabilities),
    refreshAccount() {
      return Promise.resolve(account)
    },
    authenticate: unsupported,
    disconnect: unsupported,
    listLibrary() {
      return Promise.resolve([])
    },
    getLibraryEntry() {
      return Promise.resolve(undefined)
    },
    async search(query, _page, signal) {
      signal?.throwIfAborted()
      if (config.feed && (!query || !games.size)) {
        pending ??= refresh(config.feed).finally(() => {
          pending = undefined
        })
        await pending
      }
      signal?.throwIfAborted()
      const term = query.trim().toLowerCase()
      return [...games.values()]
        .map((game) => game.detail)
        .filter((game) => game.title.toLowerCase().includes(term))
    },
    getDetail(key) {
      return Promise.resolve(product(key).detail)
    },
    async buy(key) {
      await shell.openExternal(product(key).url)
    },
    install: unsupported,
    update: unsupported,
    launch: unsupported,
    uninstall: unsupported
  }
}

export function loadStorePlugins(
  root: string,
  register: (provider: Provider) => void
) {
  const folder = join(root, 'store-plugins')
  let files: string[]
  try {
    files = readdirSync(folder)
      .filter((file) => file.endsWith('.json'))
      .sort()
      .slice(0, 32)
  } catch {
    return
  }
  for (const file of files) {
    try {
      const path = join(folder, file)
      const stat = lstatSync(path)
      if (!stat.isFile() || stat.size > limit) continue
      register(createStorePlugin(JSON.parse(readFileSync(path, 'utf8'))))
    } catch {
      console.warn('Skipping invalid or duplicate store plugin:', file)
    }
  }
}
