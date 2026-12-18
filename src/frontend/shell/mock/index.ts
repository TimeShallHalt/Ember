import type {
  Account,
  Capability,
  DownloadTask,
  GameDetail,
  LibraryEntry,
  PriceInfo,
  ProviderId,
  ReqTier
} from 'common/types/ember'
import { catalog, type Title } from './catalog'
import { avatarUrl } from './avatars'
import { mockCandidate, mockLocalInfo } from './localInfo'
import details from './details.json'

// Keep timestamps identical across reads and return fresh objects on every call.
const now = Date.now()
const hour = 3_600_000
const day = 24 * hour
const gibibytes = (size: number) => Math.round(size * 1024 ** 3)

export function mockAccounts(): Account[] {
  const managesGames: Capability[] = [
    'library',
    'install',
    'launch',
    'update',
    'uninstall'
  ]
  const storefront: Capability[] = [
    ...managesGames,
    'store',
    'search',
    'cloud-saves',
    'achievements'
  ]
  const account = (
    provider: ProviderId,
    providerName: string,
    displayName: string,
    capabilities: Capability[],
    minutes: number
  ): Account => ({
    provider,
    providerName,
    displayName,
    avatarUrl: avatarUrl(provider),
    connected: true,
    capabilities: [...capabilities],
    lastSync: now - minutes * 60_000
  })
  return [
    account('epic', 'Epic Games', 'nova.arc', storefront, 3),
    account('gog', 'GOG', 'Nova', storefront, 12),
    account('steam', 'Steam', 'Nova', ['library', 'launch'], 8),
    account('amazon', 'Amazon Games', 'Nova', managesGames, 9),
    account('itchio', 'itch.io', 'novaarc', ['library'], 26),
    account('humble', 'Humble Bundle', 'Nova', ['library'], 42),
    account(
      'local',
      'Local',
      'This device',
      ['library', 'launch', 'uninstall'],
      1
    )
  ]
}

function usd(priceCents: number, discount?: number): PriceInfo {
  const finalCents = Math.floor((priceCents * (100 - (discount ?? 0))) / 100)
  return {
    currency: 'USD',
    available: true,
    finalCents,
    ...(discount && { originalCents: priceCents, discountPercent: discount })
  }
}

function addOns(id: Title['id'], provider: ProviderId): GameDetail['dlc'] {
  const addon =
    id === '1145350'
      ? {
          id: '2950840',
          title: 'Hades II Original Soundtrack',
          price: usd(1299)
        }
      : id === '1091500'
        ? { id: '2138330', title: 'Phantom Liberty', price: usd(2999) }
        : undefined
  if (!addon) return []
  const capsuleUrl = './demo/' + id + '/extra.jpg'
  return [
    {
      ...addon,
      provider,
      owned: false,
      installed: false,
      tags: ['DLC'],
      coverUrl: capsuleUrl,
      capsuleUrl
    }
  ]
}

// Exercise the three tier and dual-platform selectors in the featured game.
function requirements(): GameDetail['requirements'] {
  const tiers = (os: string): ReqTier[] => [
    {
      tier: 'minimum',
      specs: {
        OS: os,
        Processor: 'Dual core 2.4 GHz',
        Memory: '8 GB',
        Graphics: 'GeForce GTX 950',
        Storage: '11 GB'
      }
    },
    {
      tier: 'recommended',
      specs: {
        OS: os,
        Processor: 'Quad core 2.4 GHz',
        Memory: '16 GB',
        Graphics: 'GeForce RTX 2060',
        Storage: '11 GB'
      }
    },
    {
      tier: 'high',
      specs: {
        OS: os,
        Processor: 'Six cores 3.0 GHz',
        Memory: '16 GB',
        Graphics: 'GeForce RTX 3060',
        Storage: '11 GB SSD'
      }
    }
  ]
  return {
    windows: tiers('Windows 10 or later, 64-bit'),
    linux: tiers('Linux x86_64 with Proton')
  }
}

function progress(game: Title) {
  const installed = !!game.played
  return {
    owned: installed || !!game.owned,
    installed,
    lastPlayed: game.played ? now - game.played.hoursAgo * hour : undefined,
    playtimeMinutes: game.played?.minutes ?? 0
  }
}

