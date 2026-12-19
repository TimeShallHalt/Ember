import { expect, test, type Page } from '@playwright/test'
import type { EmberBridge, EmberSnapshot } from '../../src/common/types/ember'

const privateDetail = 'https://example.invalid/?key=fixture-secret'

test.beforeEach(async ({ page, baseURL }) => {
  await page.route(/^https?:\/\//, (route) =>
    new URL(route.request().url()).origin === new URL(baseURL!).origin
      ? route.continue()
      : route.abort()
  )
})

async function integrations(page: Page, inline = false) {
  await page.addInitScript(
    ({ detail, inline }) => {
      const snapshot: EmberSnapshot = {
        accounts: [
          { provider: 'steam', connected: true, capabilities: ['library'] },
          { provider: 'astral', connected: true, capabilities: ['library'] }
        ],
        settings: { onboardingComplete: true, steamApiKeySaved: true },
        games: [],
        entries: [],
        downloads: [],
        running: []
      }
      let notify: (data: EmberSnapshot) => void
      let attempts = 0
      const bridge: Partial<EmberBridge> = {
        snapshot: () => Promise.resolve(structuredClone(snapshot)),
        onChange(listener) {
          notify = listener
          return () => undefined
        },
        settings() {
          // Only the reload after the rejected write can reveal this change.
          snapshot.settings.accent = 'mint'
          return Promise.reject(new Error(detail))
        },
        refresh(provider) {
          if (!inline)
            return Promise.reject(
              new Error(
                "Error invoking remote method 'ember:refresh': Error: " + detail
              )
            )
          const account = snapshot.accounts.find(
            (a) => a.provider === provider
          )!
          account.syncError =
            ++attempts < 3 ? 'Could not sync this account.' : undefined
          notify(structuredClone(snapshot))
          return Promise.resolve()
        }
      }
      Object.defineProperty(window, 'ember', { value: bridge })
    },
    { detail: privateDetail, inline }
  )
  await page.goto('/#/settings/integrations')
}

for (const operation of ['save', 'removal']) {
  test(
    'failed Steam key ' +
      operation +
      ' reloads settings and preserves the masked draft',
    async ({ page }) => {
      await integrations(page)
      const input = page.locator('#pref-steamApiKey input')
      const draft = 'abcd'.repeat(8)
      await input.fill(draft)
      const remove = page.getByRole('button', {
        name: 'Remove saved Steam Web API key'
      })
      if (operation === 'save') await input.press('Enter')
      else await remove.click()
      await expect(page.getByRole('alert')).toHaveText(
        'Could not update your key. Try again.'
      )
      await expect(page.locator('html')).toHaveAttribute('data-accent', 'mint')
      await expect(input).toHaveAttribute('type', 'password')
      await expect(input).toHaveValue(draft)
      await expect(remove).toBeEnabled()
      await expect(page.locator('.e-toast')).toHaveCount(0)
      await expect(page.locator('body')).not.toContainText(privateDetail)
      expect(
        await page.evaluate(() => JSON.stringify(localStorage))
      ).not.toContain(draft)
    }
  )
}

for (const name of ['Steam', 'AstralGames', 'Refresh library']) {
  test(name + ' does not display raw IPC failures', async ({ page }) => {
    await integrations(page)
    if (name === 'Refresh library') {
      await page.getByRole('article', { name: 'Steam' }).waitFor()
      await page.keyboard.press('Control+k')
      await page.getByRole('option', { name }).click()
    } else {
      const row = page.getByRole('article', { name })
      await row.getByRole('button', { name: 'Sync now' }).click()
    }
    await expect(page.getByRole('alert')).toHaveText(
      'This store is unreachable right now.'
    )
    await expect(page.locator('body')).not.toContainText(privateDetail)
  })
}

