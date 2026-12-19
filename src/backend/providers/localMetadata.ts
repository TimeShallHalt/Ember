import { createHash } from 'node:crypto'
import type {
  GameDetail,
  GameSummary,
  LibraryEntry,
  LocalGameCandidate,
  LocalGameInfo,
  LocalMatchChoice,
  LocalSource
} from 'common/types/ember'
import { LocalCache, type LocalCacheEntry } from './localCache'
import {
  searchLocalCatalog,
  loadLocalCatalog,
  loadIndexedSteamGame
} from './localCatalog'
import type { LocalIdentity } from './localIdentity'
import { localSearchTitle, matchLocalTitle, sameLocalTitle } from './localMatch'
import { localDrm } from './localDrm'
import { localCompatibility } from './localCompatibility'
import { localIgn } from './localIgn'

const day = 86_400_000
const retryAfter = 15 * 60_000
const unavailable = 'This game is no longer in your local library.'
const offline = 'Local game lookups are turned off or offline.'
type Item = {
  id: string
  query?: string
  hint?: LocalIdentity
  cache?: LocalCacheEntry
  ready: boolean
  revision: number
  writing?: number
  job?: AbortController
  manualJob?: boolean
  search?: AbortController
  offered?: LocalGameCandidate[]
  retryAt?: number
}

// A miss belongs to one query. Keep the original local name out of the cache
// and invalidate a negative result when the index supplies a different ID.
function lookupKey(item: Item) {
  const source = item.hint?.source ?? 'title'
  const value = item.hint?.source === 'index' ? item.hint.appId : item.query
  return createHash('sha256')
    .update(JSON.stringify([source, value]))
    .digest('hex')
}

function compatibleCache(item: Item, stored: LocalCacheEntry) {
  const { status, match, manual, identifiedBy } = stored.info
  if (status === 'ignored' || (manual && match)) return stored
  if (!match) return stored.lookupKey === lookupKey(item) ? stored : undefined
  if (item.hint?.source === 'index') {
    if (match.source !== 'steam' || match.id !== item.hint.appId) return
    // A new index can confirm an existing title match. Keep its age and fields.
    return {
      ...stored,
      info: { ...stored.info, identifiedBy: 'index' as const }
    }
  }
  if (
    item.hint?.source === identifiedBy &&
    item.query &&
    sameLocalTitle(item.query, match.title)
  )
    return stored
  return undefined
}

// A catalog is evidence about one edition. Prefer Steam for its compatibility
// reports, but never guess between two releases sharing the same name.
function automaticMatch(query: string, games: LocalGameCandidate[]) {
  const steam = games.filter(
    (game) => game.source === 'steam' && sameLocalTitle(query, game.title)
  )
  if (steam.length) return matchLocalTitle(query, steam)
  return matchLocalTitle(
    query,
    games.filter((game) => game.source === 'gog')
  )
}

function linkFor(info: LocalGameInfo, link: LocalSource) {
  const game = info.match
  if (!game || !/^[1-9]\d{0,9}$/.test(game.id)) return
  const steam = game.source === 'steam'
  if (link === 'store') {
    if (steam) return 'https://store.steampowered.com/app/' + game.id + '/'
    if (
      game.source === 'gog' &&
      /^https:\/\/www\.gog\.com\/en\/game\/[a-z0-9_-]{1,200}$/i.test(game.url)
    )
      return game.url
  }
  if (!steam) return
  if (link === 'protondb') return 'https://www.protondb.com/app/' + game.id
  const ign = info.ign
  if (
    link === 'wikidata' &&
    ign?.wikidataUrl &&
    /^https:\/\/www\.wikidata\.org\/wiki\/Q[1-9]\d*$/.test(ign.wikidataUrl)
  )
    return ign.wikidataUrl
  if (
    link === 'ign' &&
    ign?.url &&
    /^https:\/\/www\.ign\.com\/games\/[a-z0-9-]+$/.test(ign.url)
  )
    return ign.url
  if (
    link === 'review' &&
    ign?.reviewUrl &&
    /^https:\/\/www\.ign\.com\/articles\/(?:\d{4}\/\d{2}\/\d{2}\/)?[a-z0-9-]+$/.test(
      ign.reviewUrl
    )
  )
    return ign.reviewUrl
  return undefined
}

