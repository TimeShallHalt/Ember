import {
  localSearchTitle,
  matchLocalTitle,
  sameLocalTitle
} from '../localMatch'

describe('local title search terms', () => {
  it.each([
    ['HollowKnight.exe', 'Hollow Knight'],
    ['Hades2.exe', 'Hades 2'],
    ['Space_Game-Win64-Shipping.exe', 'Space Game'],
    ['Space Game Win64 Shipping', 'Space Game'],
    ['StardewValley.x86_64', 'Stardew Valley'],
    ['Dead_Cells.AppImage', 'Dead Cells'],
    ['A_Short_Hike', 'A Short Hike'],
    [
      'Ori and the Blind Forest: Definitive Edition',
      'Ori and the Blind Forest: Definitive Edition'
    ],
    ['Portal 2', 'Portal 2'],
    ['大神', '大神']
  ])('cleans %s without losing the edition', (raw, title) => {
    expect(localSearchTitle(raw)).toBe(title)
    expect(localSearchTitle(title)).toBe(title)
  })

  it('uses only independently corroborated folder spacing on either platform', () => {
    expect(
      localSearchTitle(
        'eldenring',
        String.raw`D:\Games\ELDEN RING\eldenring.exe`
      )
    ).toBe('ELDEN RING')
    expect(localSearchTitle('deadcells', '/games/Dead Cells/deadcells')).toBe(
      'Dead Cells'
    )
    expect(
      localSearchTitle('Celeste', '/home/Personal Documents/Celeste')
    ).toBe('Celeste')
    expect(localSearchTitle('Portal', '/games/Portal 2/Portal.exe')).toBe(
      'Portal'
    )
    expect(
      localSearchTitle('Launcher', '/home/Alice/Launcher.exe')
    ).toBeUndefined()
    expect(localSearchTitle('', '/games/Hades/Hades.exe')).toBeUndefined()
  })

  it.each([
    'Game-Win64-Shipping.exe',
    'Game_Launcher',
    'MyGame',
    'Unknown Game 2',
    'Sample_Title.exe.exe',
    'Launcher2.exe',
    'Setup',
    'UnityCrashHandler64',
    'Start_Protected_Game',
    'unins000.exe',
    'Win64',
    '1234',
    'C:Games',
    ' C: Games',
    'C:\\Games\\Example.exe',
    '/home/alice/example',
    '..\\private',
    'Some Name\u0000part',
    'Sample\nTitle',
    'Example\u202eTitle',
    'https://example.net',
    'example.net',
    '192.168.1.2',
    'my@email.example',
    'game?token=foo',
    'Data%2FExample',
    'api_key_abc',
    'SessionToken_123',
    'username-password',
    'id_rsa',
    'credential.json',
    'ghp_abcdefghij',
    'sk-abcdefghij',
    '045fabcd-efab-abcd-adad-abcabcabcabc',
    'abcdef'.repeat(5) + 'ab',
    'Title 123456789',
    'x'.repeat(150)
  ])('withholds generic or unsafe input %p', (raw) => {
    expect(localSearchTitle(raw)).toBeUndefined()
    expect(sameLocalTitle(raw, raw)).toBe(false)
  })
})

describe('local catalog match', () => {
  it.each([
    ['hollowknight', 'Hollow Knight'],
    ['Portal2', 'Portal™ 2'],
    ['Hades 2', 'Hades II'],
    ['HadesII', 'Hades® 2'],
    ['BaldursGate3', 'Baldur’s Gate 3'],
    ['Half Life 2', 'Half-Life 2'],
    ['Okami HD', 'Ōkami HD'],
    ['The Secret of Monkey Island', 'The Secret of Monkey Island™']
  ])('recognizes %s as %s', (query, title) => {
    expect(sameLocalTitle(query, title)).toBe(true)
  })

  it.each([
    ['Hades', 'Hades II'],
    ['Hades 2', 'Hades'],
    ['Portal', 'Portal™ 2'],
    ['Portal 2', 'Portal 2 - Soundtrack'],
    ['The Witcher 3', 'The Witcher 3: Wild Hunt'],
    ['Dead Cells', 'Dead Cells: Deluxe Edition'],
    ['Quake', 'Quake (2021)'],
    ['Doom 3', 'Doom 3 BFG Edition'],
    ['GameTitle', 'GameTitle+'],
    ['Mega Man X', 'Mega Man 10'],
    ['Title 1 2', 'Title 12'],
    ['Hades', 'Hades Demo'],
    ['Hades', 'Hades Playtest'],
    ['Hades', 'Hades DLC']
  ])('keeps %s separate from %s', (query, title) => {
    expect(sameLocalTitle(query, title)).toBe(false)
  })

  it('ignores rank and rejects ambiguous exact matches', () => {
    const other = { title: 'Portal 2', id: 2 }
    const original = { title: 'Portal', id: 1 }
    const remaster = { title: 'Portal™', id: 3 }
    expect(matchLocalTitle('Portal', [other, original])).toBe(original)
    expect(matchLocalTitle('Portal', [original, remaster])).toBeUndefined()
    expect(matchLocalTitle('Portal', [other])).toBeUndefined()
    expect(matchLocalTitle('Portal', [])).toBeUndefined()
  })
})
