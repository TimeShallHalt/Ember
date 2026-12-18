/** Capture the isolated development provider through the actual renderer. */
const { chromium } = require('@playwright/test')
const { execFileSync } = require('node:child_process')
const fs = require('node:fs/promises')
const path = require('node:path')
const { pathToFileURL, URLSearchParams } = require('node:url')

const root = path.join(__dirname, '..')
const output = path.join(root, 'screenshots')
const origin = new URL('http://127.0.0.1')
const quick = process.argv.includes('--quick')
const viewport = { width: 1440, height: 976 }
const detail = '/store/epic/1145350'
const install = '/store/epic/1903340'
const update = '/store/amazon/870780'
// Pause the preview clock inside each transition. Screenshots still exercise
// the renderer's real buttons and the demo provider's asynchronous events.
const elapsed = new Map([
  ['queued', 100],
  ['preparing', 500],
  ['updating', 2300],
  ['verifying', 4200],
  ['installing', 4800],
  ['running', 100]
])
const screens = [
  ['home', 'Home', '/'],
  ['library', 'Library', '/library'],
  ['detail', 'Game details', detail],
  ['downloads', 'Downloads', '/downloads'],
  ['palette', 'Command palette', '/'],
  ['search', 'Search results', '/search?q=Hades'],
  ['settings', 'Settings', '/settings/integrations'],
  ['accounts', 'Account switcher', '/'],
  ['onboarding', 'Connect accounts', '/?step=2'],
  ['store', 'Store', '/store/epic']
]

const variants = [
  ['welcome', 'Welcome', '/?step=1', 'none'],
  ['scan', 'Find installed games', '/?step=3'],
  ['themes', 'Choose a theme', '/?step=4'],
  ['shelves', 'Deals and new releases', '/'],
  ['list', 'List view', '/library'],
  ['collection', 'Collection', '/library/Indie%20picks'],
  ['unowned', 'Buy a game', '/store/gog/1091500'],
  ['unavailable', 'Read-only library', '/store/steam/814380'],
  ['install', 'Install a game', install],
  ['queued', 'Queued', install],
  ['preparing', 'Preparing', install],
  ['update', 'Update available', update],
  ['updating', 'Updating', update],
  ['downloading', 'Download in progress', '/store/epic/2215430'],
  ['paused', 'Paused download', '/store/gog/1086940'],
  ['failed', 'Retry a download', '/store/amazon/203160'],
  ['verifying', 'Verifying', install],
  ['installing', 'Installing', install],
  ['running', 'Playing', detail],
  ['gallery', 'Media viewer', detail],
  ['dlc', 'DLC', detail + '?tab=dlc'],
  ['achievements', 'Achievements', detail + '?tab=achievements'],
  ['activity', 'Activity', detail + '?tab=activity'],
  ['configuration', 'Game settings', detail + '?tab=settings'],
  ['general', 'General', '/settings/general'],
  ['appearance', 'Appearance', '/settings/appearance'],
  ['limits', 'Download preferences', '/settings/downloads'],
  ['storage', 'Storage', '/settings/storage'],
  ['advanced', 'Advanced', '/settings/advanced'],
  ['about', 'About', '/settings/about']
]

function tasks() {
  const result = []
  const scenarios = quick ? ['all'] : ['all', 'one', 'none']
  const states = quick
    ? ['ready']
    : ['ready', 'loading', 'empty', 'error', 'offline']
  for (const state of states) {
    for (const demo of scenarios) {
      for (const [id, title, route] of screens) {
        result.push({ id, title, route, state, demo })
      }
    }
  }
  for (const [id, title, route, demo = 'all'] of variants) {
    result.push({ id, title, route, state: 'ready', demo, variant: true })
  }
  return result.map((item) => ({
    ...item,
    filename: [item.id, item.demo, item.state].join('-') + '.jpg'
  }))
}

async function showScreen(page, { id, route, state, demo }) {
  const url = new URL(origin.origin)
  const onboarding = route.startsWith('/?step=')
  url.search = new URLSearchParams({
    demo: elapsed.has(id) ? 'clean' : demo,
    state,
    ...(onboarding && { onboarding: '1' })
  })
  url.hash = route
  await page.goto(url.href, { waitUntil: 'domcontentloaded' })
  const visible = (selector) =>
    page.locator(selector).first().waitFor({ state: 'visible' })
  await visible(
    onboarding
      ? '.ember-welcome[data-step="' + route.at(-1) + '"]'
      : '.ember-content > :first-child'
  )
  if (state === 'loading') await visible('.e-skeleton')
  if (state === 'error') await visible('[role="alert"]')
  if (state === 'offline' && !onboarding) await visible('.eb-offline')
  const available = demo !== 'none' && ['ready', 'offline'].includes(state)
  if (available && route.startsWith('/store/') && route !== '/store/epic')
    await visible('#emb-detail-panel')
  if (available && (id === 'home' || id === 'store'))
    await visible('[aria-label="View Hades II"]')
  if (id === 'search' && state !== 'loading')
    await page.locator('.eb-results-placeholder').waitFor({ state: 'hidden' })
  if (elapsed.has(id)) {
    await page.clock.install({ time: Date.now() - 1000 })
    await page.clock.pauseAt(new Date())
    await page.locator('.emb-hero__actions .e-install__primary').click()
    await page.clock.runFor(elapsed.get(id))
    await visible('.emb-hero__actions [data-state="' + id + '"]')
    // A retried Playwright click may align the action with the viewport edge.
    // Keep the full header in frame for comparisons across install phases.
    await page
      .locator('#ember-main')
      .evaluate((main) => main.scrollTo({ top: 0, behavior: 'instant' }))
  } else if (id === 'accounts') {
    await page.getByRole('button', { name: 'Account switcher' }).click()
    await visible('[role="dialog"][aria-label="Accounts"]')
  } else if (id === 'palette') {
    await page.keyboard.press('Control+k')
    const input = page.locator('.eb-palette [role="combobox"]')
    await input.fill('Hades')
    if (available)
      await visible('.eb-palette [role="option"] .eb-palette-cover')
    else if (state !== 'loading')
      await page
        .locator('.eb-palette [aria-label="Searching"]')
        .waitFor({ state: 'hidden' })
  } else if (id === 'list') {
    await page.getByRole('radio', { name: 'List', exact: true }).click()
    await visible('.library-row')
  } else if (id === 'gallery') {
    await page.getByRole('button', { name: 'Open screenshot 1' }).click()
    await visible('dialog[open] .emb-lightbox__stage img')
  } else if (id === 'shelves') {
    await page
      .getByRole('heading', { name: 'Deals', exact: true })
      .evaluate((element) => {
        const main = element.closest('main')
        main.scrollTop +=
          element.getBoundingClientRect().top -
          main.getBoundingClientRect().top -
          20
      })
  }
  await page.mouse.move(1, viewport.height - 1)
}

