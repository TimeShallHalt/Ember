import { localIgn } from '../localIgn'

const appId = '762830'
const entity = 'http://www.wikidata.org/entity/'
const url = 'https://www.ign.com/games/telling-lies'
const reviewUrl = 'https://www.ign.com/articles/2019/08/21/telling-lies-review'
const wikidataUrl = 'https://www.wikidata.org/wiki/Q62529754'

function rows(...results: Record<string, string>[]) {
  const bindings = results.map((fields) => {
    const values = {
      appId,
      game: entity + 'Q62529754',
      slug: 'telling-lies',
      ...fields
    }
    return Object.fromEntries(
      Object.entries(values).map(([key, value]) => [key, { value }])
    )
  })
  return Response.json({ results: { bindings } })
}

afterEach(() => {
  jest.restoreAllMocks()
})

describe('Local IGN data via Wikidata', () => {
  it('requests only the Steam ID and credits the resolved game and review', async () => {
    const request = jest
      .spyOn(global, 'fetch')
      .mockResolvedValue(
        rows({ score: '9/10', review: reviewUrl }, { slug: url })
      )
    await expect(localIgn(appId)).resolves.toEqual({
      url,
      score: '9/10',
      reviewUrl,
      wikidataUrl
    })
    expect(request).toHaveBeenCalledTimes(1)
    const [target, init] = request.mock.calls[0]
    if (typeof target !== 'string') throw new Error('Expected a URL string.')
    const endpoint = new URL(target)
    expect(endpoint.origin + endpoint.pathname).toBe(
      'https://query-next.wikidata.org/sparql'
    )
    const query = endpoint.searchParams.get('query')
    expect(query).toContain('wdt:P1733 "762830"')
    expect(query).toContain('pq:P447 wd:Q207708')
    expect(query).toContain('wikibase:DeprecatedRank')
    expect(init?.credentials).toBe('omit')
    expect(init?.redirect).toBe('error')
    const headers = new Headers(init?.headers)
    expect(headers.get('Accept')).toBe('application/sparql-results+json')
    expect(headers.get('User-Agent')).toBe(
      'EmberGameLauncher (https://github.com/TimeShallHalt/Ember)'
    )
  })

  it('prefers a PC-specific score and upgrades legacy article URLs to HTTPS', async () => {
    jest.spyOn(global, 'fetch').mockResolvedValue(
      rows(
        { score: '6/10', platform: entity + 'Q10683' },
        { score: '7/10', review: 'https://www.ign.com/articles/generic' },
        {
          score: '8.5/10',
          platform: entity + 'Q16338',
          review: 'http://ign.com/articles/pc-review'
        }
      )
    )
    await expect(localIgn(appId)).resolves.toEqual({
      url,
      wikidataUrl,
      score: '8.5/10',
      reviewUrl: 'https://www.ign.com/articles/pc-review'
    })
  })

  it('keeps a game link when reviews are console-specific, malformed or conflicting', async () => {
    jest
      .spyOn(global, 'fetch')
      .mockResolvedValueOnce(
        rows({ score: '7/10', platform: entity + 'Q10683' }, { score: '11/10' })
      )
      .mockResolvedValueOnce(rows({ score: '8/10' }, { score: '10/10' }))
    await expect(localIgn(appId)).resolves.toEqual({ url, wikidataUrl })
    await expect(localIgn(appId)).resolves.toEqual({ url, wikidataUrl })
  })

  it('retains scores while rejecting unrelated, hostile and unsafe outbound links', async () => {
    const fetcher = jest.spyOn(global, 'fetch')
    for (const review of [
      'https://www.ign.com@other.example/articles/payload',
      'https://www.ign.com.evil.example/articles/name',
      'https://www.ign.com/articles/../something-else',
      'https://www.ign.com/articles/x?redirect=elsewhere',
      'https://www.youtube.com/watch?v=abc'
    ]) {
      fetcher.mockResolvedValueOnce(
        rows({
          score: '10/10',
          review,
          slug: '../unauthorized',
          platform: entity + 'Q1406'
        })
      )
      await expect(localIgn(appId)).resolves.toEqual({
        score: '10/10',
        wikidataUrl
      })
    }
  })

  it('ignores missing, mismatched and ambiguous Wikidata entities', async () => {
    const fetcher = jest.spyOn(global, 'fetch')
    for (const response of [
      rows(),
      rows({ appId: '999' }),
      rows({}, { game: entity + 'Q123' }),
      rows({ game: 'https://other.example/entity/Q123' }),
      rows({ slug: 'https://www.ign.com/games/%2e%2e' }),
      rows({ slug: 'feature' }),
      rows({ slug: 'old' }, { slug: 'new' }),
      Response.json({ results: { bindings: [{}] } })
    ]) {
      fetcher.mockResolvedValueOnce(response)
      await expect(localIgn(appId)).resolves.toBeUndefined()
    }
  })

  it('refuses malformed IDs and cancelled searches before network access', async () => {
    const fetcher = jest.spyOn(global, 'fetch').mockRejectedValue(new Error())
    for (const id of [
      '0',
      '0001',
      '4294967296',
      '123" }',
      'C:\\Games\\Local.exe'
    ]) {
      await expect(localIgn(id)).resolves.toBeUndefined()
    }
    await expect(localIgn(appId, AbortSignal.abort())).resolves.toBeUndefined()
    expect(fetcher).not.toHaveBeenCalled()
  })

  it('drops stale, unavailable, oversized or broken results without blocking other metadata', async () => {
    const controller = new AbortController()
    jest
      .spyOn(global, 'fetch')
      .mockResolvedValueOnce(rows({}))
      .mockRejectedValueOnce(new Error('Offline'))
      .mockResolvedValueOnce(new Response('', { status: 403 }))
      .mockResolvedValueOnce(new Response('not json'))
      .mockResolvedValueOnce(new Response(' '.repeat(65537)))
    const pending = localIgn(appId, controller.signal)
    controller.abort()
    await expect(pending).resolves.toBeUndefined()
    for (let i = 0; i < 4; i++)
      await expect(localIgn(appId)).resolves.toBeUndefined()
  })
})
