import {
  createIdentityIndex,
  createIdentityIndexAsync,
  discordRecords
} from '../localIdentity'

const hades = ['1145360', 'Hades', 'x64/Hades.exe']
const stardew = ['413150', 'Stardew Valley', 'StardewValley']
const known = { source: 'index', appId: hades[0] }
const path = 'D:/Games/Hades/x64/Hades.exe'
const hint = { source: 'discord', title: 'Hades' }
const application = (name: string, file: string) => ({
  name,
  executables: [{ name: file }]
})

describe('offline executable identity', () => {
  it('requires the install folder and every relative path component', () => {
    const lookup = createIdentityIndex([hades, stardew])
    expect(lookup('C:\\Program Files (x86)\\HADES\\x64\\Hades.EXE')).toEqual(
      known
    )
    expect(
      lookup('/home/player/.local/share/wine/Hades/x64/Hades.exe')
    ).toEqual(known)
    expect(lookup('/games/Stardew Valley/StardewValley')).toEqual({
      source: 'index',
      appId: '413150'
    })
    expect(lookup('/games/Another Name/x64/Hades.exe')).toBeUndefined()
    expect(lookup('/games/NotHades/x64/Hades.exe')).toBeUndefined()
    expect(lookup('/games/Hades/Hades.exe')).toBeUndefined()
    expect(lookup('/games/Hades/x86/Hades.exe')).toBeUndefined()
    expect(lookup('/games/Hades/x64/Hades.exe.bak')).toBeUndefined()
    expect(lookup('/games/StardewValley/StardewValley')).toBeUndefined()
  })

  it('normalizes composed Unicode without dropping accents, numbers or editions', () => {
    const lookup = createIdentityIndex([
      ['42', 'Café 2', 'Linux/Café 2.x86_64']
    ])
    expect(lookup('/games/Cafe\u0301 2/Linux/Café 2.x86_64')).toEqual({
      source: 'index',
      appId: '42'
    })
    expect(lookup('/games/Cafe 2/Linux/Café 2.x86_64')).toBeUndefined()
    expect(lookup('/games/Café 2 Deluxe/Linux/Café 2.x86_64')).toBeUndefined()
  })

  it('ignores malformed IDs, untrusted roots, extra fields and path traversal', () => {
    const rows: unknown[] = [
      null,
      'anything',
      {},
      [1, 'Hades', 'x64/Hades.exe'],
      ['0', 'Hades', 'x64/Hades.exe'],
      ['0001', 'Hades', 'x64/Hades.exe'],
      ['4294967296', 'Hades', 'x64/Hades.exe'],
      ['1', 'Games/Hades', 'x64/Hades.exe'],
      ['1', 'Hades', '../Hades/x64/Hades.exe'],
      ['1', 'Hades', 'x64/Hades.exe', '--extra'],
      ['1', 'Hades', '/x64/Hades.exe'],
      ['1', 'Hades', 'C:/Games/Hades/x64/Hades.exe']
    ]
    expect(createIdentityIndex(rows)(path)).toBeUndefined()
    expect(createIdentityIndex({ rows: [hades] })(path)).toBeUndefined()
    expect(createIdentityIndex([...rows, hades])(path)).toEqual(known)
  })

  it.each([
    'Hades/x64/Hades.exe',
    '//server/share/Hades/x64/Hades.exe',
    'D:/Games/../Hades/x64/Hades.exe',
    'D:/Games/./Hades/x64/Hades.exe',
    'D:/Games//Hades/x64/Hades.exe',
    'D:/Games/\u0000/Hades/x64/Hades.exe',
    'D:/Games/Hades/x64/Hades.exe -windowed',
    '"D:/Games/Hades/x64/Hades.exe"',
    '/tmp/app.exe && /games/Hades/x64/Hades.exe'
  ])('does not interpret a command or ambiguous path %p', (value) => {
    expect(createIdentityIndex([hades])(value)).toBeUndefined()
  })

  it('rejects conflicting IDs even with duplicate rows or an optional hint', () => {
    const conflict = ['7', 'HADES', 'X64\\HADES.EXE']
    const fallback = [application('Hades', 'Hades.exe')]
    expect(createIdentityIndex([hades, hades])(path)).toEqual(known)
    for (const rows of [
      [hades, conflict, hades],
      [conflict, hades]
    ]) {
      expect(createIdentityIndex(rows, fallback)(path)).toBeUndefined()
    }
  })

  it('rejects conflicting folder pairs at different depths', () => {
    const lookup = createIdentityIndex([hades, ['8', 'x64', 'Hades.exe']])
    expect(lookup(path)).toBeUndefined()
    expect(lookup('/games/x64/Hades.exe')).toEqual({
      source: 'index',
      appId: '8'
    })
  })
})