async function capture(browser, shot) {
  const page = await browser.newPage({
    viewport,
    locale: 'en-US',
    deviceScaleFactor: 1
  })
  page.setDefaultTimeout(6500)
  const errors = []
  page.on('pageerror', (error) => errors.push(error.message))
  page.on('response', (response) => {
    if (response.status() >= 400)
      errors.push(response.status() + ' ' + response.url())
  })
  try {
    await showScreen(page, shot)
    await page.evaluate(async () => {
      const { document, innerHeight, innerWidth } = globalThis
      await document.fonts.ready
      await Promise.all(
        document
          .getAnimations()
          .filter((animation) => animation.effect?.getTiming().iterations === 1)
          .map((animation) => animation.finished.catch(() => {}))
      )
      const visible = [...document.images].filter((image) => {
        const bounds = image.getBoundingClientRect()
        return (
          bounds.height > 0 &&
          bounds.top < innerHeight &&
          bounds.left < innerWidth &&
          bounds.right > 0 &&
          bounds.bottom > 0
        )
      })
      await Promise.all(visible.map((image) => image.decode()))
      if (
        document.querySelector('vite-error-overlay') ||
        !document.querySelector('#root > *')
      )
        throw new Error('Renderer failed to mount.')
    })
    const bytes = await page.screenshot({
      type: 'jpeg',
      quality: 86,
      animations: 'disabled',
      caret: 'hide'
    })
    if (errors.length) throw new Error(errors.join('\n'))
    await fs.writeFile(path.join(output, 'frames', shot.filename), bytes)
    return bytes.length
  } finally {
    await page.close()
  }
}

async function writeGallery(browser, shots) {
  const template = await fs.readFile(
    path.join(__dirname, 'ember-gallery.html'),
    'utf8'
  )
  const mark = await fs.readFile(path.join(root, 'public/ember.svg'), 'utf8')
  const html = template
    .replace('<!--mark-->', mark)
    .replace(/\/\*shots\*\/\s*\[\]/, JSON.stringify(shots))
  const target = path.join(output, 'index.html')
  await fs.writeFile(target, html)

  const page = await browser.newPage({ viewport })
  await page.goto(pathToFileURL(target).href)
  const cards = page.locator('main img')
  if ((await cards.count()) !== shots.length)
    throw new Error('Incorrect gallery size.')
  await cards.evaluateAll(async (images, size) => {
    for (const image of images) {
      image.loading = 'eager'
      if (!image.complete)
        await new Promise((resolve) => {
          image.onload = image.onerror = resolve
        })
      if (
        image.naturalWidth !== size.width ||
        image.naturalHeight !== size.height
      )
        throw new Error('Missing or malformed screenshot ' + image.src)
    }
  }, viewport)
  await page.close()
}

async function main() {
  execFileSync(
    process.execPath,
    [path.join(root, 'src/frontend/shell/mock/fetchArtwork.js'), '--verify'],
    { stdio: 'inherit' }
  )
  await fs.mkdir(path.join(output, 'frames'), { recursive: true })
  const shots = tasks()
  const queue = [...shots]
  const { createServer } = await import('vite')
  const server = await createServer({
    configFile: path.join(root, 'vite.ember.config.ts'),
    server: {
      host: origin.hostname,
      port: 5194,
      strictPort: false,
      hmr: false,
      watch: null
    },
    logLevel: 'error'
  })
  const failed = []
  let browser
  let bytes = 0
  let count = 0
  async function worker() {
    while (queue.length) {
      const shot = queue.shift()
      try {
        const written = await capture(browser, shot)
        bytes += written
        if (++count % 10 === 0)
          console.log('Captured ' + count + '/' + shots.length)
      } catch (error) {
        console.error(shot.filename, error.message)
        failed.push(shot.filename)
      }
    }
  }
  try {
    await server.listen()
    origin.port = String(server.httpServer.address().port)
    browser = await chromium.launch()
    await Promise.all(Array.from({ length: 3 }, worker))
    if (failed.length) throw new Error('Failed to capture ' + failed.join(', '))
    await writeGallery(browser, shots)
  } finally {
    await Promise.all([browser?.close(), server.close()])
  }
  console.log(
    'Saved ' +
      count +
      ' screenshots (' +
      (bytes / 1024 ** 2).toFixed(1) +
      ' MiB) to ' +
      output
  )
}

main().catch((error) => {
  console.error(error)
  process.exitCode = 1
})