export function mockGames(): GameDetail[] {
  const accounts = mockAccounts()
  return catalog.map((game, index) => {
    const { id, provider, title, genres, tagline, featured, trending } = game
    const {
      releaseDate,
      developers,
      publishers,
      languages,
      awards,
      awardTotal,
      shots
    } = details[id]
    const { owned, installed, playtimeMinutes, lastPlayed } = progress(game)
    const capabilities = accounts.find(
      (a) => a.provider === provider
    )?.capabilities
    const path = './demo/' + id + '/'
    const addedAt = owned ? now - (30 + index * 4) * day : undefined
    const earned = installed
      ? Math.min(awardTotal, Math.ceil(playtimeMinutes / 98))
      : 0
    const score = 96 - (index % 8)
    const coverUrl = path + 'cover.jpg'
    return {
      id,
      provider,
      title,
      ...(provider === 'local' && {
        localInfo: mockLocalInfo(mockCandidate({ id, title, coverUrl }))
      }),
      featured,
      trending,
      tagline,
      owned,
      installed,
      addedAt,
      playtimeMinutes,
      lastPlayed,
      tags: [...genres],
      genres: [...genres],
      description: game.overview ?? tagline,
      developers: [...developers],
      publishers: [...publishers],
      languages: [...languages],
      releaseDate,
      sizeBytes: gibibytes(game.sizeGB),
      price:
        game.priceCents === undefined
          ? undefined
          : usd(game.priceCents, game.discount),
      coverUrl,
      heroUrl: path + 'hero.jpg',
      logoUrl: game.textTitle ? undefined : path + 'logo.png',
      capsuleUrl: path + 'capsule.jpg',
      gallery: Array.from({ length: shots }, (_, i) => ({
        kind: 'image',
        url: path + (i + 1) + '.jpg'
      })),
      features: [
        'Single-player',
        'Controller support',
        ...(capabilities?.includes('cloud-saves') ? ['Cloud saves'] : []),
        ...(capabilities?.includes('achievements') ? ['Achievements'] : [])
      ],
      requirements: id === '1145350' ? requirements() : undefined,
      dlc: addOns(id, provider),
      achievements: capabilities?.includes('achievements')
        ? {
            total: awardTotal,
            earned,
            recent: awards.map((name, i) => {
              const unlocked = i < Math.min(earned, 3)
              return {
                id: id + '-' + i,
                name: name.trim(),
                unlocked,
                unlockedAt:
                  unlocked && lastPlayed ? lastPlayed - i * day : undefined,
                iconUrl: featured
                  ? path + 'award-' + (i + 1) + '.jpg'
                  : undefined
              }
            })
          }
        : undefined,
      reviewSummary: capabilities?.includes('store')
        ? {
            score,
            count: 117440 + index * 3899,
            label: score >= 95 ? 'Overwhelmingly positive' : 'Very positive'
          }
        : undefined,
      sessions: lastPlayed
        ? [42, 68, 27, 55].map((durationMinutes, i) => ({
            date: lastPlayed - i * day,
            durationMinutes
          }))
        : [],
      events:
        installed && addedAt ? [{ date: addedAt, label: 'Installed' }] : []
    }
  })
}

export function mockEntries(): LibraryEntry[] {
  return catalog.flatMap((game) => {
    const { owned, installed, playtimeMinutes, lastPlayed } = progress(game)
    if (!owned) return []
    return [
      {
        gameId: game.id,
        provider: game.provider,
        installed,
        playtimeMinutes,
        lastPlayed,
        sizeOnDisk: installed ? gibibytes(game.sizeGB) : undefined,
        installPath: installed
          ? '~/Games/' + game.title.replace(/:/g, '')
          : undefined,
        favorite: !!game.favorite,
        collections: game.collection ? [game.collection] : [],
        updateAvailable: !!game.update
      }
    ]
  })
}

export function mockDownloads(): DownloadTask[] {
  const queue: [Title['id'], DownloadTask['state'], number][] = [
    ['2215430', 'downloading', 42],
    ['1145360', 'queued', 0],
    ['1086940', 'paused', 68],
    ['203160', 'error', 12],
    ['1030300', 'complete', 100]
  ]
  return queue.map(([gameId, state, percent], index) => {
    const game = catalog.find((g) => g.id === gameId)
    if (!game) throw new Error('Unknown demo game ' + gameId)
    const bytesTotal = gibibytes(game.sizeGB)
    const bytesDone = Math.ceil((bytesTotal * percent) / 100)
    const speedBps = state === 'downloading' ? 26 * 1024 ** 2 : 0
    const error =
      state === 'error'
        ? 'Install failed. Check your connection and try again.'
        : undefined
    return {
      id: 'demo-' + gameId,
      gameId,
      provider: game.provider,
      state,
      bytesDone,
      bytesTotal,
      speedBps,
      queuePosition: index + 1,
      startedAt: percent
        ? now - Math.round(bytesDone / (26 * 1024 ** 2)) * 1000
        : undefined,
      diskFreeBytes: gibibytes(384.8),
      etaSeconds: speedBps
        ? Math.ceil((bytesTotal - bytesDone) / speedBps)
        : undefined,
      error,
      log: [
        'Queued ' + game.title,
        ...(percent
          ? [
              'Checked disk space',
              'Prepared destination folder',
              'Download started'
            ]
          : []),
        ...(state === 'complete'
          ? ['Files verified', 'Installation complete']
          : []),
        ...(state === 'paused' ? ['Paused by user'] : []),
        ...(error ? [error] : [])
      ]
    }
  })
}
