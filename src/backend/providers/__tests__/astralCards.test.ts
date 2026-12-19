import { catalogCards } from '../astralCards'

const first = '<a href="/game/first">First</a>'
const second = '<a href="/game/second">Second</a>'

it('extracts titles from static game cards and decodes HTML entities once', () => {
  const html = `
    <a href="/game/co-op_2"><img alt="Co-op &amp; Co." src="/covers/co.jpg">
      <h3> Co-op   &amp; <span>Co.</span></h3><span>12 GB</span></a>
    <a href='https://astralgames.net/game/alt/'><img alt='Game &#8545;' src='https://images.example/game.jpg'></a>
    <a title="Night &amp; Day" href="/game/night"><img src="/empty.jpg"></a>
    <a href="/game/text"><span>Text &amp;amp; <em>more</em></span></a>`
  expect(catalogCards(html, 10)).toEqual([
    {
      slug: 'co-op_2',
      title: 'Co-op & Co.',
      coverUrl: 'https://astralgames.net/covers/co.jpg',
      platforms: ['windows'],
      containerId: ''
    },
    expect.objectContaining({
      slug: 'alt',
      title: 'Game Ⅱ',
      coverUrl: 'https://images.example/game.jpg'
    }),
    expect.objectContaining({ slug: 'night', title: 'Night & Day' }),
    expect.objectContaining({ slug: 'text', title: 'Text &amp; more' })
  ])
})

it('ignores inert content, events and unrelated attributes without making requests', () => {
  const network = jest
    .spyOn(global, 'fetch')
    .mockRejectedValue(new Error('Unexpected request'))
  try {
    const html = `
      <script>throw Error("never evaluate"); ${first}</script>
      <!-- ${first} --><template>${first}</template>
      <style>${first}</style><noscript>${first}</noscript>
      <iframe>${first}</iframe><svg>${first}</svg>
      <div data-href="/game/decoy">Decoy</div>
      <a href="/game/safe" onclick="throw Error()" data-container-id="bad">
        <img alt="Safe" onerror="throw Error()" src="javascript:alert(1)">
      </a>`
    expect(catalogCards(html, 24)).toEqual([
      { slug: 'safe', title: 'Safe', platforms: ['windows'], containerId: '' }
    ])
    expect(network).not.toHaveBeenCalled()
  } finally {
    network.mockRestore()
  }
})

it('accepts only canonical game routes at the expected origin', () => {
  const bad = [
    'https://astralgames.net.bad.example/game/game',
    'https://user@astralgames.net/game/game',
    '//astralgames.net/game/game',
    'http://astralgames.net/game/game',
    'javascript:/game/game',
    '/game/outer/../inner',
    '/game/a%2Fb',
    '/game/a?b=c',
    '/game/a#b',
    '/game/.',
    '/game/_bad',
    '/game/' + 'a'.repeat(201)
  ]
  const invalid = bad.map((href) => `<a href="${href}">Invalid</a>`).join('')
  expect(catalogCards(invalid + first, 1)).toMatchObject([{ slug: 'first' }])
})

it('skips missing, ambiguous and oversized labels, nested anchors and unclosed cards', () => {
  const html = `
    <a href="/game/a"> </a>
    <a href="/game/b"><img alt="Uno"><h2>Dos</h2></a>
    <a href="/game/c" title="One">Another</a>
    <a href="/game/d"><img alt="${'x'.repeat(513)}"></a>
    <a href="/game/e"><img src="/cover.jpg">View details</a>
    <a href="/game/f">Outer ${second}</a>
    ${first}
    <a href="/game/g">Incomplete`
  expect(catalogCards(html, 10)).toMatchObject([{ slug: 'first' }])
})

it('drops unsafe or malformed artwork without discarding the title', () => {
  for (const src of [
    'file:///tmp/game.jpg',
    'data:image/png;base64,invalid',
    'http://images.example/cover.jpg',
    'https://user:pass@images.example/cover.jpg',
    'https://[broken',
    'a'.repeat(2049)
  ]) {
    const [game] = catalogCards(
      `<a href="/game/a"><img alt="Game" src="${src}"></a>`,
      1
    )
    expect(game.title).toBe('Game')
    expect(game.coverUrl).toBeUndefined()
  }
})

it('deduplicates by slug before applying the limit and bounds page size and nesting', () => {
  const many = Array.from(
    { length: 105 },
    (_, i) => `<a href="/game/g${i}">Game ${i}</a>`
  ).join('')
  expect(catalogCards(first + first + second + many, 2)).toMatchObject([
    { slug: 'first' },
    { slug: 'second' }
  ])
  expect(catalogCards(many, 500)).toHaveLength(100)
  expect(catalogCards(first, 0)).toEqual([])
  expect(catalogCards(first, NaN)).toEqual([])
  expect(catalogCards('<div>'.repeat(2000) + first, 10)).toEqual([])
  expect(catalogCards(first + ' '.repeat(4 * 1024 * 1024), 10)).toEqual([])
})
