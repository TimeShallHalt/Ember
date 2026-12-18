import type {
  GameDetail,
  LocalGameCandidate,
  LocalGameInfo
} from 'common/types/ember'

type Title = Pick<GameDetail, 'id' | 'title' | 'coverUrl'>
const cachedAt = Date.now()

// The preview uses Steam identifiers for its local artwork cache.
export function mockCandidate({
  id,
  title,
  coverUrl
}: Title): LocalGameCandidate {
  return {
    source: 'steam',
    id,
    title,
    coverUrl,
    url: 'https://store.steampowered.com/app/' + id + '/',
    linux: id === '413150' ? true : id === '653530' ? false : undefined
  }
}

type CatalogEntry = { game: GameDetail; match: LocalGameCandidate }

export function mockEditions(game: GameDetail): CatalogEntry[] {
  const match = mockCandidate(game)
  const editions: CatalogEntry[] = [{ game, match }]
  if (game.id === '413150') {
    editions.push({
      game,
      match: {
        ...match,
        source: 'gog',
        id: '1453375253',
        url: 'https://www.gog.com/en/game/stardew_valley'
      }
    })
  }
  return editions
}

export function mockLocalInfo(
  match: LocalGameCandidate,
  revision = 1,
  manual = false
): LocalGameInfo {
  const { id } = match
  return {
    status: 'matched',
    revision,
    updatedAt: revision === 1 ? cachedAt : Date.now(),
    manual,
    match,
    compatibility:
      id === '413150'
        ? { steamDeck: 'verified', steamOs: 'compatible' }
        : id === '653530'
          ? { protonTier: 'gold', protonReports: 53 }
          : {},
    drm:
      match.source === 'gog'
        ? { status: 'drm-free' }
        : id === '2358720'
          ? { status: 'reported', notice: 'Denuvo' }
          : { status: 'unknown' },
    ign:
      id === '413150'
        ? {
            url: 'https://www.ign.com/games/stardew-valley',
            wikidataUrl: 'https://www.wikidata.org/wiki/Q23013817'
          }
        : id === '653530'
          ? {
              url: 'https://www.ign.com/games/the-return-of-the-obra-dinn',
              wikidataUrl: 'https://www.wikidata.org/wiki/Q48987695'
            }
          : undefined
  }
}

/** Change only catalog fields. Never take ownership, launch data or play history
 * from the new match, even if it is also in a connected account. */
export function applyMockInfo(
  game: GameDetail,
  choice: CatalogEntry | 'disabled' | 'ignored',
  manual = false
) {
  const revision = (game.localInfo?.revision ?? 0) + 1
  const next = typeof choice === 'object' ? choice.game : undefined
  game.localInfo =
    typeof choice === 'string'
      ? { status: choice, revision }
      : mockLocalInfo(choice.match, revision, manual)
  game.coverUrl = next?.coverUrl
  game.capsuleUrl = next?.capsuleUrl
  game.heroUrl = next?.heroUrl
  game.logoUrl = next?.title === game.title ? next.logoUrl : undefined
  game.tagline = next?.tagline
  game.tags = next?.tags ?? []
  game.description = next?.description ?? ''
  game.gallery = next?.gallery ?? []
  game.developers = next?.developers ?? []
  game.publishers = next?.publishers ?? []
  game.genres = next?.genres ?? []
  game.languages = next?.languages ?? []
  game.releaseDate = next?.releaseDate
  game.features = next?.features?.filter(
    (feature) => feature !== 'Cloud saves' && feature !== 'Achievements'
  )
  game.requirements = next?.requirements
}
