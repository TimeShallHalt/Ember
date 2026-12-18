import { expect, test } from '@playwright/test'

const localPage = '/?demo=all#/store/local/413150'
const settings = '/?demo=all#/settings/integrations?focus=localMetadata'

test('local lookup preference survives setup, reload and settings changes', async ({
  page
}) => {
  await page.goto('/?demo=none&onboarding=1#/?step=3')
  const lookup = page.getByRole('switch', { name: 'Look up local game info' })
  await expect(lookup).toBeChecked()
  await lookup.press('Space')
  await expect(lookup).not.toBeChecked()
  await page.goto(settings)
  await expect(lookup).not.toBeChecked()
  await lookup.click()
  await page.reload()
  await expect(lookup).toBeChecked()
})

test('local details show Linux and DRM evidence without contacting external services', async ({
  page,
  baseURL
}) => {
  const outside = new Set<string>()
  await page.route(/^https?:\/\//, async (route) => {
    const url = new URL(route.request().url())
    if (url.origin === new URL(baseURL!).origin) return route.continue()
    outside.add(url.origin)
    return route.abort()
  })
  await page.goto(localPage)
  const info = page.getByRole('region', { name: 'Game information' })
  await expect(info).toContainText('Linux compatibility')
  await expect(info).toContainText('Native Linux')
  await expect(info).toContainText('DRM')
  await expect(info).toContainText('Unknown')
  await expect(info).toContainText('Steam edition')
  await info.getByRole('button', { name: 'IGN' }).click()
  await expect(
    page.getByText('Source links open in the desktop app.')
  ).toBeVisible()
  await expect(
    page.getByRole('button', { name: 'Play', exact: true })
  ).toBeVisible()
  await page.goto('/?demo=all#/store/epic/1145350')
  await expect(page.getByRole('heading', { name: 'Hades II' })).toBeVisible()
  await expect(info).toHaveCount(0)
  expect([...outside]).toEqual([])
})

test('manual matching only updates catalog data and can be undone', async ({
  page
}) => {
  await page.goto(localPage)
  const info = page.getByRole('region', { name: 'Game information' })
  const edit = info.getByRole('button', { name: 'Change match' })
  const dialog = page.getByRole('dialog', { name: 'Match local game' })
  const query = dialog.getByRole('searchbox', { name: 'Game title' })
  await edit.press('Enter')
  await query.fill('not in the local preview')
  await query.press('Enter')
  await expect(dialog.getByRole('status')).toContainText('No matches found')
  await query.fill('Black Myth')
  await query.press('Enter')
  await dialog
    .getByRole('button', { name: 'Use Black Myth: Wukong from Steam' })
    .press('Enter')
  await expect(dialog).toHaveCount(0)
  await expect(info).toContainText('Matched manually to Black Myth: Wukong')
  await expect(info).toContainText('Reported')
  await expect(info).toContainText('Denuvo')
  await expect(info).not.toContainText('Native Linux')
  await expect(
    page.getByText(/Carry the staff of the Destined One/)
  ).toBeVisible()
  await expect(
    page.getByRole('heading', { name: 'Stardew Valley' })
  ).toBeVisible()
  await expect(
    page.getByRole('button', { name: 'Play', exact: true })
  ).toBeVisible()
  await edit.click()
  await dialog.getByRole('button', { name: 'Remove match' }).click()
  await expect(info).toContainText('Match removed')
  await expect(info).not.toContainText('Denuvo')
  await expect(
    page.getByText(/Carry the staff of the Destined One/)
  ).toHaveCount(0)
  await info.getByRole('button', { name: 'Refresh game info' }).click()
  await expect(info).toContainText('Matched automatically to Stardew Valley')
  await expect(info).toContainText('Native Linux')
  await expect(page.getByText(/Turn an overgrown field/)).toBeVisible()
})

test('selecting a GOG edition keeps its disclosure separate from Steam', async ({
  page
}) => {
  await page.goto(localPage)
  const info = page.getByRole('region', { name: 'Game information' })
  await info.getByRole('button', { name: 'Change match' }).click()
  const dialog = page.getByRole('dialog', { name: 'Match local game' })
  await dialog.getByRole('searchbox', { name: 'Game title' }).press('Enter')
  await expect(
    dialog.getByRole('button', { name: 'Use Stardew Valley from Steam' })
  ).toBeVisible()
  await dialog
    .getByRole('button', { name: 'Use Stardew Valley from GOG' })
    .click()
  await expect(info).toContainText('GOG edition')
  await expect(info).toContainText('DRM-free')
  await expect(info.getByRole('button', { name: 'ProtonDB' })).toHaveCount(0)
  await expect(info).not.toContainText('Steam Deck')
})

test('opting out keeps cached metadata but skips auto-matching a new import', async ({
  page
}) => {
  await page.goto(settings)
  const lookup = page.getByRole('switch', { name: 'Look up local game info' })
  await lookup.click()
  await expect(lookup).not.toBeChecked()
  await page.goto(localPage)
  const info = page.getByRole('region', { name: 'Game information' })
  await expect(info).toContainText('Online game info is off.')
  await expect(info).toContainText('Native Linux')
  await page.goto('/?demo=none#/library')
  await page.getByRole('button', { name: 'Add game' }).click()
  await page.getByRole('link', { name: /local copy/ }).click()
  await expect(info).toContainText('Online game info is off.')
  await expect(info).not.toContainText('Native Linux')
  await expect(
    info.getByRole('button', { name: 'Find a match' })
  ).toBeDisabled()
  await expect(
    info.getByRole('button', { name: 'Refresh game info' })
  ).toBeDisabled()
  await info.getByRole('link', { name: 'Manage settings' }).click()
  await lookup.click()
  await expect(lookup).toBeChecked()
  await page.goBack()
  await expect(info).toContainText('Matched automatically to Stardew Valley')
  await expect(info).toContainText('Native Linux')
})

test('offline local details keep cached ProtonDB reports and prevent online refresh', async ({
  page
}) => {
  await page.goto('/?demo=all&state=offline#/store/local/653530')
  const info = page.getByRole('region', { name: 'Game information' })
  await expect(info).toContainText('Offline.')
  await expect(info).toContainText('ProtonDB Gold')
  await expect(info).toContainText('53 reports')
  await expect(
    info.getByRole('button', { name: 'Refresh game info' })
  ).toBeDisabled()
  await expect(info.getByRole('button', { name: 'ProtonDB' })).toBeDisabled()
})
