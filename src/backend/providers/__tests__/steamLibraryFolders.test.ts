import { mkdir, realpath, symlink, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { app, dialog, type BrowserWindow } from 'electron'
import { dirSync, type DirResult } from 'tmp'
import { scanLibrary } from '../nativeLibrary'
import { addLocalGame } from '../official'
import { getSteamLibraryFolders, scanSteamGames } from '../steamLibrary'
import { readData } from '../steamStorage'

jest.mock('electron', () => ({
  app: { getPath: jest.fn() },
  dialog: { showMessageBox: jest.fn() }
}))
jest.mock('../official', () => ({ addLocalGame: jest.fn() }))
jest.mock('../steam', () =>
  jest.requireActual<typeof import('../steamLibrary')>('../steamLibrary')
)
jest.mock('node:os', () => ({
  ...jest.requireActual<typeof import('node:os')>('node:os'),
  homedir: jest.fn()
}))
jest.mock('node:child_process', () => ({
  execFile: (
    _file: string,
    _args: string[],
    _options: unknown,
    done: (error: Error) => void
  ) => done(new Error('Registry access denied'))
}))

const platform = process.platform
const windowMock = {} as BrowserWindow
let temp: DirResult
let home: string
let root: string

beforeEach(async () => {
  temp = dirSync({ unsafeCleanup: true })
  home = await realpath(temp.name)
  root = join(home, 'SteamLibrary')
  jest.spyOn(app, 'getPath').mockReturnValue(home)
  jest.mocked(homedir).mockReturnValue(home)
  jest.replaceProperty(process, 'env', { ...process.env, CI: 'e2e' })
})

afterEach(() => {
  Object.defineProperty(process, 'platform', { value: platform })
  jest.restoreAllMocks()
  temp.removeCallback()
})

async function manifest(id: string, state?: string) {
  const apps = join(root, 'steamapps')
  const directory = join(apps, 'common', 'Fixture ' + id)
  await mkdir(directory, { recursive: true })
  await writeFile(join(directory, 'Game.exe'), '')
  const flags = state === undefined ? '' : '"StateFlags" "' + state + '"'
  await writeFile(
    join(apps, 'appmanifest_' + id + '.acf'),
    `"AppState" { "appid" "${id}" "installdir" "Fixture ${id}" ${flags} }`
  )
}

it('accepts all three Steam selections, counts installed games and saves one canonical library', async () => {
  await manifest('620', '4')
  await manifest('621', '2')
  const apps = join(root, 'steamapps')
  const common = join(apps, 'common')
  await expect(
    scanLibrary(windowMock, [common], new Set([root]), [])
  ).rejects.toThrow('Select a folder')
  for (const folder of [common, apps, root]) {
    expect(
      await scanLibrary(windowMock, [folder], new Set([folder]), [])
    ).toEqual({
      [folder]: 1
    })
  }
  expect(await readData('folders.json')).toEqual([root])
  expect(await scanSteamGames()).toMatchObject([
    { gameId: '620', provider: 'steam' }
  ])
  expect(jest.mocked(dialog).showMessageBox.mock.calls).toHaveLength(0)
  expect(addLocalGame).not.toHaveBeenCalled()
})

it('never reclassifies executables beneath an unreadable Steam manifest as local games', async () => {
  await manifest('620', '4')
  const apps = join(root, 'steamapps')
  await writeFile(join(apps, 'appmanifest_620.acf'), '"AppState" {')
  for (const folder of [
    join(apps, 'common'),
    join(apps, 'common', 'Fixture 620')
  ]) {
    expect(
      await scanLibrary(windowMock, [folder], new Set([folder]), [])
    ).toEqual({
      [folder]: 0
    })
  }
  expect(jest.mocked(dialog).showMessageBox.mock.calls).toHaveLength(0)
  expect(addLocalGame).not.toHaveBeenCalled()
})

it('keeps legacy and fully installed games awaiting updates, skipping partial or invalid states', async () => {
  await manifest('100')
  await manifest('101', '4')
  await manifest('102', '6')
  for (const [i, state] of [
    '0',
    '1',
    '2',
    '1048576',
    '2052',
    '-1',
    '4.5',
    '4294967300'
  ].entries()) {
    await manifest(String(200 + i), state)
  }
  await writeFile(
    join(root, 'steamapps', 'libraryfolders.vdf'),
    '"LibraryFolders" {'
  )
  const games = await scanSteamGames(await getSteamLibraryFolders([root]))
  expect(games.map((game) => game.gameId).sort()).toEqual(['100', '101', '102'])
})

it('discovers Linux libraries alongside custom XDG data and deduplicates linked client aliases', async () => {
  const xdg = join(home, 'custom')
  const local = join(home, '.local/share/Steam')
  const roots = [
    join(xdg, 'Steam'),
    local,
    join(home, '.steam/root'),
    join(home, '.steam/debian-installation'),
    join(home, '.var/app/com.valvesoftware.Steam/.local/share/Steam'),
    join(home, 'snap/steam/common/.local/share/Steam')
  ]
  for (const folder of roots) {
    await mkdir(join(folder, 'steamapps'), { recursive: true })
  }
  await symlink(local, join(home, '.steam/steam'), 'junction')
  Object.defineProperty(process, 'platform', { value: 'linux' })
  process.env.CI = 'test'
  process.env.XDG_DATA_HOME = xdg
  expect(await getSteamLibraryFolders()).toEqual(roots)
})

it('keeps Windows default libraries when registry access fails', async () => {
  const programFiles = join(home, 'Program Files')
  const x86 = join(home, 'Program Files (x86)')
  const folders = [join(x86, 'Steam'), join(programFiles, 'Steam')]
  for (const folder of folders) {
    await mkdir(join(folder, 'steamapps'), { recursive: true })
  }
  Object.defineProperty(process, 'platform', { value: 'win32' })
  Object.assign(process.env, {
    CI: 'test',
    ProgramFiles: programFiles,
    'ProgramFiles(x86)': x86,
    SystemRoot: home
  })
  expect(await getSteamLibraryFolders()).toEqual(folders)
})
