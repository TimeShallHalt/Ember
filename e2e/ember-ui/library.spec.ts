import { expect, test } from '@playwright/test'

test.use({ reducedMotion: 'reduce' })

test('combines search, install state and provider, then clears an empty result', async ({
  page
}) => {
  await page.goto('/?demo=all#/library')
  const search = page.getByRole('searchbox', { name: 'Search library' })
  const games = page.getByRole('list', { name: 'Games' })
  await search.fill('hades')
  await expect(games.getByRole('listitem')).toHaveCount(2)
  await page.getByRole('button', { name: 'Installed', exact: true }).click()
  await expect(search).toHaveValue('hades')
  await expect(games.getByRole('listitem')).toHaveCount(1)
  await expect(games.getByRole('link', { name: /^Hades II,/ })).toBeVisible()
  await page
    .getByRole('combobox', { name: 'Filter by provider' })
    .selectOption('gog')
  await expect(page.getByText('No games match these filters.')).toBeVisible()
  await page.getByRole('button', { name: 'Clear filters' }).click()
  await expect(search).toHaveValue('')
  await expect(
    page.getByRole('combobox', { name: 'Filter by provider' })
  ).toHaveValue('')
  await expect(games.getByRole('link', { name: /^Control,/ })).toBeVisible()
})

test('persists list view and sorts by numeric columns without modifying games', async ({
  page
}) => {
  await page.goto('/?demo=all#/library')
  await page.getByRole('radio', { name: 'List', exact: true }).click()
  const list = page.getByRole('list', { name: 'Games' })
  const byPlaytime = page.getByRole('button', { name: /^Playtime/ })
  await byPlaytime.click()
  const first = list.getByRole('listitem').first()
  await expect(first).toContainText('Stardew Valley')
  await byPlaytime.click()
  await expect(first).not.toContainText('Stardew Valley')
  await page.reload()
  await expect(
    page.getByRole('radio', { name: 'List', exact: true })
  ).toBeChecked()
  await expect(first).toContainText('A Short Hike')
  await first.getByRole('link').press('ArrowDown')
  await expect(
    list.getByRole('listitem').nth(1).getByRole('link')
  ).toBeFocused()
})

test('windows ten thousand games and follows keyboard jumps to the final partial row', async ({
  page
}) => {
  await page.setViewportSize({ width: 1680, height: 900 })
  await page.goto('/?demo=large#/library')
  const list = page.getByRole('list', { name: 'Games' })
  const first = list.locator('[aria-posinset="1"] a')
  const last = list.locator('[aria-posinset="10000"] a')
  await expect(list.getByRole('listitem').first()).toHaveAttribute(
    'aria-setsize',
    '10000'
  )
  await first.press('ArrowDown')
  await expect(list.locator('[aria-posinset="7"] a')).toBeFocused()
  await page.keyboard.press('End')
  await expect(last).toBeFocused()
  await expect(last).toBeInViewport()
  await expect(first).toHaveCount(0)
  expect(await list.getByRole('listitem').count()).toBeLessThan(60)
  await page.keyboard.press('Home')
  await expect(first).toBeFocused()
  await expect(first).toBeInViewport()
})

test('manages queue order and transfer controls without opening the selected game', async ({
  page
}) => {
  await page.goto('/?demo=all#/downloads')
  const detail = page.getByRole('article', { name: 'Ghost of Tsushima' })
  await expect(detail.getByRole('progressbar')).toHaveAttribute(
    'aria-valuenow',
    '42'
  )
  await detail
    .getByRole('button', { name: 'Pause', exact: true })
    .press('Enter')
  await expect(
    detail.getByRole('button', { name: 'Resume', exact: true })
  ).toBeFocused()
  await expect(detail.getByRole('status')).toContainText('Paused')
  const queue = page.getByRole('list', { name: 'Downloads' })
  const queued = queue.getByRole('group', { name: 'Hades', exact: true })
  await queued.hover()
  await queued.getByRole('button', { name: 'Move to top' }).click()
  await expect(queue.getByRole('listitem').first()).toContainText('Hades')
  await page.getByRole('button', { name: 'Pause all' }).click()
  await expect(page.getByRole('button', { name: 'Pause all' })).toBeDisabled()
  await expect(
    queued.getByRole('button', { name: /Hades, Paused/ })
  ).toBeVisible()
  await page
    .getByRole('combobox', { name: 'Speed limit' })
    .selectOption('5000000')
  await expect(page.getByRole('combobox', { name: 'Speed limit' })).toHaveValue(
    '5000000'
  )
  await page
    .getByRole('button', { name: 'Increase concurrent downloads' })
    .click()
  await expect(page.getByText('2 at once')).toBeVisible()
})

test('narrow downloads push details to a route and provide a keyboard return', async ({
  page
}) => {
  await page.setViewportSize({ width: 1024, height: 768 })
  await page.goto('/?demo=all#/downloads')
  await expect(page.getByRole('article')).toHaveCount(0)
  const game = page.getByRole('button', { name: /^Tomb Raider, Failed/ })
  await game.press('Enter')
  await expect(page).toHaveURL(/#\/downloads\/.+/)
  await expect(page.getByRole('alert')).toContainText('Install failed.')
  await expect(
    page.getByRole('button', { name: 'Retry', exact: true })
  ).toBeVisible()
  await expect(
    page.getByRole('button', { name: 'Back to queue' })
  ).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(game).toBeFocused()
})

test('resumes a partial transfer without restarting and honors demo speed changes', async ({
  page
}) => {
  await page.goto('/?demo=all#/downloads/demo-1086940')
  const detail = page.getByRole('article')
  const ring = detail.getByRole('progressbar')
  const limit = page.getByRole('combobox', { name: 'Speed limit' })
  await expect(ring).toHaveAttribute('aria-valuenow', '68')
  await limit.selectOption('1000000')
  await detail.getByRole('button', { name: 'Resume' }).click()
  await expect(detail.getByText('1 MB/s')).toBeVisible()
  await expect
    .poll(async () => Number(await ring.getAttribute('aria-valuenow')))
    .toBeGreaterThan(68)
  await detail.getByRole('button', { name: 'Pause' }).click()
  await expect(detail.getByRole('status')).toContainText('Paused')
  await limit.selectOption('0')
  await detail.getByRole('button', { name: 'Resume' }).click()
  await expect(detail.getByRole('status')).toContainText('Complete', {
    timeout: 8000
  })
  await expect(ring).toHaveAttribute('aria-valuenow', '100')
  await detail.getByRole('button', { name: 'Open folder' }).click()
  await expect(
    page.getByText('Folders are available in the desktop app.')
  ).toBeVisible()
})

test('adds and removes a local game without connecting a store', async ({
  page
}) => {
  await page.goto('/?demo=none#/library')
  await expect(
    page.getByRole('button', { name: 'Connect an account' })
  ).toBeVisible()
  await page.getByRole('button', { name: 'Add game' }).click()
  const copy = page.getByRole('link', { name: /local copy/ })
  await expect(copy).toBeVisible()
  await copy.click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Remove from library' }).click()
  const confirmation = page.getByRole('dialog', {
    name: /Remove .* from your library/
  })
  await expect(confirmation).toContainText(
    'Your game files will stay on this device.'
  )
  await confirmation
    .getByRole('button', { name: 'Remove', exact: true })
    .click()
  await expect(copy).toHaveCount(0)
  await expect(
    page.getByRole('link', { name: /^Stardew Valley,/ })
  ).toBeVisible()
})
