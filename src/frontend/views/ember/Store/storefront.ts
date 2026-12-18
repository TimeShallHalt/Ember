import type {
  Account,
  GameSummary,
  LibraryEntry,
  ProviderId
} from 'common/types/ember'
import { gameKey } from 'frontend/shell/useEmber'

export function storeSections(
  accounts: Account[],
  allGames: GameSummary[],
  entries: LibraryEntry[],
  provider?: ProviderId
) {
  const connected = accounts.filter(
    (account) =>
      account.connected && (!provider || account.provider === provider)
  )
  const visible = new Set(connected.map((account) => account.provider))
  const games = allGames.filter((game) => visible.has(game.provider))
  const library = new Map(
    entries.map((entry) => [
      gameKey({ provider: entry.provider, id: entry.gameId }),
      entry
    ])
  )
  const lastPlayed = (game: GameSummary) =>
    Math.max(library.get(gameKey(game))?.lastPlayed ?? 0, game.lastPlayed ?? 0)
  const history = games
    .filter(
      (game) =>
        (game.owned || game.installed) &&
        (lastPlayed(game) || game.playtimeMinutes)
    )
    .sort((a, b) => lastPlayed(b) - lastPlayed(a))
    .slice(0, 10)
  const deals = games
    .filter(
      (game) =>
        !game.owned &&
        game.price?.available &&
        ((game.price.discountPercent ?? 0) > 0 ||
          (game.price.originalCents ?? 0) > game.price.finalCents)
    )
    .slice(0, 20)
  const trending = games.filter((game) => game.trending).slice(0, 20)
  const featured = games.filter((game) => game.featured)
  const updates = games
    .filter(
      (game) => game.installed && library.get(gameKey(game))?.updateAvailable
    )
    .slice(0, 20)
  const owned = new Map<ProviderId, number>()
  for (const game of games) {
    if (game.owned)
      owned.set(game.provider, (owned.get(game.provider) ?? 0) + 1)
  }
  const withArt = games.filter((game) => game.heroUrl || game.capsuleUrl)
  const slides = (
    featured.length ? featured : withArt.length ? withArt : games
  ).slice(0, 5)
  return { connected, games, owned, slides, history, deals, trending, updates }
}

export function dateLabel(value: string | number, includeTime = false) {
  const date = new Date(value)
  if (!Number.isFinite(date.getTime()))
    return typeof value === 'string' ? value : 'Unknown'
  return date.toLocaleString(undefined, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    ...(includeTime && { hour: 'numeric', minute: '2-digit' }),
    ...(typeof value === 'string' &&
      /^\d{4}-\d\d-\d\d$/.test(value) && { timeZone: 'UTC' })
  })
}

export function durationLabel(minutes: number) {
  const whole = Math.max(0, Math.round(minutes))
  const hours = Math.floor(whole / 60)
  const rest = whole % 60
  if (!hours) return rest + 'm'
  return hours.toLocaleString() + 'h' + (rest ? ' ' + rest + 'm' : '')
}

export function sizeLabel(bytes: number) {
  const units = ['B', 'KB', 'MB', 'GB', 'TB']
  const unit = Math.max(
    0,
    Math.min(units.length - 1, Math.floor(Math.log(bytes) / Math.log(1024)))
  )
  return (
    (bytes / 1024 ** unit).toLocaleString(undefined, {
      maximumFractionDigits: 1
    }) +
    ' ' +
    units[unit]
  )
}