test('repeated account errors stay inline and clear after a successful sync', async ({
  page
}) => {
  await integrations(page, true)
  const row = page.getByRole('article', { name: 'Steam' })
  const sync = row.getByRole('button', { name: 'Sync now' })
  for (let attempt = 0; attempt < 2; attempt++) {
    await sync.click()
    await expect(row.getByRole('alert')).toHaveText(
      'Could not sync this account.'
    )
    await expect(page.locator('.e-toast')).toHaveCount(0)
  }
  await sync.click()
  await expect(page.getByRole('alert')).toHaveCount(0)
})

const catalogError = 'Could not refresh the AstralGames catalog.'
const lastSync = '2026-02-18T16:20:00.000Z'

async function astralLibrary(page: Page, syncError?: string) {
  const snapshot: EmberSnapshot = {
    accounts: [
      {
        provider: 'astral',
        connected: true,
        disconnectable: false,
        capabilities: ['library', 'store', 'search', 'launch'],
        lastSync: Date.parse(lastSync),
        catalogError,
        syncError
      }
    ],
    settings: { onboardingComplete: true },
    games: [
      {
        provider: 'astral',
        id: 'saved',
        title: 'Saved Game',
        installed: true,
        owned: true,
        tags: []
      }
    ],
    entries: [
      {
        provider: 'astral',
        gameId: 'saved',
        installed: true,
        playtimeMinutes: 0,
        collections: [],
        favorite: false,
        updateAvailable: false
      }
    ],
    downloads: [],
    running: []
  }
  await page.addInitScript((data) => {
    let notify: (data: EmberSnapshot) => void
    const bridge: Partial<EmberBridge> = {
      snapshot: () => Promise.resolve(structuredClone(data)),
      onChange(listener) {
        notify = listener
        return () => undefined
      },
      search(query, provider) {
        if (provider !== 'astral' || query !== 'harbor')
          return Promise.reject(new Error('Expected an AstralGames search.'))
        return Promise.resolve([
          {
            provider,
            id: 'harbor',
            title: 'Harbor City',
            installed: false,
            owned: false,
            tags: []
          }
        ])
      },
      refresh(provider) {
        if (provider !== 'astral')
          return Promise.reject(new Error('Expected an AstralGames refresh.'))
        data.accounts[0].catalogError = undefined
        notify(structuredClone(data))
        return Promise.resolve()
      }
    }
    Object.defineProperty(window, 'ember', { value: bridge })
  }, snapshot)
  await page.goto('/#/settings/integrations')
  return page.getByRole('article', { name: 'AstralGames' })
}

test('a failed AstralGames catalog keeps the saved sync time, installations and scoped search available', async ({
  page
}) => {
  const row = await astralLibrary(page)
  await expect(row.locator('time')).toHaveAttribute('datetime', lastSync)
  await expect(row).toContainText('Last sync')
  await expect(row).not.toContainText('Not synced yet')
  await expect(row.getByRole('alert')).toHaveCount(0)

  await page.goto('/#/store/astral')
  const notice = page.getByRole('status').filter({ hasText: catalogError })
  const installed = page
    .getByRole('region', { name: 'Installed' })
    .getByRole('link', { name: 'Saved Game, AstralGames, Installed' })
  await expect(notice).toBeVisible()
  await expect(installed).toBeVisible()
  await expect(page.getByText('No titles loaded yet.')).toHaveCount(0)
  const browse = page.getByRole('region', { name: 'Browse games' })
  await browse
    .getByRole('searchbox', { name: 'Search AstralGames' })
    .fill('harbor')
  await browse.getByRole('button', { name: 'Search store' }).click()
  await expect(browse.getByRole('link', { name: /Harbor City/ })).toBeVisible()
  await notice.getByRole('button', { name: 'Retry' }).click()
  await expect(notice).toHaveCount(0)
  await expect(installed).toBeVisible()
})

test('a saved-library error stays visible in AstralGames settings during a catalog outage', async ({
  page
}) => {
  const message = 'Could not read your saved AstralGames installations.'
  const row = await astralLibrary(page, message)
  await expect(row.getByRole('alert')).toHaveText(message)
  await expect(row.locator('time')).toHaveAttribute('datetime', lastSync)
})
