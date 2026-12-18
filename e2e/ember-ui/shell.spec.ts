import { expect, test, type Page } from '@playwright/test'

test.use({ contextOptions: { reducedMotion: 'reduce' } })

test('keyboard palette routes, searches, restores focus and respects history', async ({
  page
}) => {
  await page.goto('/?demo=all#/')
  const trigger = page.getByRole('button', {
    name: 'Search games, actions and settings'
  })
  await trigger.focus()
  const palette = page.getByRole('dialog', { name: 'Command palette' })
  const input = palette.getByRole('combobox')
  await expect(input).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(trigger).toBeFocused()
  await page.keyboard.press('Control+k')
  await input.fill('hades')
  const first = palette.getByRole('option', { name: /Hades II/ })
  await expect(first).toHaveAttribute('aria-selected', 'true')
  await input.press('ArrowDown')
  await expect(first).toHaveAttribute('aria-selected', 'false')
  await input.press('ArrowUp')
  await input.press('Enter')
  await expect(page).toHaveURL(/#\/store\/epic\/1145350$/)
  await page.keyboard.press('Alt+ArrowLeft')
  await expect(page).toHaveURL(/#\/$/)
  await expect(page.getByRole('button', { name: 'Forward' })).toBeEnabled()
  await page.keyboard.press('Alt+ArrowRight')
  await expect(page).toHaveURL(/#\/store\/epic\/1145350$/)
  await page.keyboard.press('Control+f')
  await input.fill('theme')
  await expect(palette.getByRole('option', { name: /Theme/ })).toHaveAttribute(
    'aria-selected',
    'true'
  )
  await input.press('Enter')
  await expect(page.locator('#pref-theme')).toBeFocused()
  await page.keyboard.press('Control+k')
  await input.fill('Hades')
  await input.press('Control+Enter')
  await expect(page).toHaveURL(/#\/search\?q=Hades$/)
  await expect(page.getByRole('listitem')).toHaveCount(2)
})

test('Enter during debounce selects the latest query and detail tabs preserve scroll', async ({
  page
}) => {
  await page.goto('/?demo=all#/')
  await page.getByRole('navigation', { name: 'Main' }).waitFor()
  await page.keyboard.press('Control+k')
  const input = page.getByRole('dialog').getByRole('combobox')
  await input.fill('Clair')
  await input.fill('Hades II')
  await input.press('Enter')
  await expect(page).toHaveURL(/#\/store\/epic\/1145350$/)
  await page.setViewportSize({ width: 1200, height: 480 })
  const overview = page.getByRole('tab', { name: 'Overview' })
  await overview.focus()
  const main = page.getByRole('main')
  await main.evaluate((container) => (container.scrollTop = 320))
  await overview.press('ArrowRight')
  await expect(page.getByRole('tab', { name: 'DLC' })).toHaveAttribute(
    'aria-selected',
    'true'
  )
  expect(
    await main.evaluate((container) => container.scrollTop)
  ).toBeGreaterThan(0)
})

test('palette hides unsupported shortcuts and starts a supported install', async ({
  page
}) => {
  await page.goto('/?demo=clean#/')
  await page.getByRole('navigation', { name: 'Main' }).waitFor()
  await page.keyboard.press('Control+k')
  const palette = page.getByRole('dialog', { name: 'Command palette' })
  const input = palette.getByRole('combobox')
  await input.fill('Sekiro')
  await expect(palette.getByRole('option', { name: /Sekiro/ })).toBeVisible()
  await expect(palette.getByText('Shift + Enter')).toHaveCount(0)
  await input.fill('Clair Obscur')
  await expect(palette.getByText('Shift + Enter')).toBeVisible()
  await input.press('Shift+Enter')
  await expect(palette).not.toBeVisible()
  await page
    .getByRole('navigation', { name: 'Main' })
    .getByRole('link', { name: 'Downloads' })
    .click()
  await expect(page.getByRole('main')).toContainText('Clair Obscur')
})

test('account popover handles keyboard selection, escape and sign-out cancellation', async ({
  page
}) => {
  await page.goto('/?demo=all#/')
  const toggle = page.getByRole('button', { name: 'Account switcher' })
  const menu = page.getByRole('dialog', { name: 'Accounts', exact: true })
  await toggle.press('Enter')
  await expect(menu.getByRole('button', { name: /Epic Games/ })).toBeFocused()
  await page.keyboard.press('ArrowDown')
  await expect(menu.getByRole('button', { name: /GOG/ })).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(page).toHaveURL(/#\/store\/gog$/)
  await toggle.press('Enter')
  await expect(menu.getByRole('button', { name: /GOG/ })).toHaveAttribute(
    'aria-pressed',
    'true'
  )
  await page.keyboard.press('Escape')
  await expect(toggle).toBeFocused()
  await toggle.press('Enter')
  await menu.getByRole('button', { name: 'Sign out of all' }).press('Enter')
  await expect(
    page.getByRole('button', { name: 'Cancel', exact: true })
  ).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(toggle).toBeFocused()
})

test('compact sidebar expands for collection creation without a mouse', async ({
  page
}) => {
  await page.setViewportSize({ width: 960, height: 720 })
  await page.goto('/?demo=all#/library')
  const nav = page.getByRole('navigation', { name: 'Main' })
  await nav.getByRole('button', { name: 'Expand sidebar' }).press('Enter')
  await nav.getByRole('button', { name: 'New collection' }).press('Enter')
  const name = page.getByRole('textbox', { name: 'Collection name' })
  await expect(name).toBeFocused()
  await name.fill('Evening games')
  await name.press('Enter')
  await expect(page).toHaveURL(/#\/library\/Evening%20games$/)
  await expect(
    nav.getByRole('link', { name: 'Evening games' })
  ).toHaveAttribute('aria-current', 'page')
})

// Hold a standard button for two animation frames, then deliver its release.
async function pad(page: Page, index: number) {
  await page.evaluate(async (button) => {
    const frame = () =>
      new Promise<void>((resolve) => requestAnimationFrame(() => resolve()))
    document.documentElement.dataset.pad = String(button)
    await frame()
    await frame()
    delete document.documentElement.dataset.pad
    await frame()
    await frame()
  }, index)
}

test('standard controller navigates the sidebar, search overlay, settings and history', async ({
  page
}) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'getGamepads', {
      value: () => [
        {
          mapping: 'standard',
          connected: true,
          axes: [0, 0],
          buttons: Array.from({ length: 16 }, (_, i) => ({
            pressed: document.documentElement.dataset.pad === String(i)
          }))
        }
      ]
    })
  })
  await page.goto('/?demo=all#/')
  const nav = page.getByRole('navigation', { name: 'Main' })
  await nav.waitFor()
  await pad(page, 8)
  await expect(nav.getByRole('link', { name: 'Home' })).toBeFocused()
  await pad(page, 8)
  const play = page.locator('main .e-install--lg .e-install__primary')
  await expect(play).toBeFocused()
  await expect(play).toHaveCSS('outline-style', 'solid')
  await pad(page, 0)
  await expect(play).toHaveText('Playing')
  await pad(page, 8)
  await pad(page, 13)
  await expect(nav.getByRole('link', { name: 'Library' })).toBeFocused()
  await pad(page, 0)
  await expect(page).toHaveURL(/#\/library$/)
  await pad(page, 3)
  await expect(
    page.getByRole('dialog', { name: 'Command palette' })
  ).toBeVisible()
  await pad(page, 1)
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await pad(page, 9)
  await expect(page).toHaveURL(/#\/settings\/general$/)
  await pad(page, 4)
  await expect(page).toHaveURL(/#\/library$/)
  await pad(page, 5)
  await expect(page).toHaveURL(/#\/settings\/general$/)
  const language = page.getByRole('combobox', { name: 'Language' })
  await language.focus()
  await pad(page, 15)
  await expect(language).not.toHaveValue('en')
  await pad(page, 14)
  await expect(language).toHaveValue('en')
  await pad(page, 13)
  await expect(language).not.toBeFocused()
})
