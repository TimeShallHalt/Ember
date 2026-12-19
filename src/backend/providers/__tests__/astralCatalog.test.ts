let astralSearch: typeof import('../astralApi').astralSearch

beforeEach(async () => {
  jest.resetModules()
  astralSearch = (await import('../astralApi')).astralSearch
})

// All responses are synthetic. Never contact the provider from this suite.
const row = {
  name: 'Example',
  slug: 'example',
  steam_id: 123,
  file_size: '2 GB',
  platforms: ['windows', null, 'linux'],
  header_image: 'file:///not-art'
}
const action = '1'.repeat(40)
const nextAction = '2'.repeat(40)
const page = '<script src="/_next/static/chunks/example.js?v=2"></script>'
const chunk = (id: string) =>
  'createServerReference)("' + id + '",call,void 0,refs,"searchGames")'
const payload = '0:{"a":"$1"}\n1:' + JSON.stringify({ games: [row] })
const frame = (text: string) =>
  '<script>self.__next_f.push([1,' + JSON.stringify(text) + '])</script>'

function requestUrl(value: Parameters<typeof fetch>[0]) {
  if (typeof value === 'string') return new URL(value)
  return value instanceof URL ? value : new URL(value.url)
}

function fake(...responses: (string | Response)[]) {
  return jest.spyOn(global, 'fetch').mockImplementation(() => {
    const response = responses.shift()
    if (response === undefined) throw new Error('Unexpected request')
    return Promise.resolve(
      typeof response === 'string' ? new Response(response) : response
    )
  })
}

afterEach(() => jest.restoreAllMocks())

it('loads a blank catalog from the initial page and ignores duplicate or invalid entries', async () => {
  const text =
    '3:' +
    JSON.stringify([
      null,
      {
        data: {
          games: [
            null,
            { slug: '../outside', name: 'bad' },
            row,
            row,
            { slug: 'second', name: 'Other', steam_id: 0 }
          ]
        }
      }
    ])
  const network = fake(frame(text.slice(0, 38)) + frame(text.slice(38)))
  const list = await astralSearch('')
  expect(list).toHaveLength(2)
  expect(list[0]).toMatchObject({
    slug: 'example',
    title: 'Example',
    platforms: ['windows', 'linux'],
    steamId: '123',
    sizeBytes: 2 * 1024 ** 3
  })
  expect(list[0].capsuleUrl).toMatch(/^https:\/\//)
  expect(list[1].steamId).toBeUndefined()
  expect(network).toHaveBeenCalledTimes(1)
})

it('uses streamed rows when no catalog was embedded and refreshes a stale action once', async () => {
  const network = fake(
    '<html></html>',
    page,
    chunk(action),
    payload,
    new Response('', { status: 404 }),
    page,
    chunk(nextAction),
    payload
  )
  expect(await astralSearch('')).toMatchObject([{ slug: 'example' }])
  expect(network.mock.calls[3][1]?.headers).toMatchObject({
    'next-action': action
  })
  expect(await astralSearch('Example')).toHaveLength(1)
  expect(network.mock.calls[7][1]?.headers).toMatchObject({
    'next-action': nextAction
  })
  expect(network).toHaveBeenCalledTimes(8)
})

it('accepts an empty catalog and zero matches but rejects unreadable responses', async () => {
  const network = fake(
    page,
    chunk(action),
    '{"games":[]}',
    'unreadable',
    '{"games":[]}'
  )
  await expect(astralSearch('missing')).resolves.toEqual([])
  await expect(astralSearch('missing')).rejects.toThrow(/catalog/)
  await expect(astralSearch('')).resolves.toEqual([])
  expect(network).toHaveBeenCalledTimes(5)
})

it('cancels discovery before sending anything', async () => {
  const network = fake()
  await expect(astralSearch('', 24, AbortSignal.abort())).rejects.toMatchObject(
    { name: 'AbortError' }
  )
  expect(network).not.toHaveBeenCalled()
})

it('rejects an oversized response and never evaluates embedded JavaScript', async () => {
  const network = fake(
    new Response('bad', {
      headers: { 'content-length': String(5 * 1024 ** 2) }
    }),
    '<html></html>',
    '<script>self.__next_f.push([1,window.data])</script>'
  )
  await expect(astralSearch('')).rejects.toThrow(/catalog/)
  await expect(astralSearch('')).rejects.toThrow(/catalog/)
  expect(network).toHaveBeenCalledTimes(3)
})

it('browses the landing page without a search action and keeps search terms private', async () => {
  const network = fake(
    '<a href="/game/example"><img alt="Example" src="/poster.jpg"></a>',
    page,
    chunk(action),
    payload
  )
  await expect(astralSearch('')).resolves.toMatchObject([
    { slug: 'example', title: 'Example' }
  ])
  expect(network).toHaveBeenCalledTimes(1)
  expect(requestUrl(network.mock.calls[0][0]).pathname).toBe('/')
  await expect(astralSearch('Private Search')).resolves.toHaveLength(1)
  for (const [url] of network.mock.calls)
    expect(requestUrl(url).href).not.toContain('Private')
  expect(network.mock.calls[3][1]?.body).toContain('Private Search')
})

it('allows local page redirects and falls back to the search page if home is absent', async () => {
  const network = fake(
    new Response(null, { status: 302, headers: { location: '/en/' } }),
    new Response(null, { status: 404 }),
    frame(payload)
  )
  await expect(astralSearch('')).resolves.toHaveLength(1)
  expect(network.mock.calls.map(([url]) => requestUrl(url).pathname)).toEqual([
    '/',
    '/en/',
    '/search'
  ])
})

it('rejects an external redirect and accepts an empty action result', async () => {
  const network = fake(
    new Response(null, {
      status: 302,
      headers: { location: 'https://other.invalid/' }
    }),
    '<html></html>',
    page,
    chunk(action),
    '{"games":[]}'
  )
  await expect(astralSearch('')).rejects.toThrow(/catalog/)
  expect(network).toHaveBeenCalledTimes(1)
  await expect(astralSearch('')).resolves.toEqual([])
  const origins = new Set(
    network.mock.calls.map(([url]) => requestUrl(url).origin)
  )
  expect(origins.size).toBe(1)
})

it.each([
  [403, 'denied'],
  [429, 'rate']
] as const)(
  'surfaces HTTP %i without replaying requests',
  async (status, reason) => {
    const network = fake(new Response('private details', { status }))
    await expect(astralSearch('')).rejects.toMatchObject({ reason })
    expect(network).toHaveBeenCalledTimes(1)
  }
)
