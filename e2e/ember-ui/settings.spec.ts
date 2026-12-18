import { expect, test } from '@playwright/test'

test('keyboard setup connects stores, scans selected folders and applies a live theme', async ({
  page
}) => {
  await page.setViewportSize({ width: 1280, height: 720 })
  await page.goto('/?demo=none&onboarding=1#/')
  const setup = page.locator('.ember-welcome')
  await expect(setup.getByRole('button', { name: 'Skip' })).toHaveCount(0)
  await setup.getByRole('button', { name: 'Get started' }).press('Enter')
  await page.keyboard.press('Escape')
  await expect(setup).toHaveAttribute('data-step', '1')
  await setup.getByRole('button', { name: 'Get started' }).press('Enter')
  await expect(setup.getByRole('article')).toHaveCount(5)
  await expect(setup.getByRole('img', { name: 'Step 2 of 4' })).toBeInViewport()
  const store = setup.getByRole('article', { name: 'Epic Games' })
  await store.getByRole('button', { name: 'Connect' }).press('Enter')
  await expect(store).toContainText('Connected as')
  await expect(store).toBeFocused()
  await setup.getByRole('button', { name: 'Continue' }).press('Enter')
  await setup.getByRole('button', { name: 'Add folder' }).press('Enter')
  const paths = setup.getByRole('checkbox')
  await expect(paths).toHaveCount(4)
  await paths.first().press('Space')
  await expect(paths.first()).not.toBeChecked()
  await setup.getByRole('button', { name: 'Scan', exact: true }).press('Enter')
  await expect(
    setup.getByRole('group', { name: 'Game folders' }).getByText('Scanning…')
  ).toHaveCount(3)
  await expect(setup.getByText(/^[234] games$/)).toHaveCount(3)
  await expect(setup.getByRole('button', { name: 'Continue' })).toBeFocused()
  await page.keyboard.press('Enter')
  await setup.getByRole('radio', { name: 'Dark' }).press('ArrowRight')
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'midnight')
  await setup.getByRole('button', { name: 'Finish' }).press('Enter')
  await expect(setup).toHaveCount(0)
  await expect(page.getByRole('navigation', { name: 'Main' })).toBeVisible()
  await page.keyboard.press('Control+,')
  await page.getByRole('link', { name: 'Advanced' }).click()
  await page.getByRole('button', { name: 'Reset onboarding' }).click()
  await expect(setup.getByRole('button', { name: 'Get started' })).toBeVisible()
})

test('steam key stays masked and never enters local preferences', async ({
  page
}) => {
  await page.goto('/?demo=one#/settings/integrations?focus=steamApiKey')
  const keyRow = page.locator('#pref-steamApiKey')
  await expect(keyRow).toBeFocused()
  const input = keyRow
    .getByLabel('Steam Web API key', { exact: true })
    .and(page.locator('input'))
  await expect(input).toHaveAttribute('type', 'password')
  await input.fill('invalid')
  await input.press('Enter')
  await expect(keyRow.getByRole('alert')).toContainText('32 characters')
  const fixture = 'abcd'.repeat(8)
  await input.fill(fixture)
  await input.press('Enter')
  await expect(input).toHaveValue('')
  expect(await page.evaluate(() => JSON.stringify(localStorage))).not.toContain(
    fixture
  )
  const remove = keyRow.getByRole('button', {
    name: 'Remove saved Steam Web API key'
  })
  await remove.click()
  await expect(remove).toHaveCount(0)
  const steam = page.getByRole('article', { name: 'Steam' })
  await steam.getByRole('button', { name: 'Connect' }).click()
  await steam.getByRole('button', { name: 'Disconnect' }).click()
  await page.keyboard.press('Escape')
  await expect(steam.getByRole('button', { name: 'Disconnect' })).toBeFocused()
})