/** Overlay display fields on local records. This service never writes to a
 * manager, inspects a binary, or turns a catalog match into an entitlement. */
export class LocalMetadata {
  private readonly cache: LocalCache
  private readonly items = new Map<string, Item>()
  private readonly queue = new Set<Item>()
  private active = false
  private closed = false
  private available = false
  private enabled = false
  private serial = 0
  private timer?: NodeJS.Timeout
  private nextRequest = 0

  constructor(
    root: string,
    private readonly changed: () => void
  ) {
    this.cache = new LocalCache(root)
  }

  configure(enabled: boolean, online: boolean) {
    if (
      this.closed ||
      (enabled === this.enabled && this.available === (enabled && online))
    )
      return
    this.enabled = enabled
    this.available = enabled && online
    if (!this.available) {
      clearTimeout(this.timer)
      this.timer = undefined
      this.queue.clear()
    }
    for (const item of this.items.values()) {
      if (!this.available) this.stop(item)
      item.revision = ++this.serial
      this.schedule(item)
    }
    this.changed()
  }

  private stop(item: Item) {
    this.queue.delete(item)
    item.job?.abort()
    item.search?.abort()
    item.job = undefined
    item.manualJob = undefined
    item.writing = undefined
    item.search = undefined
    item.offered = undefined
  }

  close() {
    this.closed = true
    this.available = false
    clearTimeout(this.timer)
    for (const item of this.items.values()) this.stop(item)
    this.items.clear()
  }

  async reconcile(
    games: GameSummary[],
    entries: LibraryEntry[],
    hints: ReadonlyMap<string, LocalIdentity> = new Map()
  ) {
    if (this.closed) return
    const paths = new Map(
      entries
        .filter((e) => e.provider === 'local')
        .map((e) => [e.gameId, e.installPath])
    )
    const current = new Set<string>()
    const added: Item[] = []
    for (const game of games) {
      if (game.provider !== 'local' || !game.owned) continue
      current.add(game.id)
      const folder = paths.get(game.id)
      const hint = hints.get(game.id)
      const query =
        hint?.source === 'discord'
          ? localSearchTitle(hint.title)
          : localSearchTitle(game.title, folder ? folder + '/' : undefined)
      const previous = this.items.get(game.id)
      // An index update must not cancel an explicit selection, or replace
      // a pinned edition or the user's decision to leave this game unmatched.
      if (
        previous &&
        (previous.manualJob || (!previous.job && previous.cache?.info.manual))
      ) {
        previous.query = query
        previous.hint = hint
        if (previous.cache && !previous.cache.info.manual)
          previous.cache = compatibleCache(previous, previous.cache)
        this.schedule(previous)
        continue
      }
      if (
        previous &&
        query === previous.query &&
        previous.hint?.source === hint?.source &&
        (hint?.source !== 'index' ||
          (previous.hint?.source === 'index' &&
            previous.hint.appId === hint.appId))
      ) {
        this.schedule(previous)
        continue
      }
      if (previous) this.stop(previous)
      const item: Item = {
        id: game.id,
        query,
        hint,
        ready: false,
        revision: ++this.serial
      }
      this.items.set(game.id, item)
      added.push(item)
    }
    for (const [id, item] of this.items) {
      if (current.has(id)) continue
      this.stop(item)
      this.items.delete(id)
      void this.cache.remove(id).catch(() => undefined)
    }
    // Limit concurrent reads in a large imported library. No provider network
    // request is awaited while building the first snapshot.
    let offset = 0
    const hydrate = async () => {
      while (offset < added.length && !this.closed) {
        const item = added[offset++]
        const stored = await this.cache.read(item.id).catch(() => undefined)
        if (this.items.get(item.id) !== item || item.ready) continue
        if (stored) item.cache = compatibleCache(item, stored)
        item.ready = true
        item.revision = ++this.serial
        this.schedule(item)
      }
    }
    await Promise.all(
      Array.from({ length: Math.min(12, added.length) }, hydrate)
    )
    if (added.length && !this.closed) this.changed()
  }