describe('optional local application list', () => {
  it('accepts one exact distinctive suffix and same-title aliases', () => {
    const lookup = createIdentityIndex(
      [],
      [
        application('Hades', 'Hades.exe'),
        application('Hades™', 'HADES.EXE'),
        application('Hades', 'X64\\Hades.exe')
      ]
    )
    expect(lookup(path)).toEqual(hint)
    expect(lookup('/games/NotHades.exe')).toBeUndefined()
    expect(lookup('/games/Hades.exe/game.exe')).toBeUndefined()
  })

  it('requires a distinctive folder for generic executable names', () => {
    const generic = createIdentityIndex(
      [],
      [
        application('Hades', 'game.exe'),
        application('Hades', 'Binaries/Win64/Launcher.exe')
      ]
    )
    expect(generic('/games/Another/game.exe')).toBeUndefined()
    expect(generic('/games/Hades/game.exe')).toEqual(hint)
    expect(
      generic('/games/Another/Binaries/Win64/Launcher.exe')
    ).toBeUndefined()
    expect(generic('/games/Hades/Binaries/Win64/Launcher.exe')).toEqual(hint)
    const nested = createIdentityIndex(
      [],
      [application('Hades', 'DistinctProject/Binaries/Win64/Game.exe')]
    )
    expect(nested('/files/DistinctProject/Binaries/Win64/Game.exe')).toEqual(
      hint
    )
    expect(nested('/files/Another/Binaries/Win64/Game.exe')).toBeUndefined()
  })

  it('never picks between different titles for one matching suffix or multiple depths', () => {
    const original = application('Hades', 'Hades.exe')
    for (const pattern of ['HADES.exe', 'x64/Hades.exe']) {
      const alternate = application('Different Game', pattern)
      const lookup = createIdentityIndex([], [alternate, original, original])
      expect(lookup(path)).toBeUndefined()
    }
  })

  it('gives the built-in folder pair precedence and allows removing the custom table', () => {
    const base = createIdentityIndex([hades])
    const custom = base.withDiscord([
      application('Different Game', 'Hades.exe')
    ])
    expect(custom(path)).toEqual(known)
    expect(custom('/games/Hades.exe')).toEqual({
      source: 'discord',
      title: 'Different Game'
    })
    expect(base('/games/Hades.exe')).toBeUndefined()
    expect(custom.withDiscord()('/games/Hades.exe')).toBeUndefined()
    expect(custom.withDiscord()(path)).toEqual(known)
  })

  it('retains only supported names, relative patterns and compatible OS hints', () => {
    const records = discordRecords([
      null,
      {},
      application('api_key_private', 'Hades.exe'),
      application('Some Title', 'C:\\Games\\Hades.exe'),
      application('Some Title', 'home/alice/Hades.exe'),
      application('Some Title', '../Hades.exe'),
      application('Some Title', 'Hades.exe --private'),
      application('Some Title', 'wine Hades.exe'),
      application('Some Title', 'cmd.exe'),
      application('Some Title', 'secret_token/Hades.exe'),
      {
        name: 'HollowKnight™',
        id: 'discarded',
        executables: [
          { name: 'Bin\\HollowKnight.exe', os: 'win32', extra: 'discarded' },
          { name: 'HollowKnight.x86_64', os: 'linux' },
          { name: 'HollowKnight.exe', os: 'linux' },
          { name: 'HollowKnight', os: 'darwin' },
          { name: 'HollowKnight.exe', os: 7 }
        ]
      }
    ])
    expect(records).toEqual([
      {
        name: 'Hollow Knight',
        executables: [
          { name: 'Bin/HollowKnight.exe', os: 'win32' },
          { name: 'HollowKnight.x86_64', os: 'linux' }
        ]
      }
    ])
    expect(discordRecords(records)).toEqual(records)
    expect(discordRecords({})).toEqual([])
  })

  it('builds the same index in batches without mutating lookups when exported rows change', async () => {
    const base = await createIdentityIndexAsync([
      ...Array<unknown>(2001).fill(hades),
      stardew
    ])
    const source = [
      ...Array<unknown>(504).fill(null),
      application('Hades', 'Hades.exe')
    ]
    const { lookup, records } = await base.withDiscordAsync(source)
    expect(records).toEqual(discordRecords(source))
    records[0].name = 'A Different Game'
    expect(lookup('/games/Hades.exe')).toEqual(hint)
    expect(lookup(path)).toEqual(known)
    expect(base('/games/Hades.exe')).toBeUndefined()
    expect(lookup('/games/Stardew Valley/StardewValley')?.appId).toBe('413150')
  })
})
