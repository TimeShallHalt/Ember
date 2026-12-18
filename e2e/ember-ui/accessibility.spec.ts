import { expect, test, type Page, type TestInfo } from '@playwright/test'

declare const axe: typeof import('axe-core')

test.use({
  viewport: { width: 1440, height: 960 },
  contextOptions: { reducedMotion: 'reduce' }
})
test.beforeEach(async ({ page }) => {
  // Load before the app boots. The production content policy stays in force.
  await page.addInitScript({ path: require.resolve('axe-core/axe.min.js') })
})

async function audit(page: Page, info: TestInfo) {
  const report = await page.evaluate(async () => {
    await document.fonts.ready
    const result = await axe.run({
      runOnly: {
        type: 'tag',
        values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']
      }
    })
    function findings(rules: typeof result.violations) {
      return rules.map(({ id, nodes }) => ({
        id,
        elements: nodes.map(({ target, failureSummary }) => ({
          target,
          failureSummary
        }))
      }))
    }
    return {
      passes: result.passes.map((rule) => rule.id),
      incomplete: findings(result.incomplete),
      violations: findings(result.violations)
    }
  })
  // Background images and composited artwork require a separate visual review.
  if (report.incomplete.length)
    await info.attach('manual checks', {
      body: JSON.stringify(report.incomplete, null, 2),
      contentType: 'application/json'
    })
  expect(report.passes.length).toBeGreaterThan(0)
  expect(report.violations).toEqual([])
}

const screens = [
  ['Welcome', 'none&onboarding=1#/', '.ember-welcome[data-step="1"]'],
  [
    'Connect accounts',
    'none&onboarding=1#/?step=2',
    '.ember-welcome[data-step="2"]'
  ],
  [
    'Find installed games',
    'none&onboarding=1#/?step=3',
    '.ember-welcome[data-step="3"]'
  ],
  [
    'Theme chooser',
    'none&onboarding=1#/?step=4',
    '.ember-welcome[data-step="4"]'
  ],
  ['Home', 'all#/', '.emb-hero'],
  ['Disconnected home', 'none#/', '.emb-store__connect'],
  ['Store', 'all#/store/gog', '.emb-hero'],
  ['Library', 'all#/library', '.library-grid [role=listitem]'],
  ['Downloads', 'all#/downloads', '.download-identity'],
  ['Search', 'all#/search?q=Hades', '.eb-results [role=listitem]'],
  ...['overview', 'dlc', 'achievements', 'activity', 'settings'].map((tab) => [
    'Detail ' + tab,
    'all#/store/epic/1145350?tab=' + tab,
    '#emb-detail-panel'
  ]),
  ...[
    'general',
    'appearance',
    'downloads',
    'storage',
    'integrations',
    'advanced',
    'about'
  ].map((tab) => [
    'Settings ' + tab,
    'all#/settings/' + tab,
    '.pref-pane [id^=pref-]'
  ])
]

for (const [screen, path, ready] of screens) {
  test('WCAG 2.1 A and AA · ' + screen, async ({ page }, info) => {
    await page.goto('/?demo=' + path)
    await page.locator(ready).first().waitFor()
    await audit(page, info)
  })
}

test('WCAG 2.1 A and AA · Library list', async ({ page }, info) => {
  await page.goto('/?demo=all#/library')
  await page.getByRole('radio', { name: 'List', exact: true }).click()
  await page.getByRole('button', { name: /^Playtime/ }).waitFor()
  await audit(page, info)
})

test('WCAG 2.1 A and AA · Account switcher', async ({ page }, info) => {
  await page.goto('/?demo=all#/')
  await page.getByRole('button', { name: 'Account switcher' }).click()
  await page.getByRole('dialog', { name: 'Accounts', exact: true }).waitFor()
  await audit(page, info)
})

test('WCAG 2.1 A and AA · Command palette', async ({ page }, info) => {
  await page.goto('/?demo=all#/')
  await page.getByRole('navigation', { name: 'Main' }).waitFor()
  await page.keyboard.press('Control+k')
  const palette = page.getByRole('dialog', { name: 'Command palette' })
  await palette.getByRole('combobox').fill('a')
  await palette.getByRole('option', { name: /Hades II/ }).waitFor()
  await audit(page, info)
})
