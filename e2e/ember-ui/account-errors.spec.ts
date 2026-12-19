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
