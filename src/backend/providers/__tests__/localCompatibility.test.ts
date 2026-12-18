import { localCompatibility } from '../localCompatibility'

const steam =
  'https://store.steampowered.com/saleaction/ajaxgetdeckappcompatibilityreport?nAppID=620'
const proton = 'https://www.protondb.com/api/v1/reports/summaries/620.json'
const valveReport = (deck: number, os: number, appid = 620) =>
  Response.json({
    success: 1,
    results: {
      appid,
      resolved_category: deck,
      steamos_resolved_category: os,
      machine_resolved_category: 3
    }
  })

const mockNetwork = () =>
  jest
    .spyOn(global, 'fetch')
    .mockRejectedValue(new Error('Unexpected network request'))

afterEach(() => jest.restoreAllMocks())

it('sends only the matched Steam ID to both sources and coalesces lookups', async () => {
  const fetch = mockNetwork()
    .mockResolvedValueOnce(valveReport(3, 2))
    .mockResolvedValueOnce(
      Response.json({
        tier: 'gold',
        total: 121,
        bestReportedTier: 'platinum',
        trendingTier: 'silver'
      })
    )
  const [a, b] = await Promise.all([
    localCompatibility('620'),
    localCompatibility('620')
  ])
  expect(a).toStrictEqual({
    steamDeck: 'verified',
    steamOs: 'compatible',
    protonTier: 'gold',
    protonReports: 121
  })
  expect(a).toEqual(b)
  expect(fetch.mock.calls.map(([url]) => url)).toEqual([steam, proton])
  for (const [, options] of fetch.mock.calls) {
    expect(options).toMatchObject({ credentials: 'omit', redirect: 'error' })
    expect(options?.signal).toBeInstanceOf(AbortSignal)
    expect(options?.headers).toBeUndefined()
  }
})

it('never sends a path, title, malformed ID or offline or cancelled lookup', async () => {
  const fetch = mockNetwork()
  for (const id of [
    '0',
    '',
    '4294967296',
    '../620',
    'A game',
    '620?x',
    '007',
    'C:\\Game.exe'
  ]) {
    expect(await localCompatibility(id)).toStrictEqual({})
  }
  expect(await localCompatibility('620', { offline: true })).toStrictEqual({})
  expect(
    await localCompatibility('620', { signal: AbortSignal.abort() })
  ).toStrictEqual({})
  expect(fetch).not.toHaveBeenCalled()
})

it.each([
  [0, 0, 'unknown', 'unknown'],
  [1, 1, 'unsupported', 'unsupported'],
  [2, 2, 'playable', 'compatible']
] as const)(
  'distinguishes Deck category %s from SteamOS category %s',
  async (deck, os, steamDeck, steamOs) => {
    mockNetwork()
      .mockResolvedValueOnce(valveReport(deck, os))
      .mockResolvedValueOnce(new Response(null, { status: 404 }))
    expect(await localCompatibility('620')).toStrictEqual({
      steamDeck,
      steamOs
    })
  }
)

it('keeps independent ratings if a source fails or supplies an unknown enum', async () => {
  mockNetwork()
    .mockRejectedValueOnce(new Error('offline'))
    .mockResolvedValueOnce(Response.json({ tier: 'borked', total: 7 }))
    .mockResolvedValueOnce(valveReport(2, 99))
    .mockResolvedValueOnce(Response.json({ tier: 'new-tier', total: 12 }))
  expect(await localCompatibility('620')).toStrictEqual({
    protonTier: 'borked',
    protonReports: 7
  })
  expect(await localCompatibility('620')).toStrictEqual({
    steamDeck: 'playable'
  })
})

it('rejects mismatched IDs, negative report counts and excessive or malformed responses', async () => {
  mockNetwork()
    .mockResolvedValueOnce(valveReport(3, 2, 621))
    .mockResolvedValueOnce(Response.json({ tier: 'pending', total: -1 }))
    .mockResolvedValueOnce(new Response('<html>Bad gateway</html>'))
    .mockResolvedValueOnce(
      Response.json({ tier: 'gold', total: 2, extra: 'x'.repeat(65536) })
    )
  expect(await localCompatibility('620')).toStrictEqual({
    protonTier: 'pending'
  })
  expect(await localCompatibility('620')).toStrictEqual({})
})

it('cancels both requests without applying a partial result', async () => {
  const controller = new AbortController()
  const fetch = mockNetwork()
    .mockResolvedValueOnce(valveReport(3, 2))
    .mockResolvedValueOnce(Response.json({ tier: 'platinum', total: 433 }))
  const result = localCompatibility('620', { signal: controller.signal })
  controller.abort()
  expect(await result).toStrictEqual({})
  expect(fetch.mock.calls).toHaveLength(2)
  for (const [, options] of fetch.mock.calls) {
    expect(options?.signal?.aborted).toBe(true)
  }
})

it('backs off a rate-limited source without suppressing independent data', async () => {
  const now = jest.spyOn(Date, 'now').mockReturnValue(10000)
  const fetch = mockNetwork()
    .mockResolvedValueOnce(
      new Response(null, { status: 429, headers: { 'Retry-After': '120' } })
    )
    .mockResolvedValueOnce(Response.json({ tier: 'gold', total: 9 }))
    .mockResolvedValueOnce(Response.json({ tier: 'silver', total: 4 }))
    .mockResolvedValueOnce(valveReport(1, 1))
    .mockResolvedValueOnce(Response.json({ tier: 'gold', total: 9 }))
  expect(await localCompatibility('620')).toStrictEqual({
    protonTier: 'gold',
    protonReports: 9
  })
  now.mockReturnValue(80000)
  expect(await localCompatibility('621')).toStrictEqual({
    protonTier: 'silver',
    protonReports: 4
  })
  expect(fetch).toHaveBeenCalledTimes(3)
  now.mockReturnValue(130001)
  expect(await localCompatibility('620')).toMatchObject({
    steamDeck: 'unsupported'
  })
  expect(fetch).toHaveBeenCalledTimes(5)
})