test('download folders, limits and schedules persist across reloads', async ({
  page
}) => {
  await page.goto('/?demo=all#/settings/downloads')
  await page.getByRole('button', { name: 'Change Epic Games folder' }).click()
  await page.getByRole('button', { name: 'More concurrent downloads' }).click()
  await page
    .getByRole('combobox', { name: 'Speed limit', exact: true })
    .selectOption({ label: '10 MB/s' })
  await page.getByRole('switch', { name: 'Bandwidth schedule' }).click()
  await page.getByLabel('Start', { exact: true }).fill('22:30')
  await page.getByLabel('End', { exact: true }).fill('02:15')
  await page
    .getByRole('combobox', { name: 'Scheduled speed limit' })
    .selectOption({ label: '1 MB/s' })
  await page.reload()
  await expect(page.getByRole('cell', { name: '~/Games/Indie' })).toBeVisible()
  await expect(page.locator('#pref-concurrent output')).toHaveText('2')
  await expect(page.getByLabel('Start', { exact: true })).toHaveValue('22:30')
  await expect(page.getByLabel('End', { exact: true })).toHaveValue('02:15')
  await expect(
    page.getByRole('combobox', { name: 'Scheduled speed limit' })
  ).toHaveValue('1000000')
  await expect(
    page.getByRole('combobox', { name: 'Speed limit', exact: true })
  ).toHaveValue('10000000')
  await page.getByRole('button', { name: 'Reset Epic Games folder' }).click()
  await expect(page.getByRole('cell', { name: '~/Games/Indie' })).toHaveCount(0)
})

test('native language preferences keep their locale and 125% setup fits a 720p window', async ({
  page
}) => {
  await page.setViewportSize({ width: 1280, height: 720 })
  await page.goto('/?demo=none#/settings/general')
  const language = page.getByRole('combobox', { name: 'Language' })
  await language.selectOption('pt_BR')
  await page.reload()
  await expect(language).toHaveValue('pt_BR')
  await expect(page.locator('html')).toHaveAttribute('lang', 'en')
  await page.getByRole('link', { name: 'Appearance' }).click()
  await page
    .getByRole('combobox', { name: 'UI scale' })
    .selectOption({ label: '125%' })
  await expect(page.locator('.ember-main')).toBeVisible()
  expect(
    await page
      .locator('.ember-main')
      .evaluate((node) => node.scrollWidth - node.clientWidth)
  ).toBe(0)
  for (let step = 1; step <= 4; step++) {
    await page.goto('/?demo=none&onboarding=1#/?step=' + step)
    const setup = page.locator('.ember-welcome')
    await expect(setup).toHaveAttribute('data-step', String(step))
    await expect(
      setup.getByRole('img', { name: `Step ${step} of 4` })
    ).toBeInViewport()
    expect(
      await setup.evaluate((node) => node.getBoundingClientRect().height)
    ).toBeLessThanOrEqual(720)
  }
})

test('offline account actions, loading, retry and empty storage', async ({
  page
}) => {
  await page.goto('/?demo=none&state=offline#/settings/integrations')
  await expect(
    page
      .getByRole('article', { name: 'Steam' })
      .getByRole('button', { name: 'Connect' })
  ).toBeDisabled()
  await page.goto('/?demo=none&state=loading#/settings/integrations')
  await expect(
    page.getByRole('status', { name: 'Loading settings' })
  ).toBeVisible()
  await page.goto('/?demo=none&state=error#/settings/integrations')
  await page.getByRole('button', { name: 'Retry' }).click()
  await expect(page.getByRole('article', { name: 'Steam' })).toBeVisible()
  await page.goto('/?demo=none&state=empty#/settings/storage?focus=usage')
  await expect(page.locator('#pref-usage')).toBeFocused()
  await expect(page.getByText('No installed games found.')).toBeVisible()
  await page.getByRole('button', { name: 'Clean up' }).click()
  await expect(page.getByRole('dialog')).toContainText('Unfinished download')
  await page.keyboard.press('Escape')
  await expect(page.getByRole('button', { name: 'Clean up' })).toBeFocused()
})

test('all seven settings sections fit a compact window', async ({ page }) => {
  await page.setViewportSize({ width: 800, height: 600 })
  await page.goto('/?demo=all#/settings/general')
  for (const name of [
    'General',
    'Appearance',
    'Downloads',
    'Storage',
    'Integrations',
    'Advanced',
    'About'
  ]) {
    await page
      .getByRole('navigation', { name: 'Settings' })
      .getByRole('link', { name })
      .click()
    await expect(page.locator('.pref-pane h2')).toHaveText(name)
    await expect(
      page.locator('.pref-pane .pref-group, .pref-pane .pref-account').first()
    ).toBeVisible()
    expect(
      await page
        .locator('.ember-main')
        .evaluate((node) => node.scrollWidth - node.clientWidth)
    ).toBe(0)
  }
})
