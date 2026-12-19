import {
  _electron as electron,
  type ElectronApplication,
  type Page,
  expect,
  test
} from '@playwright/test'
import {
  mkdir,
  mkdtemp,
  readFile,
  realpath,
  rm,
  writeFile
} from 'node:fs/promises'
import { tmpdir } from 'node:os'
import {
  basename,
  dirname,
  isAbsolute,
  join,
  relative,
  resolve,
  sep
} from 'node:path'
import type { BaseWindow, MessageBoxOptions, OpenDialogOptions } from 'electron'
import type { EmberSnapshot } from '../src/common/types/ember'

// Run the built renderer and real providers with disposable application data.
// EMBER_EXECUTABLE optionally targets an unpacked distribution of the same build.
function isolatedEnvironment(home: string) {
  const env = { ...process.env }
  delete env.ELECTRON_RUN_AS_NODE
  delete env.ELECTRON_RENDERER_URL
  return {
    ...env,
    CI: 'e2e',
    HOME: home,
    USERPROFILE: home,
    APPDATA: join(home, 'roaming'),
    LOCALAPPDATA: join(home, 'local'),
    XDG_CONFIG_HOME: join(home, 'config'),
    XDG_DATA_HOME: join(home, 'data'),
    XDG_STATE_HOME: join(home, 'state'),
    XDG_CACHE_HOME: join(home, 'cache'),
    TEMP: home,
    TMP: home,
    TMPDIR: home
  }
}

async function selectFixture(
  app: ElectronApplication,
  folder: string,
  file: string
) {
  // Stub only the two OS dialogs. Keep discovery, validation, IPC, the local
  // manager and the persistent library store on their production code paths.
  await app.evaluate(
    ({ dialog }, fixture) => {
      dialog.showOpenDialog = (
        first: BaseWindow | OpenDialogOptions,
        second?: OpenDialogOptions
      ) => {
        const options = second ?? first
        const valid =
          'properties' in options &&
          options.properties?.includes('openDirectory')
        return Promise.resolve({
          canceled: !valid,
          filePaths: valid ? [fixture.folder] : []
        })
      }
      dialog.showMessageBox = (
        first: BaseWindow | MessageBoxOptions,
        second?: MessageBoxOptions
      ) => {
        const options = second ?? first
        const valid =
          'detail' in options &&
          options.detail === fixture.file &&
          options.buttons?.[0] === 'Add games'
        return Promise.resolve({
          response: valid ? 0 : 2,
          checkboxChecked: false
        })
      }
    },
    { folder, file }
  )
}

function snapshot(page: Page): Promise<EmberSnapshot> {
  return page.evaluate(() => window.ember!.snapshot())
}

