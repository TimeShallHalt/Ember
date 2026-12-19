import { catalogRows } from '../astralApi'

// Synthetic model fragments only. No server requests or script execution.
const one = { slug: 'game-one', name: 'Game One' }
const two = { slug: 'game-two', title: 'Game Two' }
const row = (id: string, value: unknown) =>
  id + ':' + JSON.stringify(value) + '\n'
const frame = (text: string) =>
  '<script>self.__next_f.push( [1, ' + JSON.stringify(text) + '] )</script>'
const slugs = (text: string, count = 24) =>
  catalogRows(text, count)?.map((game) => game.slug)

it('preserves explicit game context across layout tuples, paginated lists and individual props', () => {
  const page = row('b', [
    '$',
    '$L2',
    null,
    {
      children: [
        { initialGames: { pages: [{ edges: [{ node: one }] }] } },
        ['$', '$L1', null, { game: two }],
        { featured_games: [{ game: one }] }
      ]
    }
  ])
  expect(slugs(page)).toEqual(['game-one', 'game-two'])
  expect(slugs(page, 1)).toEqual(['game-one'])
})

it('reassembles split stream frames before resolving forward and backward model references', () => {
  const stream =
    row('a', one) +
    row('1', { games: '$@2' }) +
    row('2', ['$a', '$L3', '$2']) +
    row('3', { ...two, title: 'The "Second" Game — 雪' })
  const cut = stream.indexOf('Second') + 3
  const page =
    frame(stream.slice(0, 1)) +
    frame(stream.slice(1, cut)) +
    frame(stream.slice(cut))
  expect(catalogRows(page, 24)).toMatchObject([
    { slug: 'game-one', title: 'Game One' },
    { slug: 'game-two', title: 'The "Second" Game — 雪' }
  ])
})

it('reads bare game arrays and individual card props with validated game fields', () => {
  const list = [
    { ...one, steam_id: '123' },
    { ...two, platforms: ['Linux'] },
    { slug: 'label', name: 'Category' }
  ]
  expect(slugs(JSON.stringify(list, null, 2))).toEqual(['game-one', 'game-two'])
  expect(slugs(row('0', list))).toEqual(['game-one', 'game-two'])
  expect(
    slugs(row('a', ['$', '$L3', null, { ...one, file_size: '100 MB' }]))
  ).toEqual(['game-one'])
})

it('normalizes common model variants and keeps only display metadata', () => {
  const raw = {
    gameSlug: 'moon-rise',
    gameName: ' Moon Rise ',
    steamAppId: 321,
    fileSize: '1.5 MB',
    coverImage: '/cover.jpg',
    headerImage: 'https://example.invalid/header.jpg',
    platforms: ['WINDOWS', null, 'linux'],
    containerId: 'untrusted',
    installPath: '/not-used',
    executable: 'not-used',
    token: 'not-used'
  }
  expect(catalogRows(JSON.stringify({ data: { results: [raw] } }), 24)).toEqual(
    [
      {
        slug: 'moon-rise',
        title: 'Moon Rise',
        steamId: '321',
        sizeBytes: 1572864,
        coverUrl: 'https://astralgames.net/cover.jpg',
        capsuleUrl: 'https://example.invalid/header.jpg',
        platforms: ['windows', 'linux'],
        containerId: ''
      }
    ]
  )
})

it('rejects unrelated page objects, module rows and script strings posing as model data', () => {
  const other = {
    title: 'Browse',
    slug: 'browse',
    navigation: [{ ...one, platforms: ['windows'] }],
    categories: [{ ...two, steam_id: 123 }],
    sections: [
      { name: 'Puzzle', slug: 'puzzle' },
      { ...one, cover_image: '', header_image: '', file_size: '-2 GB' }
    ],
    metadata: { games: [one] },
    description: JSON.stringify({ games: [one] })
  }
  expect(catalogRows(row('0', other), 24)).toBeUndefined()
  expect(
    catalogRows('a:I' + JSON.stringify([{ games: [one] }]), 24)
  ).toBeUndefined()
  const script = '<script>self.__next_f.push([1, getData()])</script>'
  expect(catalogRows(script, 24)).toBeUndefined()
})

it('isolates malformed entries, unsafe slugs and optional fields', () => {
  const games = [
    null,
    {},
    { ...one, slug: '../bad' },
    { ...one, slug: 'constructor' },
    { ...one, name: '\u0000' },
    { ...one, name: 'x'.repeat(513) },
    { ...one, name: '   ' },
    {
      ...two,
      steam_id: 4294967296,
      file_size: '9'.repeat(5000),
      cover_image: 'file:///private/cover.jpg',
      header_image: 'https://user:pass@example.invalid/header.jpg'
    }
  ]
  const result = catalogRows('1:{"bad"\n' + row('d', { games }), 24)
  expect(result).toHaveLength(1)
  expect(result?.[0]).toMatchObject({
    slug: 'game-two',
    steamId: undefined,
    sizeBytes: undefined,
    coverUrl: undefined,
    capsuleUrl: undefined
  })
})

it('distinguishes an empty list from missing or broken data and bounds traversal', () => {
  expect(catalogRows('[]', 24)).toEqual([])
  expect(catalogRows(row('a', { games: [] }), 24)).toEqual([])
  expect(catalogRows(row('a', { games: [null, {}] }), 24)).toBeUndefined()
  expect(catalogRows(row('0', { game: '$0' }), 24)).toBeUndefined()
  const nested =
    '['.repeat(1000) + JSON.stringify({ games: [one] }) + ']'.repeat(1000)
  expect(catalogRows(nested, 24)).toBeUndefined()
  const many = Array.from({ length: 150 }, (_, n) => ({
    ...one,
    slug: 'game-' + n
  }))
  expect(catalogRows(row('1', { games: many }), 1000)).toHaveLength(100)
  expect(
    catalogRows(' '.repeat(4 * 1024 * 1024) + row('2', { games: [one] }), 24)
  ).toBeUndefined()
})
