import { mockAccounts, mockDownloads, mockEntries, mockGames } from '..'
import { applyMockInfo, mockEditions } from '../localInfo'
import artwork from '../artwork.json'

describe('development catalog', () => {
  it('keeps provider coverage and library ownership consistent', () => {
    const accounts = mockAccounts()
    const games = mockGames()
    const entries = mockEntries()
    const key = (provider: string, id: string) => provider + ':' + id
    const providers = new Map(
      accounts.map((account) => [account.provider, account])
    )
    expect(new Set(games.map((game) => key(game.provider, game.id))).size).toBe(
      games.length
    )
    expect(new Set(games.map((game) => game.provider))).toEqual(
      new Set(providers.keys())
    )
    expect(entries).toHaveLength(games.filter((game) => game.owned).length)
    for (const game of games) {
      const account = providers.get(game.provider)
      const entry = entries.find(
        (item) => item.provider === game.provider && item.gameId === game.id
      )
      expect(!!entry).toBe(game.owned)
      if (game.installed) {
        expect(entry?.installed).toBe(true)
        expect(account?.capabilities).toContain('launch')
      }
      if (!game.owned) {
        expect(account?.capabilities).toContain('store')
        expect(game.price?.available).toBe(true)
      }
    }
    expect(providers.get('steam')?.capabilities).toEqual(['library', 'launch'])
    expect(providers.get('local')?.capabilities).toContain('uninstall')
  })

  it('can render every local image without signing in or requesting a URL', () => {
    const games = mockGames()
    expect(games.map((game) => game.id).sort()).toEqual(
      Object.keys(artwork).sort()
    )
    const sources: Record<string, { screens: string[]; awardFiles: string[] }> =
      artwork
    for (const game of games) {
      const assets = sources[game.id]
      expect(assets.screens).toHaveLength(game.gallery.length)
      const awards =
        game.achievements?.recent?.flatMap((item) =>
          item.iconUrl ? [item.iconUrl] : []
        ) ?? []
      expect(awards.length).toBeLessThanOrEqual(assets.awardFiles.length)
      const urls = [
        game.coverUrl,
        game.heroUrl,
        game.capsuleUrl,
        game.logoUrl,
        ...game.gallery.map((item) => item.url),
        ...awards,
        ...(game.dlc?.map((item) => item.coverUrl) ?? [])
      ]
      for (const url of urls) {
        if (url) expect(url).toMatch(/^\.\/demo\/\d+\/[\w-]+\.(?:jpg|png)$/)
      }
    }
    expect(
      mockAccounts().every((account) =>
        account.avatarUrl?.startsWith('data:image/svg+xml,')
      )
    ).toBe(true)
  })

  it('gives every task a valid title and determinate progress', () => {
    const games = mockGames()
    const downloads = mockDownloads()
    expect(new Set(downloads.map((task) => task.id)).size).toBe(
      downloads.length
    )
    downloads.forEach((task, index) => {
      const game = games.find(
        (item) => item.id === task.gameId && item.provider === task.provider
      )
      expect(game?.owned).toBe(true)
      expect(game?.installed).toBe(task.state === 'complete')
      expect(task.bytesTotal).toBe(game?.sizeBytes)
      expect(task.bytesDone).toBeGreaterThanOrEqual(0)
      expect(task.bytesDone).toBeLessThanOrEqual(task.bytesTotal)
      expect(task.speedBps > 0).toBe(task.state === 'downloading')
      expect(task.queuePosition).toBe(index + 1)
    })
    expect(
      Math.floor((100 * downloads[0].bytesDone) / downloads[0].bytesTotal)
    ).toBe(42)
  })

  it('resets nested data on each new preview', () => {
    const game = mockGames()[0]
    game.developers.push('test')
    game.tags.length = 0
    game.gallery.length = 0
    const reset = mockGames()[0]
    expect(reset.developers).not.toContain('test')
    expect(reset.tags.length).toBeGreaterThan(0)
    expect(reset.gallery.length).toBeGreaterThan(0)
  })

  it('keeps local identity, play history and actions when replacing a match', () => {
    const games = mockGames()
    const local = games.find((game) => game.provider === 'local')!
    const other = games.find((game) => !game.owned && game.provider === 'epic')!
    const [replacement] = mockEditions(other)
    const {
      title,
      id,
      provider,
      installed,
      owned,
      sessions,
      playtimeMinutes,
      sizeBytes
    } = local
    const identity = {
      title,
      id,
      provider,
      installed,
      owned,
      sessions,
      playtimeMinutes,
      sizeBytes
    }
    applyMockInfo(local, replacement, true)
    expect(local).toMatchObject(identity)
    expect(local.localInfo).toMatchObject({
      manual: true,
      revision: 2,
      match: replacement.match
    })
    expect(local.description).toBe(other.description)
    expect(local.price).toBeUndefined()
    expect(local.features).not.toContain('Cloud saves')
    applyMockInfo(local, 'ignored')
    expect(local).toMatchObject(identity)
    expect(local.localInfo).toEqual({ status: 'ignored', revision: 3 })
    expect(local.gallery).toHaveLength(0)
    expect(local.coverUrl).toBeUndefined()
    expect(other.coverUrl).toBeTruthy()
  })
})