async function catalogFixture(app: ElectronApplication) {
  // Keep generated CDN image URLs in the real renderer but never fetch them.
  await app.context().route(/^https?:\/\//, (route) => route.abort())
  return app.evaluateHandle(() => {
    const domains = new Set([
      'store.steampowered.com',
      'catalog.gog.com',
      'api.gog.com',
      'www.protondb.com',
      'query-next.wikidata.org'
    ])
    const counts = { requests: 0, unexpected: 0 }
    const id = 401000001
    const gog = '401000002'
    const name = 'Sample Title'
    const json = (data: unknown) => Promise.resolve(Response.json(data))

    // Observe the public metadata traffic at the HTTP boundary only. The
    // service, provider selection, cache, IPC and renderer are all real.
    globalThis.fetch = (input, init) => {
      const url = new URL(
        typeof input === 'string'
          ? input
          : 'url' in input
            ? input.url
            : input.href
      )
      // A saved game must work with its store unavailable. No unhandled
      // request, including automatic store queries, may reach a live service.
      if (!domains.has(url.hostname)) {
        counts.unexpected++
        return Promise.resolve(new Response(null, { status: 503 }))
      }
      counts.requests++
      const params = url.searchParams
      if (
        init?.credentials !== 'omit' ||
        init.redirect !== 'error' ||
        init.body
      )
        counts.unexpected++
      switch (url.hostname + url.pathname) {
        case 'store.steampowered.com/api/storesearch/':
          if (params.get('term') === name)
            return json({ items: [{ id, name, type: 'app' }] })
          break
        case 'catalog.gog.com/v1/catalog':
          if (params.get('query') === name)
            return json({
              products: [
                {
                  id: gog,
                  title: name,
                  slug: 'sample_title',
                  productType: 'game'
                }
              ]
            })
          break
        case 'store.steampowered.com/api/appdetails':
          if (params.get('appids') === String(id))
            return json({
              [id]: {
                success: true,
                data: {
                  type: 'game',
                  steam_appid: id,
                  name,
                  platforms: { linux: true },
                  developers: ['Fixture Studio'],
                  short_description:
                    'Catalog description for the inert fixture.',
                  drm_notice: 'Fixture notice',
                  owned: false,
                  installed: false,
                  provider: 'steam'
                }
              }
            })
          break
        case 'store.steampowered.com/saleaction/ajaxgetdeckappcompatibilityreport':
          if (params.get('nAppID') === String(id))
            return json({
              success: 1,
              results: { appid: id, resolved_category: 3 }
            })
          break
        case 'www.protondb.com/api/v1/reports/summaries/' + id + '.json':
          return json({ tier: 'gold', total: 42 })
        case 'query-next.wikidata.org/sparql':
          if (params.get('query')?.includes(String(id)))
            return json({
              results: {
                bindings: [
                  {
                    appId: { value: String(id) },
                    game: {
                      value: 'https://www.wikidata.org/entity/Q401000001'
                    },
                    slug: { value: 'sample-title' },
                    score: { value: '8/10' }
                  }
                ]
              }
            })
          break
        case 'api.gog.com/v2/games/' + gog:
          return json({
            releaseStatus: 'released',
            description: 'Alternate catalog description.',
            _links: {
              store: { href: 'https://www.gog.com/en/game/sample_title' }
            },
            _embedded: {
              productType: 'GAME',
              product: { id: Number(gog), title: name }
            }
          })
      }
      counts.unexpected++
      return Promise.resolve(new Response(null, { status: 400 }))
    }
    return counts
  })
}

test('desktop launch, isolated IPC, onboarding and real local library', async () => {
  const testInfo = test.info()
  const tempRoot = await realpath(tmpdir())
  const home = await realpath(await mkdtemp(join(tempRoot, 'ember-live-')))
  if (dirname(home) !== tempRoot || !basename(home).startsWith('ember-live-')) {
    throw new Error('Unexpected fixture directory.')
  }
  const folder = join(home, 'Selected folder')
  const file = join(folder, 'Sample_Title.exe')
  const fixture = 'Inert test fixture. Never launch this file.'
  const executablePath = process.env.EMBER_EXECUTABLE
  const errors: string[] = []
  const started = Date.now()
  let app: ElectronApplication | undefined
  try {
    await mkdir(folder)
    await Promise.all(
      ['roaming', 'local', 'config', 'data', 'state', 'cache'].map((name) =>
        mkdir(join(home, name))
      )
    )
    await writeFile(file, fixture)
    await writeFile(join(folder, 'setup.exe'), fixture)
    app = await electron.launch({
      executablePath,
      args: [
        ...(executablePath ? [] : [resolve(__dirname, '..')]),
        '--user-data-dir=' + join(home, 'browser')
      ],
      env: isolatedEnvironment(home),
      timeout: 30_000
    })
    const desktop = app
    desktop.process().stderr?.on('data', (data: Buffer) => {
      for (const line of data.toString().split('\n')) {
        if (
          /UnhandledPromiseRejection|Uncaught (?:Exception|Error)|Unable to load preload script/i.test(
            line
          )
        ) {
          errors.push(line.trim())
        }
      }
    })
    const catalog = await catalogFixture(desktop)
    const page = await desktop.firstWindow()
    const profile = await desktop.evaluate(({ app }) => app.getPath('userData'))
    const profilePath = relative(home, profile)
    if (
      !profilePath ||
      isAbsolute(profilePath) ||
      profilePath.split(sep)[0] === '..'
    ) {
      throw new Error('Expected a disposable Ember profile.')
    }
    page.setDefaultTimeout(10_000)
    page.on('pageerror', (error) => errors.push(error.message))
    page.on('crash', () => errors.push('Renderer crashed'))
    const button = (name: string) =>
      page.getByRole('button', { name, exact: true })
    const nav = (name: string) => page.getByRole('link', { name, exact: true })
    const sample = page.getByRole('link', {
      name: /Sample Title, Local, Installed/i
    })
    const heading = (name: string) =>
      page.getByRole('heading', { name, exact: true })

    await test.step('start with a fresh profile and a confined renderer', async () => {
      await expect(page).toHaveTitle('Ember')
      await expect(button('Get started')).toBeVisible()
      console.log(
        'Welcome ready after ' +
          (Date.now() - started) +
          ' ms including Playwright attachment'
      )
      expect(
        await page.evaluate(() => ({
          node: 'require' in window || 'process' in window,
          raw: 'api' in window || 'ipcRenderer' in window,
          bridge: typeof window.ember?.snapshot === 'function',
          popupDenied: window.open('about:blank') === null
        }))
      ).toEqual({ node: false, raw: false, bridge: true, popupDenied: true })
      const initial = await snapshot(page)
      expect(initial.games).toHaveLength(0)
      expect(initial.downloads).toHaveLength(0)
      expect(initial.errors ?? []).toEqual([])
      expect(initial.accounts.filter((a) => a.connected)).toEqual([
        expect.objectContaining({ provider: 'astral', disconnectable: false })
      ])
      expect(initial.accounts.map((a) => a.provider)).toEqual(
        expect.arrayContaining([
          'epic',
          'gog',
          'amazon',
          'steam',
          'astral',
          'local'
        ])
      )
      const steam = initial.accounts.find((a) => a.provider === 'steam')!
      expect(steam.capabilities).toContain('launch')
      expect(steam.capabilities).not.toContain('install')
      expect(initial.settings).not.toHaveProperty('steamApiKey')
      // The scanner must not accept an arbitrary renderer-supplied folder.
      const rejected = await page.evaluate(async (folder) => {
        const bridge = window.ember!
        const results = await Promise.allSettled([
          bridge.scan([folder]),
          bridge.settings({ concurrentDownloads: 7 }),
          bridge.settings({ downloadPathByProvider: { epic: folder } }),
          bridge.detail('local', '../invalid')
        ])
        return results.map((result) => result.status)
      }, folder)
      expect(rejected).toEqual(['rejected', 'rejected', 'rejected', 'rejected'])
      expect(await snapshot(page)).toMatchObject({ games: [], downloads: [] })
      await page.screenshot({
        path: testInfo.outputPath('welcome.png'),
        animations: 'disabled'
      })
    })

    await test.step('skip sign-in and import only the approved inert file', async () => {
      await button('Get started').press('Enter')
      await expect(heading('Connect accounts')).toBeVisible()
      for (const name of [/Epic/, /GOG/, /Amazon/, /Steam/]) {
        const account = page.getByRole('article', { name })
        await expect(
          account.getByRole('button', { name: 'Connect' })
        ).toBeVisible()
      }
      await button('Continue').press('Enter')
      await expect(button('Add folder')).toBeVisible()
      for (const input of await page.getByRole('checkbox').all())
        await input.uncheck()
      await selectFixture(desktop, folder, file)
      await button('Add folder').press('Enter')
      await expect(page.getByRole('checkbox', { name: folder })).toBeChecked()
      await button('Scan').press('Enter')
      await expect(page.getByText('1 game', { exact: true })).toBeVisible()
      const state = await snapshot(page)
      expect(state.games).toHaveLength(1)
      const [game] = state.games
      expect(game).toMatchObject({
        provider: 'local',
        title: 'Sample Title',
        installed: true,
        owned: true
      })
      expect(state.entries).toMatchObject([
        { provider: 'local', gameId: game.id, installed: true }
      ])
      expect(
        state.accounts.find((a) => a.provider === 'local')?.connected
      ).toBe(true)
      await button('Continue').press('Enter')
      await expect(heading('Appearance')).toBeVisible()
      await page.getByRole('radio', { name: 'Midnight' }).press('Space')
      await expect(page.locator('html')).toHaveAttribute(
        'data-theme',
        'midnight'
      )
      await button('Finish').press('Enter')
      await expect(nav('Library')).toBeVisible()
      await expect
        .poll(async () => (await snapshot(page)).settings)
        .toMatchObject({
          theme: 'midnight',
          onboardingComplete: true
        })
    })

    await test.step('restore preferences and navigate the actual local library', async () => {
      await page.reload()
      await expect(nav('Library')).toBeVisible()
      await expect(page.locator('html')).toHaveAttribute(
        'data-theme',
        'midnight'
      )
      await expect(button('Get started')).toHaveCount(0)
      await nav('Library').press('Enter')
      await expect(sample).toBeVisible()
      const filter = page.getByRole('searchbox', { name: 'Search library' })
      await filter.fill('non-matching term')
      await expect(
        page.getByText('No games match these filters.')
      ).toBeVisible()
      await button('Clear filters').press('Enter')
      await expect(sample).toBeVisible()
      await page.screenshot({
        path: testInfo.outputPath('library.png'),
        animations: 'disabled'
      })
      await page.keyboard.press('Control+k')
      const palette = page.getByRole('combobox', {
        name: 'Search games, actions and settings'
      })
      await palette.fill('Sample Title')
      await expect(
        page.getByRole('option', { name: /Sample Title/i })
      ).toBeVisible()
      await palette.press('Enter')
      await expect(page).toHaveURL(/#\/store\/local\//)
      await expect(button('Play')).toBeVisible()
      await expect(button('Install')).toHaveCount(0)
    })

    await test.step('enrich the local shortcut and reject invalid metadata requests', async () => {
      const info = page.getByRole('region', { name: 'Game information' })
      await expect(info).toContainText('Matched automatically to Sample Title')
      await expect(info).toContainText('Native Linux')
      await expect(info).toContainText('ProtonDB Gold')
      await expect(info).toContainText('Fixture notice')
      await expect(info).toContainText('IGN score 8/10')
      const [game] = (await snapshot(page)).games
      const detail = await page.evaluate(
        (id) => window.ember!.detail('local', id),
        game.id
      )
      expect(detail).toMatchObject({
        title: 'Sample Title',
        installed: true,
        owned: true,
        description: 'Catalog description for the inert fixture.',
        developers: ['Fixture Studio'],
        localInfo: {
          match: { source: 'steam', id: '401000001' },
          compatibility: { steamDeck: 'verified', protonReports: 42 },
          drm: { status: 'reported' }
        }
      })
      const invalid = await page.evaluate(async (id) => {
        const bridge = window.ember!
        const requests = await Promise.allSettled([
          bridge.localCandidates(id, '../invalid.exe'),
          bridge.localCandidates('../invalid', 'Sample Title'),
          bridge.localMatch(id, { source: 'gog', id: '401000002' }),
          bridge.localSource('../invalid', 'store')
        ])
        return requests.map((request) => request.status)
      }, game.id)
      expect(invalid).toEqual(['rejected', 'rejected', 'rejected', 'rejected'])
      expect(await catalog.jsonValue()).toEqual({ requests: 6, unexpected: 0 })

      await button('Change match').click()
      const dialog = page.getByRole('dialog', { name: 'Match local game' })
      await dialog.getByRole('searchbox', { name: 'Game title' }).press('Enter')
      await dialog
        .getByRole('button', { name: 'Use Sample Title from GOG' })
        .click()
      await expect(info).toContainText('Matched manually')
      await expect(info).toContainText('DRM-free')
      await expect(info).not.toContainText('Fixture notice')
      await expect(
        page.getByText('Alternate catalog description.')
      ).toBeVisible()
      const counts = await catalog.jsonValue()
      expect(counts.unexpected).toBe(0)
      const optedOut = await page.evaluate(async (id) => {
        const bridge = window.ember!
        await bridge.settings({ localMetadata: false })
        const requests = await Promise.allSettled([
          bridge.localCandidates(id, 'Another Title'),
          bridge.localMatch(id, 'retry')
        ])
        return requests.map((request) => request.status)
      }, game.id)
      expect(optedOut).toEqual(['rejected', 'rejected'])
      await expect(info).toContainText('Online game info is off.')
      await expect(info).toContainText('DRM-free')
      await button('Change match').click()
      await dialog.getByRole('button', { name: 'Remove match' }).click()
      await expect(info).not.toContainText('DRM-free')
      const state = await snapshot(page)
      expect(state.games).toMatchObject([
        {
          id: game.id,
          provider: 'local',
          title: 'Sample Title',
          installed: true,
          owned: true,
          localInfo: { status: 'ignored' }
        }
      ])
      expect(state.games[0].localInfo?.match).toBeUndefined()
      expect(state.downloads).toEqual([])
      expect(state.running).toEqual([])
      expect(await catalog.jsonValue()).toEqual(counts)
      await expect(button('Play')).toBeVisible()
    })

    await test.step('confirm downloads and account preferences are unchanged', async () => {
      await page
        .getByRole('navigation', { name: 'Main' })
        .getByRole('link', { name: 'Downloads' })
        .press('Enter')
      await expect(
        page.getByText('Nothing downloading right now.')
      ).toBeVisible()
      await page.keyboard.press('Control+,')
      await expect(page).toHaveURL(/#\/settings\/general$/)
      await nav('Integrations').press('Enter')
      await expect(
        page.locator('input[type="password"][aria-label="Steam Web API key"]')
      ).toHaveValue('')
    })

    await test.step('import a local detection list, identify the shortcut and remove the list', async () => {
      const list = join(home, 'sample-games.json')
      const input = JSON.stringify([
        {
          name: 'Sample Title',
          executables: [{ os: 'win32', name: 'Sample_Title.exe' }]
        }
      ])
      await writeFile(list, input)
      // Replace the scan dialogs. Restrict the picker to this synthetic list
      // and confirm only removal of the saved copy from the temporary profile.
      await desktop.evaluate(({ dialog }, path) => {
        dialog.showOpenDialog = (
          first: BaseWindow | OpenDialogOptions,
          second?: OpenDialogOptions
        ) => {
          const options = second ?? first
          const allowed =
            'properties' in options &&
            options.properties?.includes('openFile') &&
            options.filters?.[0].extensions.includes('json')
          return Promise.resolve({
            canceled: !allowed,
            filePaths: allowed ? [path] : []
          })
        }
        dialog.showMessageBox = (
          first: BaseWindow | MessageBoxOptions,
          second?: MessageBoxOptions
        ) => {
          const options = second ?? first
          const allowed =
            'message' in options &&
            options.message === 'Remove your game detection list?' &&
            options.buttons?.[0] === 'Remove'
          return Promise.resolve({
            response: allowed ? 0 : 1,
            checkboxChecked: false
          })
        }
      }, list)
      const detectionCount = () =>
        page.evaluate(async () => (await window.ember!.info()).detectionCount)
      expect(await detectionCount()).toBe(0)
      const before = await snapshot(page)
      const { id } = before.games[0]
      const calls = await catalog.jsonValue()
      await button('Import JSON').click()
      await expect(button('Remove list')).toBeEnabled()
      expect(await detectionCount()).toBe(1)
      await expect
        .poll(async () => (await snapshot(page)).games[0]?.localInfo?.status)
        .toBe('ignored')
      expect(await catalog.jsonValue()).toEqual(calls)

      // The game stayed dismissed while importing. Request a fresh match
      // explicitly through the same mocked public endpoints as above.
      await page.evaluate(async (id) => {
        const bridge = window.ember!
        await bridge.settings({ localMetadata: true })
        await bridge.localMatch(id, 'retry')
      }, id)
      expect((await snapshot(page)).games).toMatchObject([
        {
          id,
          provider: 'local',
          installed: true,
          owned: true,
          localInfo: {
            status: 'matched',
            identifiedBy: 'discord',
            match: { title: 'Sample Title' }
          }
        }
      ])
      await page.evaluate(async (id) => {
        await window.ember!.settings({ localMetadata: false })
        await window.ember!.localMatch(id, 'clear')
      }, id)
      const after = await catalog.jsonValue()
      expect(after.unexpected).toBe(0)
      await button('Remove list').click()
      await expect(button('Import JSON')).toBeEnabled()
      expect(await detectionCount()).toBe(0)
      expect(await readFile(list, 'utf8')).toBe(input)
      expect((await snapshot(page)).entries).toEqual(before.entries)
      expect(await catalog.jsonValue()).toEqual(after)
    })

    await test.step('read the bundled license in an unprivileged window', async () => {
      await nav('About').press('Enter')
      const opened = desktop.waitForEvent('window', { timeout: 10_000 })
      await button('COPYING').press('Enter')
      const license = await opened
      await expect(license.locator('body')).toContainText(
        'GNU GENERAL PUBLIC LICENSE'
      )
      expect(
        await license.evaluate(() => 'ember' in window || 'require' in window)
      ).toBe(false)
      await license.close()
    })

    await test.step('browse the cached library while offline', async () => {
      await nav('Library').press('Enter')
      await desktop.context().setOffline(true)
      await expect(
        page.getByText(/offline\. Showing cached library/i)
      ).toBeVisible()
      await expect(sample).toBeVisible()
      await expect.poll(async () => (await snapshot(page)).offline).toBe(true)
      expect((await snapshot(page)).running).toEqual([])
    })

    await test.step('remove a local reference without deleting its files', async () => {
      // This disposable profile should not emit notifications to the user's desktop.
      await desktop.evaluate(({ Notification }) => {
        Notification.isSupported = () => false
      })
      const prompt = async () => {
        await sample.focus()
        await button('More actions for Sample Title').press('Enter')
        await page
          .getByRole('menuitem', { name: /^(Remove from library|Uninstall)$/ })
          .press('Enter')
        const dialog = page.getByRole('dialog')
        await expect(dialog).toContainText('Sample Title')
        return dialog
      }
      const cancelled = await prompt()
      await cancelled.getByRole('button', { name: 'Cancel' }).press('Enter')
      await expect(sample).toBeVisible()
      const confirmed = await prompt()
      await confirmed
        .getByRole('button', { name: /^(Remove|Uninstall)$/ })
        .press('Enter')
      await expect(
        page.getByText('Your library is empty.', { exact: true })
      ).toBeVisible()
      const state = await snapshot(page)
      expect(state.games).toHaveLength(0)
      expect(state.entries).toHaveLength(0)
      expect(state.running).toHaveLength(0)
      expect(await readFile(file, 'utf8')).toBe(fixture)
      expect(await readFile(join(folder, 'setup.exe'), 'utf8')).toBe(fixture)
      expect(desktop.windows()).toHaveLength(1)
      expect(errors).toEqual([])
    })

    const steam = page.getByRole('link', {
      name: 'Fixture Steam Game, Steam, Installed'
    })
    const saved = page.getByRole('link', {
      name: 'Saved Fixture, AstralGames, Installed'
    })
    const before = await catalog.jsonValue()
    await test.step('scan Steam folders without a Steam account or Web API key', async () => {
      const library = join(home, 'SteamLibrary')
      const apps = join(library, 'steamapps')
      const common = join(apps, 'common')
      const install = join(common, 'Steam Fixture')
      const manifest = join(apps, 'appmanifest_401000010.acf')
      const acf = `"AppState"
{
  "appid" "401000010"
  "name" "Fixture Steam Game"
  "StateFlags" "4"
  "installdir" "Steam Fixture"
}`
      await mkdir(install, { recursive: true })
      await writeFile(manifest, acf)
      await page.mouse.move(1, 1)
      for (const selected of [common, apps, library]) {
        await selectFixture(desktop, selected, file)
        const count = await page.evaluate(async () => {
          const bridge = window.ember!
          const path = await bridge.pickFolder()
          if (!path) throw new Error('Missing Steam test folder.')
          return bridge.scan([path])
        })
        expect(count).toEqual({ [selected]: 1 })
        await expect(steam).toBeVisible()
      }
      await page.evaluate(() => window.ember!.refresh('steam'))
      const state = await snapshot(page)
      expect(
        state.accounts.find((a) => a.provider === 'steam')?.connected
      ).toBe(false)
      expect(state.settings.steamApiKeySaved).toBe(false)
      expect(state.games).toMatchObject([
        { provider: 'steam', id: '401000010', installed: true, owned: false }
      ])
      expect(state.entries).toMatchObject([
        {
          provider: 'steam',
          gameId: '401000010',
          installed: true,
          installPath: install
        }
      ])
      expect(await readFile(manifest, 'utf8')).toBe(acf)
    })

    await test.step('keep saved installations visible through sync and offline refresh', async () => {
      const installPath = join(home, 'Saved Fixture')
      const gameId = 'fixture-saved'
      const title = 'Saved Fixture'
      const record = {
        gameId,
        title,
        installPath,
        installedAt: Date.now(),
        platforms: ['windows']
      }
      await mkdir(installPath)
      const recordsFile = join(profile, 'astral-games.json')
      const records = JSON.stringify({ [gameId]: record })
      await writeFile(recordsFile, records, { flag: 'wx' })
      await desktop.context().setOffline(false)
      await expect
        .poll(async () => {
          const state = await snapshot(page)
          return state.offline || state.accounts.some((a) => a.syncing)
        })
        .toBe(false)

      for (const offline of [false, true]) {
        if (offline) {
          await desktop.context().setOffline(true)
          await expect
            .poll(async () => (await snapshot(page)).offline)
            .toBe(true)
        }
        await page.evaluate(async () => {
          await window.ember!.refresh('astral')
          await window.ember!.refresh('steam')
        })
        await expect(saved).toBeVisible()
        await expect(steam).toBeVisible()
        const state = await snapshot(page)
        expect(state.games).toHaveLength(2)
        expect(
          state.entries.find((e) => e.provider === 'astral')
        ).toMatchObject({
          gameId,
          installPath,
          installed: true
        })
        expect(state.errors).toEqual([])
        expect(state.accounts.filter((a) => a.syncError)).toEqual([])
        expect(state.running).toEqual([])
        expect(state.downloads).toEqual([])
      }
      const detail = await page.evaluate(
        (id) => window.ember!.detail('astral', id),
        gameId
      )
      expect(detail).toMatchObject({
        id: gameId,
        title,
        provider: 'astral',
        installed: true
      })
      // A partial write must leave the last good library intact. Retrying
      // after the file is complete should clear the provider-specific error.
      const refreshSaved = async () => {
        await page.evaluate(() => window.ember!.refresh('astral'))
        const state = await snapshot(page)
        expect(state.games).toHaveLength(2)
        await expect(saved).toBeVisible()
        return state.accounts.find((a) => a.provider === 'astral')?.syncError
      }
      await writeFile(recordsFile, '{')
      expect(await refreshSaved()).toBeTruthy()
      await writeFile(recordsFile, records)
      expect(await refreshSaved()).toBeUndefined()
      expect(await catalog.jsonValue()).toEqual(before)
      expect(errors).toEqual([])
    })
  } finally {
    await app?.close()
    await rm(home, { recursive: true, force: true, maxRetries: 5 })
  }
})