  private schedule(item: Item) {
    if (
      !this.available ||
      !item.ready ||
      item.job ||
      item.writing ||
      this.queue.has(item)
    )
      return
    const info = item.cache?.info
    if (
      info?.status === 'ignored' ||
      (!item.query && !item.hint && !info?.match)
    )
      return
    const age = Date.now() - (info?.updatedAt ?? 0)
    const ttl = info?.status === 'error' ? retryAfter : day
    if ((info && age >= 0 && age < ttl) || (item.retryAt ?? 0) > Date.now())
      return
    this.queue.add(item)
    this.pump()
  }

  private pump() {
    if (this.active || this.timer || !this.available || !this.queue.size) return
    const delay = this.nextRequest - Date.now()
    if (delay > 0) {
      this.timer = setTimeout(() => {
        this.timer = undefined
        this.pump()
      }, delay)
      this.timer.unref?.()
      return
    }
    const item = this.queue.values().next().value
    if (!item) return
    this.queue.delete(item)
    this.active = true
    this.nextRequest = Date.now() + 1600
    void this.lookup(item)
      .catch(() => undefined)
      .finally(() => {
        this.active = false
        this.pump()
      })
  }

  private get(id: string) {
    const item = this.items.get(id)
    if (!item || !item.ready) throw new Error(unavailable)
    return item
  }

  async candidates(id: string, query: string) {
    const item = this.get(id)
    if (!this.available) throw new Error(offline)
    const title = typeof query === 'string' && localSearchTitle(query)
    if (!title) throw new Error('Enter a game title without a file path.')
    item.search?.abort()
    const request = new AbortController()
    item.search = request
    item.offered = undefined
    const results = await searchLocalCatalog(title, request.signal)
    request.signal.throwIfAborted()
    item.offered = results.slice(0, 30)
    return item.offered.map((game) => ({ ...game }))
  }

  async choose(id: string, choice: LocalMatchChoice) {
    const item = this.get(id)
    if (choice === 'clear') {
      this.stop(item)
      await this.save(item, {
        info: {
          status: 'ignored',
          updatedAt: Date.now(),
          manual: true,
          revision: ++this.serial
        }
      })
      return
    }
    if (!this.available) throw new Error(offline)
    if (choice === 'retry') {
      if (!item.query && !item.hint && !item.cache?.info.match)
        throw new Error('Choose a catalog match first.')
      return this.lookup(item)
    }
    const chosen = item.offered?.find(
      (game) => game.id === choice?.id && game.source === choice?.source
    )
    if (!chosen)
      throw new Error('Choose a game from the current search results.')
    await this.lookup(item, chosen)
  }

  private async save(item: Item, entry: LocalCacheEntry) {
    item.writing = entry.info.revision
    try {
      const validated = await this.cache.write(item.id, entry)
      if (
        item.writing !== entry.info.revision ||
        this.items.get(item.id) !== item
      )
        return
      item.cache = validated
      item.revision = ++this.serial
      item.retryAt = undefined
      this.changed()
    } finally {
      if (item.writing === entry.info.revision) item.writing = undefined
    }
  }

