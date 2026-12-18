import type {
  DownloadState,
  DownloadTask,
  GameSummary,
  LibraryEntry
} from 'common/types/ember'

export const libraryFilters = {
  all: 'All',
  installed: 'Installed',
  'not-installed': 'Not installed',
  favourites: 'Favourites',
  updates: 'Has update'
}
export type Filter = keyof typeof libraryFilters

export const librarySorts = {
  title: 'A–Z',
  recent: 'Recently played',
  added: 'Recently added',
  size: 'Size',
  playtime: 'Playtime',
  provider: 'Provider'
}
export type Sort = keyof typeof librarySorts

export interface Selection {
  filter: Filter
  collection?: string
  provider?: string
  query: string
  sort: Sort
  reverse: boolean
}

const collator = new Intl.Collator(undefined, {
  numeric: true,
  sensitivity: 'base'
})
export function selectGames(
  owned: GameSummary[],
  entry: (game: GameSummary) => LibraryEntry | undefined,
  { filter, collection, provider, query, sort, reverse }: Selection
) {
  const search = query.trim().toLocaleLowerCase()
  const matches = owned.filter((game) => {
    if (provider && game.provider !== provider) return false
    if (collection && !entry(game)?.collections.includes(collection))
      return false
    if (search && !game.title.toLocaleLowerCase().includes(search)) return false
    switch (filter) {
      case 'all':
        return true
      case 'installed':
        return game.installed
      case 'not-installed':
        return !game.installed
      case 'favourites':
        return entry(game)?.favorite
      case 'updates':
        return entry(game)?.updateAvailable
    }
  })
  function metric(game: GameSummary) {
    switch (sort) {
      case 'size':
        return game.installed
          ? (entry(game)?.sizeOnDisk ?? game.sizeBytes ?? 0)
          : 0
      case 'playtime':
        return entry(game)?.playtimeMinutes ?? game.playtimeMinutes ?? 0
      case 'recent':
        return entry(game)?.lastPlayed ?? game.lastPlayed ?? 0
      case 'added':
        return game.addedAt ?? 0
      default:
        return 0
    }
  }
  const direction = reverse ? -1 : 1
  return matches.sort((a, b) => {
    if (sort === 'title') return direction * collator.compare(a.title, b.title)
    const order =
      sort === 'provider'
        ? collator.compare(a.provider, b.provider)
        : metric(b) - metric(a)
    return order * direction || collator.compare(a.title, b.title)
  })
}

const decimal = new Intl.NumberFormat(undefined, { maximumFractionDigits: 1 })
const units = ['B', 'KB', 'MB', 'GB', 'TB', 'PB']
export function bytes(value?: number) {
  if (value === undefined || !Number.isFinite(value) || value < 0) return '—'
  let unit = 0
  while (value >= 1000 && unit < units.length - 1) {
    value /= 1000
    unit++
  }
  return decimal.format(value) + ' ' + units[unit]
}

export function duration(seconds?: number) {
  if (seconds === undefined || seconds < 0 || !Number.isFinite(seconds))
    return '—'
  const hours = Math.floor(seconds / 3600)
  const minutes = Math.floor(seconds / 60) % 60
  const remainder = Math.floor(seconds) % 60
  if (hours) return hours + 'h' + (minutes ? ' ' + minutes + 'm' : '')
  if (minutes) return minutes + 'm' + (remainder ? ' ' + remainder + 's' : '')
  return remainder + 's'
}

export function progress(task: DownloadTask) {
  if (task.state === 'complete') return 100
  return task.bytesTotal > 0
    ? Math.min(
        100,
        Math.max(0, Math.floor((100 * task.bytesDone) / task.bytesTotal))
      )
    : 0
}

export const downloadLabels: Record<DownloadState, string> = {
  queued: 'Queued',
  preparing: 'Preparing',
  downloading: 'Downloading',
  verifying: 'Verifying',
  installing: 'Installing',
  extracting: 'Extracting',
  complete: 'Complete',
  paused: 'Paused',
  error: 'Failed',
  cancelled: 'Cancelled'
}
