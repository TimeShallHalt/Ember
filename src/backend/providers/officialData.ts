import type { ExtraInfo, GameInfo, GOGAchievement } from 'common/types'
import type {
  Achievement,
  GameDetail,
  GameSummary,
  LibraryEntry,
  ReqTier
} from 'common/types/ember'
import { dirname } from 'node:path'
import sanitizeHtml from 'sanitize-html'

export const runners = {
  epic: 'legendary',
  gog: 'gog',
  amazon: 'nile',
  local: 'sideload'
} as const

export type ManagedId = keyof typeof runners
export type StoreId = 'epic' | 'gog'

export function bytes(size?: string | number): number | undefined {
  if (typeof size === 'number')
    return Number.isFinite(size) && size >= 0 ? size : undefined
  const match = size?.trim().match(/^([\d.]+)\s*([kmgt]?)i?b?$/i)
  if (!match || !Number.isFinite(Number(match[1]))) return undefined
  return Math.round(
    Number(match[1]) * 1024 ** ' kmgt'.indexOf(match[2].toLowerCase() || ' ')
  )
}

export function imageUrl(url?: string) {
  if (url?.startsWith('//')) return 'https:' + url
  if (url?.startsWith('https://')) return url
  return undefined
}

export function plainText(value = '') {
  if (!value) return ''
  if (!value.includes('<') && !value.includes('&'))
    return value.replace(/\s+/g, ' ').trim()
  return sanitizeHtml(value, { allowedTags: [], allowedAttributes: {} })
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/\s+/g, ' ')
    .trim()
}

export function libraryGame(
  provider: ManagedId,
  info: GameInfo,
  history?: { totalPlayed: number; lastPlayed: string }
): GameSummary {
  const { overrides, extra } = info
  const landscape = imageUrl(overrides?.art_cover ?? info.art_cover)
  const portrait = imageUrl(overrides?.art_square ?? info.art_square)
  const hero = imageUrl(info.art_background) ?? landscape
  return {
    id: info.app_name,
    provider,
    title: overrides?.title || info.title,
    coverUrl: portrait ?? landscape,
    capsuleUrl: hero,
    heroUrl: hero,
    logoUrl: imageUrl(info.art_logo),
    tagline: plainText(
      extra?.about?.shortDescription ||
        info.description ||
        extra?.about?.description
    ).slice(0, 240),
    tags: extra?.genres ?? [],
    owned: true,
    installed: info.is_installed,
    sizeBytes: bytes(info.install.install_size),
    playtimeMinutes: history?.totalPlayed,
    lastPlayed: history?.lastPlayed
      ? Date.parse(history.lastPlayed) || undefined
      : undefined
  }
}

export function libraryEntry(
  game: GameSummary,
  info: GameInfo,
  updateAvailable: boolean
): LibraryEntry {
  const { install } = info
  return {
    gameId: game.id,
    provider: game.provider,
    installed: game.installed,
    installPath:
      install.install_path ??
      (game.provider === 'local' && install.executable
        ? dirname(install.executable)
        : undefined),
    sizeOnDisk: game.sizeBytes,
    playtimeMinutes: game.playtimeMinutes ?? 0,
    lastPlayed: game.lastPlayed,
    favorite: false,
    collections: [],
    updateAvailable
  }
}

export function libraryDetail(
  summary: GameSummary,
  info: GameInfo,
  extra: ExtraInfo | undefined,
  achievements: GOGAchievement[],
  dlc?: GameSummary[]
): GameDetail {
  const genres = extra?.genres ?? summary.tags
  const specs: ReqTier[] = []
  for (const tier of ['minimum', 'recommended'] as const) {
    const entries = (extra?.reqs ?? []).filter((item) => item[tier])
    if (entries.length) {
      specs.push({
        tier,
        specs: Object.fromEntries(
          entries.map((item) => [item.title, plainText(item[tier])])
        )
      })
    }
  }
  const recent = achievements
    .map<Achievement>((a) => ({
      id: a.achievement_id,
      name: a.name,
      description: a.description,
      unlocked: Boolean(a.date_unlocked),
      iconUrl: imageUrl(
        a.date_unlocked ? a.image_url_unlocked : a.image_url_locked
      ),
      unlockedAt: a.date_unlocked ? Date.parse(a.date_unlocked) : undefined
    }))
    .sort((a, b) => (b.unlockedAt ?? 0) - (a.unlockedAt ?? 0))
  const languages = info.install.language ? [info.install.language] : []
  return {
    ...summary,
    description: plainText(
      extra?.about?.description ||
        info.extra?.about?.description ||
        info.description ||
        summary.tagline
    ),
    gallery: summary.capsuleUrl
      ? [{ url: summary.capsuleUrl, kind: 'image' }]
      : [],
    developers: info.developer ? [info.developer] : [],
    publishers: [],
    features: [
      ...(info.cloud_save_enabled ? ['Cloud saves'] : []),
      ...(summary.provider !== 'local' && info.canRunOffline
        ? ['Offline play']
        : [])
    ],
    genres,
    languages,
    releaseDate: extra?.releaseDate ?? info.extra?.releaseDate,
    requirements: specs.length
      ? process.platform === 'linux' && info.is_linux_native
        ? { linux: specs }
        : { windows: specs }
      : undefined,
    dlc,
    achievements: recent.length
      ? {
          total: recent.length,
          earned: recent.filter((a) => a.unlocked).length,
          recent
        }
      : undefined
  }
}
