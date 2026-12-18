import { test, expect } from '@playwright/test'

test('keyboard-only search, install, play, exit and uninstall', async ({
  page
}) => {
  test.setTimeout(45000)
  const errors: string[] = []
  page.on('pageerror', (error) => errors.push(error.message))
  await page.goto('/?demo=clean#/')
  await page.getByRole('navigation', { name: 'Main' }).waitFor()
  const key = async (value: string) => page.keyboard.press(value)
  await key('Control+k')
  await page.keyboard.type('Clair Obscur')
  const option = page.getByRole('option', { name: /Clair Obscur/ })
  await expect(option).toHaveAttribute('aria-selected', 'true')
  await key('Enter')
  const group = page.locator('.e-install--lg')
  const primary = group.locator('.e-install__primary')
  await expect(primary).toHaveText('Install')
  for (
    let i = 0;
    i < 40 && !(await primary.evaluate((el) => el.matches(':focus')));
    i++
  ) {
    await key('Tab')
    if (await page.getByRole('dialog', { name: 'Command palette' }).isVisible())
      await key('Escape')
  }
  await expect(primary).toBeFocused()
  await key('Enter')
  await expect(group).toHaveAttribute('data-state', 'downloading')
  await expect(primary).toHaveText('Play', { timeout: 12000 })
  await expect(primary).toBeFocused()
  await key('Enter')
  await expect(primary).toHaveText('Playing')
  await expect(primary).toHaveText('Play', { timeout: 10000 })
  await key('Tab')
  await expect(
    page.getByRole('button', { name: /More actions for Clair/ })
  ).toBeFocused()
  await key('Enter')
  await key('End')
  await expect(page.getByRole('menuitem', { name: 'Uninstall' })).toBeFocused()
  await key('Enter')
  const confirm = page.getByRole('dialog', { name: /Uninstall Clair/ })
  await expect(confirm).toBeVisible()
  await key('Shift+Tab')
  await expect(confirm.getByRole('button', { name: 'Uninstall' })).toBeFocused()
  await key('Enter')
  await expect(primary).toHaveText('Install')
  expect(errors).toEqual([])
})
