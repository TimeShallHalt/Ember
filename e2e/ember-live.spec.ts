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
import { basename, dirname, join, relative, resolve, sep } from 'node:path'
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
    const page = await desktop.firstWindow()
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
      const profile = await desktop.evaluate(({ app }) =>
        app.getPath('userData')
      )
      expect(relative(home, profile).split(sep)[0]).not.toBe('..')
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
      expect(initial.accounts.some((a) => a.connected)).toBe(false)
      expect(initial.accounts.map((a) => a.provider)).toEqual(
        expect.arrayContaining(['epic', 'gog', 'amazon', 'steam', 'local'])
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
  } finally {
    await app?.close()
    await rm(home, { recursive: true, force: true, maxRetries: 5 })
  }
})
