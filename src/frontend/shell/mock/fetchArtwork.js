// Optional development utility. Never imported by the provider or renderer.
const fs = require('node:fs/promises')
const path = require('node:path')
const manifest = require('./artwork.json')
const directory = path.resolve(__dirname, '../../../../public/demo')
const verifyOnly = process.argv.includes('--verify')

// Only fetch public images from the store's own CDN. No account, cookies or API key.
function images(
  id,
  { screens, awardFiles, cover, capsule, hero, logo, extra }
) {
  const base = `store_item_assets/steam/apps/${id}/`
  const awards = `community_assets/images/apps/${id}/`
  return {
    'cover.jpg': base + (cover || 'library_600x900.jpg'),
    'capsule.jpg': base + (capsule || 'capsule_616x353.jpg'),
    'hero.jpg': base + (hero || 'library_hero.jpg'),
    'logo.png': base + (logo || 'logo.png'),
    ...(extra && { 'extra.jpg': 'store_item_assets/steam/apps/' + extra }),
    ...Object.fromEntries(
      screens.map((file, i) => [`${i + 1}.jpg`, base + file])
    ),
    ...Object.fromEntries(
      awardFiles.map((file, i) => [`award-${i + 1}.jpg`, awards + file])
    )
  }
}

function isImage(bytes) {
  if (bytes.length < 256) return false
  return (
    (bytes.readUInt16BE(0) === 0xffd8 &&
      bytes.readUInt16BE(bytes.length - 2) === 0xffd9) ||
    (bytes.readUInt32BE(0) === 0x89504e47 &&
      bytes.readUInt32BE(bytes.length - 8) === 0x49454e44)
  )
}

async function cache({ target, source }) {
  try {
    if (isImage(await fs.readFile(target))) return
  } catch (error) {
    if (error.code !== 'ENOENT') throw error
  }
  if (verifyOnly) throw new Error(`Missing or invalid ${target}`)

  for (const edge of ['fastly', 'akamai']) {
    try {
      const response = await fetch(
        `https://shared.${edge}.steamstatic.com/${source}`,
        {
          redirect: 'error',
          signal: AbortSignal.timeout(25000)
        }
      )
      if (!response.ok)
        throw new Error(`${source} returned HTTP ${response.status}`)
      const bytes = Buffer.from(await response.arrayBuffer())
      if (!isImage(bytes)) throw new Error(`Invalid image at ${source}`)
      await fs.writeFile(target, bytes)
      return
    } catch (error) {
      if (edge === 'akamai') throw error
    }
  }
}

async function main() {
  const queue = []
  for (const [id, metadata] of Object.entries(manifest)) {
    if (!/^\d+$/.test(id)) throw new Error('Expected a numeric store ID')
    const folder = path.join(directory, id)
    if (!verifyOnly) await fs.mkdir(folder, { recursive: true })
    for (const [file, source] of Object.entries(images(id, metadata))) {
      queue.push({ target: path.join(folder, file), source })
    }
  }

  const total = queue.length
  const failures = []
  async function worker() {
    while (queue.length) {
      const job = queue.shift()
      try {
        await cache(job)
      } catch (error) {
        failures.push(error.message)
      }
    }
  }
  await Promise.all(Array.from({ length: 4 }, worker))
  console.log(`Verified ${total - failures.length}/${total} demo images.`)
  if (failures.length) {
    if (verifyOnly)
      throw new Error(
        'Missing or damaged artwork. Run pnpm demo:artwork and retry.'
      )
    throw new Error(failures.join('\n'))
  }
}

main().catch((error) => {
  console.error(error.message)
  process.exitCode = 1
})
