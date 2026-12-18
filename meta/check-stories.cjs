/** Run after pnpm build-storybook. Test the published bundle, including portals and story play functions. */
const assert = require('node:assert/strict')
const fs = require('node:fs/promises')
const path = require('node:path')
const { chromium } = require('@playwright/test')

const outDir = path.resolve(__dirname, '../storybook-static')
const requiredStates = [
  'unavailable',
  'not-owned',
  'owned',
  'queued',
  'preparing',
  'downloading',
  'verifying',
  'installing',
  'installed',
  'update-available',
  'updating',
  'running',
  'error',
  'paused'
]

// Use the browser to resolve CSS variables and color-mix() to sRGB.
async function checkContrast(page) {
  const ratios = await page
    .locator('.e-button--primary')
    .first()
    .evaluate((button) => {
      const root = document.documentElement
      const canvas = document.createElement('canvas')
      canvas.width = canvas.height = 1
      const ctx = canvas.getContext('2d', { willReadFrequently: true })
      function luminance(color) {
        ctx.fillStyle = color
        ctx.fillRect(0, 0, 1, 1)
        const [r, g, b] = Array.from(
          ctx.getImageData(0, 0, 1, 1).data,
          (channel) => {
            const normalized = channel / 255
            return normalized <= 0.04045
              ? normalized / 12.92
              : ((normalized + 0.055) / 1.055) ** 2.4
          }
        )
        return 0.2126 * r + 0.7152 * g + 0.0722 * b
      }
      const result = []
      for (const theme of ['dark', 'midnight', 'contrast']) {
        root.dataset.theme = theme
        for (const accent of ['ember', 'mint', 'azure', 'magenta', 'amber']) {
          root.dataset.accent = accent
          for (const variant of ['', '-hover', '-press']) {
            button.style.backgroundColor = variant
              ? 'var(--accent' + variant + ')'
              : ''
            const styles = getComputedStyle(button)
            const text = luminance(styles.color)
            const fill = luminance(styles.backgroundColor)
            result.push(
              (Math.max(text, fill) + 0.05) / (Math.min(text, fill) + 0.05)
            )
          }
        }
      }
      return result
    })
  const minimum = Math.min(...ratios)
  assert.ok(
    minimum >= 4.5,
    'Insufficient primary button contrast, minimum ' + minimum
  )
  console.log(
    'Checked ' +
      ratios.length +
      ' primary button colour combinations, minimum ' +
      minimum.toFixed(2) +
      ':1.'
  )
}

async function checkPage(page, entry) {
  const { id, type } = entry
  await page.goto(
    '/iframe.html?viewMode=' + type + '&id=' + encodeURIComponent(id),
    { waitUntil: 'domcontentloaded' }
  )
  await page.waitForFunction((isDocs) => {
    if (
      document.querySelector(
        'body.sb-show-errordisplay, body.sb-show-nopreview'
      )
    ) {
      throw new Error(
        document.querySelector('#error-message')?.innerText || 'No preview'
      )
    }
    if (isDocs) return !!document.querySelector('#storybook-docs h1')
    return (
      document.body.classList.contains('sb-show-main') &&
      !document.querySelector('.ember-boot') &&
      !!document.querySelector('#storybook-root > *, dialog[open]')
    )
  }, type === 'docs')

  if (id === 'components-button--primary') await checkContrast(page)
  if (id.startsWith('components-installbutton--') && type === 'story') {
    const name = id.split('--')[1]
    const state = name === 'failed' ? 'error' : name
    if (requiredStates.includes(state)) {
      await page
        .locator('.e-install[data-state="' + state + '"] .e-install__primary')
        .waitFor()
    }
  }
  if (
    id === 'components-modal--open' ||
    id === 'components-sheet--open' ||
    id === 'components-mediagallery--lightbox'
  ) {
    await page.locator('dialog[open]').waitFor()
    await page.keyboard.press('Escape')
    await page.locator('dialog[open]').waitFor({ state: 'hidden' })
  }
  if (type === 'story' && entry.title === 'Components/CommandPalette') {
    await page.locator('dialog[open] input').waitFor()
  }
  if (
    type === 'story' &&
    entry.title === 'Components/AccountSwitcher' &&
    entry.name !== 'Closed'
  ) {
    await page.getByRole('dialog', { name: 'Accounts' }).waitFor()
  }
  if (id === 'components-tabs--overview') {
    await page.getByRole('tab', { name: 'Overview' }).press('ArrowRight')
    await page.getByRole('tab', { name: 'DLC', selected: true }).waitFor()
  }
  if (id === 'components-contextmenu--disabled-item') {
    await page.getByRole('menuitem', { name: 'Play' }).press('ArrowDown')
    await page
      .locator('[role="menuitem"]:focus')
      .filter({ hasText: 'Uninstall' })
      .waitFor()
  }
  await page.evaluate(() => document.fonts.ready.then(() => undefined))
}

async function main() {
  const { entries } = JSON.parse(
    await fs.readFile(path.join(outDir, 'index.json'), 'utf8')
  )
  const queue = Object.values(entries)
  const docs = queue.filter((item) => item.type === 'docs').length
  const stories = queue.length - docs
  for (const state of requiredStates) {
    const key =
      'components-installbutton--' + (state === 'error' ? 'failed' : state)
    assert.ok(entries[key], 'Missing story ' + key)
  }
  for (const item of queue) {
    if (item.type === 'story' && item.title.startsWith('Components/')) {
      assert.ok(
        entries[item.id.split('--')[0] + '--docs'],
        'Missing docs for ' + item.title
      )
    }
  }
  const { preview } = await import('vite')
  const server = await preview({
    configFile: false,
    publicDir: false,
    build: { outDir },
    preview: { host: '127.0.0.1', port: 0 }
  })
  const failures = []
  let browser
  try {
    const baseURL = server.resolvedUrls.local[0]
    browser = await chromium.launch()
    async function worker() {
      const page = await browser.newPage({
        baseURL,
        reducedMotion: 'reduce',
        viewport: { width: 1440, height: 960 }
      })
      page.setDefaultTimeout(8000)
      let entry
      const report = (message) =>
        failures.push((entry?.id ?? page.url()) + ' ' + message)
      page.on('pageerror', (error) => report(error.message))
      page.on('console', (message) => {
        if (message.type() === 'error') report(message.text())
      })
      while ((entry = queue.shift())) {
        try {
          await checkPage(page, entry)
        } catch (error) {
          report(error.message)
        }
      }
    }
    await Promise.all(Array.from({ length: 3 }, worker))
  } finally {
    await browser?.close()
    await server.close()
  }
  if (failures.length) throw new Error([...new Set(failures)].join('\n'))
  console.log(
    'Verified ' +
      stories +
      ' Storybook stories and ' +
      docs +
      ' documentation pages.'
  )
}

main().catch((error) => {
  console.error(error)
  process.exitCode = 1
})
