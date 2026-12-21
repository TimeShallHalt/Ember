import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { dirSync, type DirResult } from 'tmp'

jest.mock('../official', () => ({
  addLocalGame: jest.fn(() => Promise.resolve({}))
}))

import { addLocalGame } from '../official'
import { heroicImportMessage, importHeroicGames } from '../heroicImport'

const addLocal = addLocalGame as jest.MockedFunction<typeof addLocalGame>

async function writeJson(file: string, value: unknown) {
  await mkdir(join(file, '..'), { recursive: true })
  await writeFile(file, JSON.stringify(value))
}

async function touch(file: string) {
  await mkdir(join(file, '..'), { recursive: true })
  await writeFile(file, '')
}

describe('Heroic import', () => {
  let temp: DirResult
  let originalPlatform: PropertyDescriptor | undefined
  const originalAppData = process.env.APPDATA
  const originalXdg = process.env.XDG_CONFIG_HOME
  const originalHome = process.env.HOME

  beforeEach(() => {
    temp = dirSync({ unsafeCleanup: true })
    originalPlatform = Object.getOwnPropertyDescriptor(process, 'platform')
    addLocal.mockReset()
    addLocal.mockResolvedValue({} as never)
  })

  afterEach(() => {
    temp.removeCallback()
    if (originalPlatform)
      Object.defineProperty(process, 'platform', originalPlatform)
    if (originalAppData === undefined) delete process.env.APPDATA
    else process.env.APPDATA = originalAppData
    if (originalXdg === undefined) delete process.env.XDG_CONFIG_HOME
    else process.env.XDG_CONFIG_HOME = originalXdg
    if (originalHome === undefined) delete process.env.HOME
    else process.env.HOME = originalHome
  })

  it('imports Heroic entries from installed and library files on Windows', async () => {
    Object.defineProperty(process, 'platform', { value: 'win32' })
    process.env.APPDATA = join(temp.name, 'AppData', 'Roaming')
    const config = join(process.env.APPDATA, 'heroic')

    const controlDir = join(temp.name, 'games', 'Control')
    const controlExe = join(controlDir, 'Control.exe')
    await touch(controlExe)
    await writeJson(join(config, 'legendary', 'installed.json'), {
      Control: {
        app_name: 'Control',
        title: 'Control',
        install_path: controlDir,
        executable: 'Control.exe'
      }
    })

    const gogDir = join(temp.name, 'games', 'Hollow Knight')
    const gogExe = join(gogDir, 'game.sh')
    await touch(gogExe)
    await writeJson(join(config, 'gog_store', 'installed.json'), {
      gog1: {
        app_name: 'gog1',
        install_path: gogDir,
        executable: 'game.sh'
      },
      broken: {
        app_name: 'broken',
        install_path: temp.name,
        executable: 'missing.exe'
      }
    })
    await writeJson(join(config, 'gog_store', 'library.json'), {
      gog1: { app_name: 'gog1', title: 'Hollow Knight' }
    })

    await writeJson(join(config, 'sideload_apps', 'library.json'), [
      {
        app_name: 'side1',
        title: 'Sideloaded',
        install_path: controlDir,
        executable: controlExe
      },
      {
        app_name: 'desktop',
        title: 'Desktop shortcut',
        executable: '/usr/share/applications/other.desktop'
      }
    ])

    const result = await importHeroicGames()
    expect(result).toEqual({ found: 3, added: 2, skipped: 1 })
    expect(addLocal).toHaveBeenCalledWith(controlExe, 'Control')
    expect(addLocal).toHaveBeenCalledWith(gogExe, 'Hollow Knight')
    expect(heroicImportMessage(result)).toBe(
      'Imported 2 Heroic games. 1 skipped (already added, invalid, or missing a runnable file).'
    )
    expect(heroicImportMessage({ found: 0, added: 0, skipped: 0 })).toBe(
      'No installed Heroic games were found.'
    )
  })

  it('reads the native Linux config directory and Flatpak config, deduplicating entries', async () => {
    Object.defineProperty(process, 'platform', { value: 'linux' })
    delete process.env.APPDATA
    process.env.HOME = temp.name
    process.env.XDG_CONFIG_HOME = join(temp.name, 'xdg')
    const config = join(process.env.XDG_CONFIG_HOME, 'heroic')
    const flatpak = join(
      temp.name,
      '.var',
      'app',
      'com.heroicgameslauncher.hgl',
      'config',
      'heroic'
    )
    const home = join(temp.name, 'games')

    const a = join(home, 'A.sh')
    const b = join(home, 'B.sh')
    await touch(a)
    await touch(b)
    await writeJson(join(config, 'nile_config', 'nile', 'installed.json'), [
      { app_name: 'a', title: 'A Game', install_path: home, executable: 'A.sh' }
    ])
    await writeJson(join(config, 'nile_config', 'nile', 'library.json'), {
      a: { app_name: 'a', title: 'Library A' }
    })
    await writeJson(join(flatpak, 'legendary', 'installed.json'), {
      a: {
        app_name: 'a',
        title: 'A Again',
        install_path: home,
        executable: 'A.sh'
      },
      b: {
        app_name: 'b',
        title: 'B Game',
        install_path: home,
        executable: 'B.sh'
      }
    })

    expect(await importHeroicGames()).toEqual({
      found: 2,
      added: 2,
      skipped: 0
    })
    expect(addLocal).toHaveBeenCalledWith(a, 'A Game')
    expect(addLocal).toHaveBeenCalledWith(b, 'B Game')
    expect(addLocal).toHaveBeenCalledTimes(2)
  })

  it('reads current Legendary caches and ignores directory-only and DLC records', async () => {
    Object.defineProperty(process, 'platform', { value: 'win32' })
    process.env.APPDATA = temp.name
    const config = join(temp.name, 'heroic')
    const file = join(temp.name, 'Game.exe')
    await touch(file)
    await writeJson(
      join(config, 'legendaryConfig', 'legendary', 'installed.json'),
      {
        game: {
          app_name: 'game',
          install_path: temp.name,
          executable: 'Game.exe'
        },
        missing: { title: 'Directory', install_path: temp.name },
        dlc: {
          title: 'DLC',
          is_dlc: true,
          executable: join(temp.name, 'DLC.exe')
        }
      }
    )
    await writeJson(join(config, 'store_cache', 'legendary_library.json'), {
      library: [{ app_name: 'game', title: 'Cached title' }]
    })
    expect(await importHeroicGames()).toEqual({
      found: 1,
      added: 1,
      skipped: 0
    })
    expect(addLocal).toHaveBeenCalledWith(file, 'Cached title')
  })
})
