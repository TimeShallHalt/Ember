import {
  astralGame,
  astralSlug,
  astralSummary,
  mochaShare,
  mochaToken,
  parseSize,
  pickMirror
} from '../astralApi'
import {
  beginAstralTask,
  clearAstralTask,
  controlAstralTask,
  getAstralTask,
  listAstralTasks,
  registerAstralControl,
  subscribeAstralTasks,
  updateAstralTask
} from '../astralTasks'

afterEach(() => {
  jest.restoreAllMocks()
  clearAstralTask('metro-warp')
})

describe('AstralGames API parsing', () => {
  it('converts size labels to bytes', () => {
    expect(parseSize('50.98 MB')).toBe(Math.round(50.98 * 1024 ** 2))
    expect(parseSize('2 GB')).toBe(2 * 1024 ** 3)
    expect(parseSize('512 KB')).toBe(512 * 1024)
    expect(parseSize('unknown')).toBeUndefined()
    expect(parseSize(null)).toBeUndefined()
  })

  it('resolves slugs from titles and URLs', () => {
    expect(astralSlug('Metro Warp')).toBe('metro-warp')
    expect(astralSlug('https://astralgames.net/game/Metro-Warp')).toBe(
      'metro-warp'
    )
    expect(astralSlug('  --metro-warp-- ')).toBe('metro-warp')
  })

  it('recognises mocha share links only', () => {
    expect(mochaToken('https://mocha.my/share/abc_123-X')).toBe('abc_123-X')
    expect(mochaToken('https://example.com/share/abc')).toBeUndefined()
  })

  it('prefers alive mirrors, then the smallest', () => {
    const mirrors = [
      { name: 'dead', url: 'https://a', alive: false, sizeBytes: 1 },
      { name: 'big', url: 'https://b', alive: true, sizeBytes: 300 },
      { name: 'small', url: 'https://c', alive: true, sizeBytes: 100 }
    ]
    expect(pickMirror(mirrors)?.name).toBe('small')
    expect(
      pickMirror(mirrors.filter((mirror) => !mirror.alive))?.name
    ).toBe('dead')
    expect(pickMirror([])).toBeUndefined()
  })

  it('reads share metadata through the injected fetch', async () => {
    const fetchImpl = jest.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          share: { originalName: 'MW B1~AG.zip', fileSize: 42, isArchive: true }
        })
      )
    )
    await expect(
      mochaShare('token', fetchImpl as unknown as typeof fetch)
    ).resolves.toEqual({
      token: 'token',
      originalName: 'MW B1~AG.zip',
      fileSize: 42,
      archive: true
    })
  })

  it('reads the game page payload from escaped RSC markup', async () => {
    const html =
      '{\\"game\\":{\\"id\\":\\"g1\\",\\"name\\":\\"Metro Warp\\",\\"steam_id\\":\\"383540\\",\\"build_id\\":\\"1249469\\",\\"download_link\\":\\"https://pearcrypt.lol/api/container/d626c3a9-b90d-4db0-a1b8-6ed9a9804dbf\\"},\\"platforms\\":[\\"windows\\",\\"linux\\"],\\"fileSize\\":\\"50.98 MB\\"}'
    jest
      .spyOn(global, 'fetch')
      .mockResolvedValue(new Response(html, { status: 200 }))
    const game = await astralGame('metro-warp')
    expect(game).toMatchObject({
      slug: 'metro-warp',
      title: 'Metro Warp',
      steamId: '383540',
      buildId: '1249469',
      containerId: 'd626c3a9-b90d-4db0-a1b8-6ed9a9804dbf',
      platforms: ['windows', 'linux'],
      sizeBytes: Math.round(50.98 * 1024 ** 2)
    })
    expect(astralSummary(game)).toMatchObject({
      id: 'metro-warp',
      provider: 'astral',
      title: 'Metro Warp',
      owned: true,
      installed: false,
      tags: ['AstralGames', 'Linux']
    })
  })
})

describe('AstralGames task board', () => {
  it('tracks progress, logs and controls', async () => {
    const listener = jest.fn()
    const unsubscribe = subscribeAstralTasks(listener)
    const task = beginAstralTask('metro-warp', 100)
    expect(task.id).toBe('astral:metro-warp')
    expect(getAstralTask('metro-warp')?.state).toBe('queued')

    updateAstralTask('metro-warp', {
      state: 'downloading',
      bytesDone: 40,
      bytesTotal: 100,
      logLine: 'Download started.'
    })
    expect(getAstralTask('metro-warp')).toMatchObject({
      state: 'downloading',
      bytesDone: 40,
      log: ['Download started.']
    })

    const control = {
      pause: jest.fn(),
      resume: jest.fn(),
      cancel: jest.fn()
    }
    registerAstralControl('metro-warp', control)
    await controlAstralTask('astral:metro-warp', 'pause')
    await controlAstralTask('astral:metro-warp', 'resume')
    await controlAstralTask('astral:metro-warp', 'cancel')
    expect(control.pause).toHaveBeenCalled()
    expect(control.resume).toHaveBeenCalled()
    expect(control.cancel).toHaveBeenCalled()
    expect(listAstralTasks()).toHaveLength(1)
    expect(listener).toHaveBeenCalled()

    clearAstralTask('metro-warp')
    unsubscribe()
    expect(listAstralTasks()).toHaveLength(0)
  })
})