  private async lookup(item: Item, selected?: LocalGameCandidate) {
    this.queue.delete(item)
    item.job?.abort()
    item.writing = undefined
    const controller = new AbortController()
    const { signal } = controller
    item.job = controller
    const previous = item.cache?.info
    const manual = Boolean(selected || (previous?.manual && previous.match))
    item.manualJob = manual
    item.revision = ++this.serial
    this.changed()
    try {
      // The ID remains authoritative even if the listing's title changed.
      const appId =
        !manual && item.hint?.source === 'index' ? item.hint.appId : undefined
      let candidate = appId ? undefined : (selected ?? previous?.match)
      if (!candidate && !appId && item.query) {
        const games = await searchLocalCatalog(item.query, signal)
        signal.throwIfAborted()
        candidate = automaticMatch(item.query, games)
      }
      const record = candidate
        ? await loadLocalCatalog(candidate, signal)
        : appId
          ? await loadIndexedSteamGame(appId, signal)
          : undefined
      signal.throwIfAborted()
      if (!record) {
        await this.save(item, {
          lookupKey: lookupKey(item),
          info: {
            status: 'unmatched',
            updatedAt: Date.now(),
            revision: ++this.serial
          }
        })
        return
      }
      if (
        record.id !== (candidate?.id ?? appId) ||
        record.source !== (candidate?.source ?? 'steam')
      )
        throw new Error('Store listing changed.')
      const { fields, drmNotice, ...match } = record
      const [compatibility, ign] =
        match.source === 'steam'
          ? await Promise.all([
              localCompatibility(match.id, { signal }).catch(() => undefined),
              localIgn(match.id, signal).catch(() => undefined)
            ])
          : [undefined, undefined]
      signal.throwIfAborted()
      const same =
        previous?.match?.source === match.source &&
        previous.match.id === match.id
      const info: LocalGameInfo = {
        status: 'matched',
        revision: ++this.serial,
        updatedAt: Date.now(),
        manual,
        identifiedBy: manual ? undefined : item.hint?.source,
        match,
        compatibility:
          compatibility && Object.keys(compatibility).length
            ? compatibility
            : same
              ? previous?.compatibility
              : undefined,
        drm: localDrm({ source: match.source, drmNotice }),
        ign: ign ?? (same ? previous?.ign : undefined)
      }
      await this.save(item, { info, fields })
    } catch (error) {
      if (signal.aborted) return
      item.retryAt = Date.now() + retryAfter
      if (!item.cache?.info.match && !selected) {
        await this.save(item, {
          lookupKey: lookupKey(item),
          info: {
            status: 'error',
            updatedAt: Date.now(),
            revision: ++this.serial
          }
        })
      }
      throw error
    } finally {
      if (item.job === controller) {
        item.job = undefined
        item.manualJob = undefined
        item.revision = ++this.serial
        this.changed()
      }
    }
  }

  source(id: string, link: LocalSource): string {
    const data = this.get(id).cache?.info
    const url = data && linkFor(data, link)
    if (!url) throw new Error('Source unavailable.')
    return url
  }

  summary(game: GameSummary): GameSummary {
    if (game.provider !== 'local') return game
    const item = this.items.get(game.id)
    if (!item) return game
    const saved = item.cache?.info
    const fields = item.cache?.fields
    const fallback = !this.enabled
      ? 'disabled'
      : this.available && (!item.ready || item.job || this.queue.has(item))
        ? 'pending'
        : 'unmatched'
    const info: LocalGameInfo = {
      ...saved,
      revision: item.revision,
      status:
        item.job && !saved?.match ? 'pending' : (saved?.status ?? fallback)
    }
    return {
      ...game,
      coverUrl: game.coverUrl || fields?.coverUrl || info.match?.coverUrl,
      capsuleUrl: game.capsuleUrl || fields?.capsuleUrl,
      heroUrl: game.heroUrl || fields?.heroUrl,
      logoUrl: game.logoUrl || fields?.logoUrl,
      tagline: game.tagline || fields?.tagline,
      tags: game.tags.length ? game.tags : (fields?.tags ?? []),
      localInfo: info
    }
  }

  detail(game: GameDetail): GameDetail {
    if (game.provider !== 'local') return game
    const fields = this.items.get(game.id)?.cache?.fields
    return {
      ...game,
      ...this.summary(game),
      description: game.description || fields?.description || '',
      gallery: fields?.gallery?.length ? fields.gallery : game.gallery,
      developers: game.developers.length
        ? game.developers
        : (fields?.developers ?? []),
      publishers: game.publishers.length
        ? game.publishers
        : (fields?.publishers ?? []),
      genres: game.genres.length ? game.genres : (fields?.genres ?? []),
      languages: fields?.languages?.length ? fields.languages : game.languages,
      features:
        fields?.features ?? game.features?.filter((f) => f !== 'Offline play'),
      releaseDate: game.releaseDate || fields?.releaseDate,
      requirements: game.requirements ?? fields?.requirements
    }
  }
}
