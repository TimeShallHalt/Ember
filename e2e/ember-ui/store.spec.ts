import { expect, test } from '@playwright/test'

test.use({ contextOptions: { reducedMotion: 'reduce' } })

test('featured games use keyboard navigation without automatic movement under reduced motion', async ({
  page
}) => {
  await page.goto('/?demo=all#/')
  const hero = page.getByRole('region', { name: 'Featured games' })
  await expect(hero).toBeVisible()
  await expect(
    hero.getByRole('button', { name: 'Pause slideshow' })
  ).toHaveCount(0)
  await hero.getByRole('link', { name: 'View Hades II' }).press('ArrowRight')
  await expect(
    hero.getByRole('link', { name: 'View Cyberpunk 2077' })
  ).toBeFocused()
  await expect(
    hero.getByRole('button', { name: 'Add to wishlist' })
  ).toBeVisible()
  await page.keyboard.press('ArrowLeft')
  await page.keyboard.press('Enter')
  await expect(page).toHaveURL(/#\/store\/epic\/1145350$/)
  await expect(page.getByRole('tab', { name: 'Settings' })).toBeVisible()
})

test('a connected store supplies its own shelves and an owned-game count', async ({
  page
}) => {
  await page.goto('/?demo=none#/')
  await expect(
    page.getByRole('heading', {
      name: 'Connect an account to see your library'
    })
  ).toBeVisible()
  await page.getByRole('button', { name: 'Epic Games', exact: true }).click()
  const stores = page.getByRole('region', { name: 'Your stores' })
  await expect(stores.getByRole('link')).toHaveCount(1)
  await stores
    .getByRole('link', { name: /Epic Games.*games owned.*Browse/ })
    .click()
  await expect(page).toHaveURL(/#\/store\/epic$/)
  await expect(
    page.getByRole('region', { name: 'From your library' })
  ).toBeVisible()
  await page.getByRole('link', { name: 'View library' }).click()
  await expect(page).toHaveURL(/#\/library\?provider=epic$/)
})

test('lightbox wraps at both ends and returns focus to its thumbnail', async ({
  page
}) => {
  await page.goto('/?demo=all#/store/epic/1145350')
  const thumb = page.getByRole('button', { name: 'Open screenshot 1' })
  await thumb.press('Enter')
  const viewer = page.getByRole('dialog', { name: 'Hades II media viewer' })
  await expect(viewer).toBeVisible()
  await page.keyboard.press('Shift+Tab')
  await expect(
    viewer.getByRole('button', { name: 'Open screenshot 6' })
  ).toBeFocused()
  await page.keyboard.press('Tab')
  await expect(
    viewer.getByRole('button', { name: 'Close media viewer' })
  ).toBeFocused()
  await expect(viewer.getByText('1 / 6')).toBeVisible()
  await page.keyboard.press('ArrowLeft')
  await expect(viewer.getByText('6 / 6')).toBeVisible()
  await page.keyboard.press('ArrowRight')
  await expect(viewer.getByText('1 / 6')).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(viewer).toHaveCount(0)
  await expect(thumb).toBeFocused()
})

test('overview expands its description, changes platform and links to achievements', async ({
  page
}) => {
  await page.goto('/?demo=all#/store/epic/1145350')
  await page.getByRole('button', { name: 'Show more' }).click()
  await expect(page.getByRole('button', { name: 'Show less' })).toHaveAttribute(
    'aria-expanded',
    'true'
  )
  await page.getByRole('radio', { name: 'Windows' }).press('ArrowRight')
  const table = page.getByRole('table', { name: 'Linux system requirements' })
  await expect(table).toBeVisible()
  await expect(table.getByText('Recommended', { exact: true })).toBeVisible()
  await page.getByRole('button', { name: 'View all achievements' }).click()
  await expect(page.getByRole('tab', { name: 'Achievements' })).toHaveAttribute(
    'aria-selected',
    'true'
  )
  await expect(
    page.getByRole('tabpanel').getByRole('progressbar')
  ).toBeVisible()
  await page.getByRole('tab', { name: 'Activity' }).click()
  await expect(page.getByRole('table', { name: 'Play sessions' })).toBeVisible()
})

test('launch overrides validate environment names, persist on blur and reset', async ({
  page
}) => {
  await page.goto('/?demo=all#/store/epic/1145350?tab=settings')
  const env = page.getByLabel('Environment variables', { exact: true })
  await env.fill('1INVALID=2')
  await env.press('Tab')
  await expect(env).toHaveAttribute('aria-invalid', 'true')
  await env.fill('SAMPLE=value=3')
  await env.press('Tab')
  await expect(env).toHaveAttribute('aria-invalid', 'false')
  const args = page.getByLabel('Launch arguments', { exact: true })
  await args.fill('--windowed')
  await args.press('Tab')
  await page.getByRole('tab', { name: 'DLC' }).click()
  await expect(page.getByText('Hades II Original Soundtrack')).toBeVisible()
  await page.getByRole('tab', { name: 'Settings' }).click()
  await expect(env).toHaveValue('SAMPLE=value=3')
  await expect(args).toHaveValue('--windowed')
  await page
    .getByRole('button', { name: 'Reset Launch arguments to default' })
    .click()
  await expect(args).toHaveValue('')
})

test('store errors retry in place, offline pages keep cached media', async ({
  page
}) => {
  await page.goto('/?demo=all&state=error#/store/gog/1091500')
  await page.getByRole('button', { name: 'Retry' }).click()
  await expect(
    page.getByRole('button', { name: 'Add to wishlist' })
  ).toBeVisible()
  await expect(page.getByRole('tab', { name: 'Settings' })).toHaveCount(0)
  await page.goto('/?demo=all&state=offline#/store/gog/1091500')
  await expect(
    page.getByText("You're offline. Showing cached library.")
  ).toBeVisible()
  await expect(
    page.getByRole('button', { name: 'Open screenshot 1' })
  ).toBeVisible()
})

test('direct game links invite the missing account and stay on the selected title', async ({
  page
}) => {
  await page.goto('/?demo=none#/store/epic/1145350')
  await expect(
    page.getByRole('heading', {
      name: 'Connect an account to see your library'
    })
  ).toBeVisible()
  await page.getByRole('button', { name: 'Epic Games', exact: true }).click()
  await expect(
    page.getByRole('heading', { name: 'Hades II', exact: true })
  ).toBeVisible()
  await expect(page.getByRole('tab', { name: 'Overview' })).toHaveAttribute(
    'aria-selected',
    'true'
  )
})
