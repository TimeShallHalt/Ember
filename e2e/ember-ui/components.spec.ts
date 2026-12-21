import { expect, test } from '@playwright/test'

test.use({ reducedMotion: 'reduce' })

test('Space runs the card action without navigation, and Steam hides unsupported operations', async ({
  page
}) => {
  await page.goto('/?demo=all#/library')
  const card = page.getByRole('link', {
    name: /^Elden Ring, Steam, Installed/
  })
  await card.press('Shift+F10')
  const menu = page.getByRole('menu')
  await expect(menu.getByRole('menuitem', { name: 'Play' })).toBeFocused()
  await expect(
    menu.getByRole('menuitem', { name: /install|update/i })
  ).toHaveCount(0)
  await page.keyboard.press('Escape')
  await expect(card).toBeFocused()
  await page.keyboard.press('Space')
  const row = page.getByRole('article').filter({ has: card })
  await expect(row.locator('.e-install')).toHaveAttribute(
    'data-state',
    'running'
  )
  await expect(page).toHaveURL(/#\/library$/)
})

test('shelves preserve keyboard navigation between different card widths', async ({
  page
}) => {
  await page.goto('/?demo=all#/')
  const history = page.getByRole('region', { name: 'Continue playing' })
  const games = history.getByRole('link')
  await games.first().focus()
  await page.keyboard.press('ArrowRight')
  await expect(games.nth(1)).toBeFocused()
  await page.keyboard.press('ArrowLeft')
  await expect(games.first()).toBeFocused()
  await page.keyboard.press('ArrowDown')
  const deals = page.getByRole('region', { name: 'Deals' })
  await expect(deals.getByRole('link').first()).toBeFocused()
  await page.keyboard.press('End')
  await expect(deals.getByRole('link').last()).toBeFocused()
  await expect(deals.getByRole('link').last()).toBeInViewport()
  await page.keyboard.press('Home')
  await page.keyboard.press('ArrowUp')
  await expect(games.first()).toBeFocused()
})

test('keyboard menu and uninstall dialog contain and restore focus', async ({
  page
}) => {
  await page.goto('/?demo=all#/library')
  const card = page.getByRole('link', {
    name: /^Hades II, Epic Games, Installed/
  })
  await card.press('Shift+F10')
  const menu = page.getByRole('menu')
  await expect(menu.getByRole('menuitem', { name: 'Play' })).toBeFocused()
  await page.keyboard.press('ArrowUp')
  await expect(menu.getByRole('menuitem', { name: 'Uninstall' })).toBeFocused()
  await page.keyboard.press('Enter')
  const dialog = page.getByRole('dialog', { name: 'Uninstall Hades II?' })
  const close = dialog.getByRole('button', { name: 'Close' })
  await expect(close).toBeFocused()
  await page.keyboard.press('Shift+Tab')
  await expect(dialog.getByRole('button', { name: 'Uninstall' })).toBeFocused()
  await page.keyboard.press('Tab')
  await expect(close).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(dialog).toHaveCount(0)
  await expect(card).toBeFocused()
})

test('collection names respect library routes and persist across reload', async ({
  page
}) => {
  await page.goto('/?demo=all#/library')
  const card = page.getByRole('link', {
    name: /^Hades II, Epic Games, Installed/
  })
  await card.click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Add to collection' }).click()
  const dialog = page.getByRole('dialog')
  await dialog.getByRole('combobox').selectOption({ label: 'New collection' })
  const input = dialog.getByRole('textbox')
  const submit = dialog.getByRole('button', { name: 'Create and add' })
  await input.fill('Installed')
  await expect(submit).toBeDisabled()
  await input.fill('Weekend picks')
  await input.press('Enter')
  const collection = page.getByRole('link', { name: 'Weekend picks' })
  await collection.click()
  await page.reload()
  await expect(card).toBeVisible()
  await expect(
    page.getByRole('list', { name: 'Games' }).getByRole('listitem')
  ).toHaveCount(1)
})

test('install, pause, resume and cancel retain keyboard focus', async ({
  page
}) => {
  await page.goto('/?demo=clean#/store/epic/1903340')
  const group = page.locator('.e-install--lg')
  const primary = group.locator('.e-install__primary')
  await expect(primary).toHaveText('Install')
  await primary.press('Enter')
  await expect(group).toHaveAttribute('data-state', 'downloading')
  await expect(primary).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(primary).toHaveText('Resume')
  await page.keyboard.press('Enter')
  await expect(group).toHaveAttribute('data-state', 'downloading')
  await page.keyboard.press('Tab')
  await expect(
    group.getByRole('button', { name: 'Cancel download' })
  ).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(primary).toHaveText('Install')
  await expect(primary).toBeFocused()
})

test('store actions and detail tabs support keyboard activation', async ({
  page
}) => {
  await page.goto('/?demo=all#/store/gog/1091500')
  const wishlist = page.getByRole('button', { name: 'Add to wishlist' })
  await wishlist.press('Space')
  await expect(
    page.getByRole('button', { name: 'On wishlist' })
  ).toHaveAttribute('aria-pressed', 'true')
  const overview = page.getByRole('tab', { name: 'Overview' })
  await overview.press('ArrowRight')
  const dlc = page.getByRole('tab', { name: 'DLC' })
  await expect(dlc).toBeFocused()
  await expect(dlc).toHaveAttribute('aria-selected', 'true')
  await page.keyboard.press('Home')
  await expect(overview).toBeFocused()
})

test('game edits persist across reload and can be reset', async ({ page }) => {
  await page.goto('/?demo=all#/library')
  const original = page.getByRole('link', {
    name: /^Hades II, Epic Games, Installed/
  })
  await original.click({ button: 'right' })
  const edit = page.getByRole('menuitem', { name: 'Edit game info' })
  await edit.click()
  const dialog = page.getByRole('dialog')
  await dialog.getByLabel('Title').fill('Hades Custom')
  await dialog.getByLabel('Cover (3:4)').fill('http://example.com/cover.png')
  const save = dialog.getByRole('button', { name: 'Save' })
  await save.click()
  await expect(dialog.getByRole('alert')).toContainText('HTTPS')
  await dialog.getByLabel('Cover (3:4)').fill('https://example.com/cover.png')
  await save.click()
  const renamed = page.getByRole('link', { name: /^Hades Custom, Epic Games/ })
  await expect(renamed).toBeVisible()
  await page.reload()
  await renamed.click({ button: 'right' })
  await edit.click()
  await expect(dialog.getByLabel('Cover (3:4)')).toHaveValue(
    'https://example.com/cover.png'
  )
  await dialog.getByRole('button', { name: 'Restore defaults' }).click()
  await expect(original).toBeVisible()
})
