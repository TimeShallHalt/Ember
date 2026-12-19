import { expect, test, type Page } from '@playwright/test'

const about = '#/settings/about'
const integrations = '#/settings/integrations?focus=gameDatabase'
const main = (page: Page) => page.getByRole('navigation', { name: 'Main' })
const restart = (page: Page) =>
  main(page).getByRole('button', { name: 'Restart to update' })

async function holdTimers(page: Page) {
  await page.clock.install({ time: Date.now() - 1000 })
  await page.clock.pauseAt(new Date())
}

test('About shows download progress and offers restart only after the update is ready', async ({
  page,
  baseURL
}) => {
  const external = new Set<string>()
  await page.route(/^https?:\/\//, (route) => {
    const origin = new URL(route.request().url()).origin
    if (origin === new URL(baseURL!).origin) return route.continue()
    external.add(origin)
    return route.abort()
  })
  await page.goto('/?demo=clean' + about)
  const row = page.getByRole('group', { name: 'Check for updates' })
  const check = row.getByRole('button', { name: 'Check now' })
  await expect(check).toBeEnabled()
  await expect(restart(page)).toHaveCount(0)
  await holdTimers(page)
  await check.focus()
  await check.press('Enter')
  await expect(row).toContainText('Checking for updates')
  await expect(check).toBeDisabled()
  await expect(restart(page)).toHaveCount(0)
  await page.clock.runFor(1000)
  const bar = row.getByRole('progressbar', { name: 'Launcher update' })
  await expect(bar).toHaveAttribute('aria-valuenow', '25')
  await expect(restart(page)).toHaveCount(0)
  await page.clock.runFor(1600)
  await expect(bar).toHaveCount(0)
  await expect(restart(page)).toBeEnabled()
  await expect(
    row.getByRole('button', { name: 'Restart to update' })
  ).toBeEnabled()
  await expect(
    row.getByRole('button', { name: 'Restart to update' })
  ).toBeFocused()
  await restart(page).press('Enter')
  await expect(restart(page)).toHaveCount(0)
  await page.clock.runFor(700)
  await expect(row).toContainText('Ember is up to date')
  await expect(page.getByRole('group', { name: 'Version' })).toContainText(
    '2.22.5'
  )
  await expect(check).toBeEnabled()
  await check.press('Enter')
  await page.clock.runFor(550)
  await expect(row).toContainText('Ember is up to date')
  await expect(restart(page)).toHaveCount(0)
  expect([...external]).toEqual([])
})

test('a pending restart is keyboard accessible and waits for active transfers', async ({
  page
}) => {
  await page.goto('/?demo=all&update=ready#/library')
  const settings = main(page).getByRole('link', { name: 'Settings' })
  const update = restart(page)
  await settings.press('ArrowRight')
  await expect(update).toBeFocused()
  await update.press('ArrowLeft')
  await expect(settings).toBeFocused()
  await update.press('Enter')
  await expect(
    page.getByText(/finish downloads before restarting/)
  ).toBeVisible()
  await expect(update).toBeEnabled()
  await page.getByRole('button', { name: 'Collapse sidebar' }).click()
  await expect(update).toBeInViewport()
})

test('the launcher can retry an update but keeps a running game open', async ({
  page
}) => {
  await page.goto('/?demo=clean&update=error' + about)
  const row = page.getByRole('group', { name: 'Check for updates' })
  await expect(row).toContainText('The update check failed.')
  await expect(restart(page)).toHaveCount(0)
  await holdTimers(page)
  await row.getByRole('button', { name: 'Check now' }).press('Enter')
  await page.clock.runFor(2600)
  await expect(restart(page)).toBeEnabled()
  // Navigate within the preview so the pending update stays in memory.
  await page.goto('/?demo=clean&update=error#/store/local/413150')
  const play = page.getByRole('button', { name: 'Play', exact: true })
  await play.press('Enter')
  await restart(page).press('Enter')
  await expect(page.getByText(/Close running games/)).toBeVisible()
  await expect(restart(page)).toBeEnabled()
  await page.clock.runFor(4600)
  await expect(play).toBeVisible()
  await restart(page).press('Enter')
  await page.clock.runFor(700)
  await expect(restart(page)).toHaveCount(0)
})

test('database refresh updates its count and respects metadata opt-out', async ({
  page
}) => {
  await page.goto('/?demo=clean' + integrations)
  const row = page.getByRole('group', { name: 'Game database' })
  const refresh = row.getByRole('button', { name: 'Refresh database' })
  const lookup = page.getByRole('switch', { name: 'Look up local game info' })
  await expect(refresh).toBeEnabled()
  await expect(row).toContainText(/55\D?160 entries/)
  await holdTimers(page)
  // Toggling off while a refresh is pending must discard its result even
  // if the user promptly opts back in.
  await refresh.press('Enter')
  await page.clock.runFor(650)
  await lookup.press('Space')
  await expect(lookup).not.toBeChecked()
  await lookup.press('Space')
  await expect(lookup).toBeChecked()
  await page.clock.runFor(600)
  await expect(row).toContainText(/55\D?160 entries/)
  await expect(refresh).toBeEnabled()
  await refresh.press('Enter')
  await expect(refresh).toBeDisabled()
  await page.clock.runFor(650)
  await expect(
    row.getByRole('progressbar', { name: 'Game database update' })
  ).toBeVisible()
  await page.clock.runFor(600)
  await expect(row).toContainText(/55\D?162 entries/)
  await expect(row).toContainText('Last updated')
  await expect(row).toContainText('Last checked')
  await expect(restart(page)).toHaveCount(0)
  await lookup.press('Space')
  await expect(lookup).not.toBeChecked()
  await expect(refresh).toBeDisabled()
  await expect(row).toContainText(/55\D?162 entries/)
})

test('offline mode disables new app and database checks', async ({ page }) => {
  await page.goto('/?demo=clean&state=offline' + about)
  await expect(page.getByRole('button', { name: 'Check now' })).toBeDisabled()
  await page.getByRole('link', { name: 'Integrations', exact: true }).click()
  await expect(
    page.getByRole('button', { name: 'Refresh database' })
  ).toBeDisabled()
  await expect(restart(page)).toHaveCount(0)
})
