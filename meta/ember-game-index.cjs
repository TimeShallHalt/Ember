/* global module */
// Build-time lookup hints from Ludusavi's MIT-licensed Steam cache. The desktop
// app compares names against these rows. It never runs a command from the index.
const { createHash, randomUUID } = require('node:crypto')
const fs = require('node:fs/promises')
const { dirname, join } = require('node:path')
const { build } = require('esbuild')
const { buildIndex, renderIndex } = require('./lib/ember-index.cjs')

const revision = 'c9b4bd461eabb9d153d082c86f1d845ae76f97d3'
const url =
  'https://raw.githubusercontent.com/mtkennerly/ludusavi-manifest/' +
  revision +
  '/data/steam-game-cache.yaml'
const sourceHash =
  'e3888a95b6fb5c8c625b64a7db71f380261ef653a73c37f83613fbcd1380e138'
const {
  blob,
  count: bundledCount
} = require('../src/backend/updates/bundledIndex.json')
const indexHash =
  '231e6c16f1092dfacb48c59f39e5c7b5ee8c860d726a6b0eb59653fe3484f35f'
const output = join(__dirname, '../public/game-index.json')
const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex')

// Rebuild only from local sources. No downloaded code participates in updates.
async function bundleWorker() {
  const parserDir = dirname(require.resolve('js-yaml/package.json'))
  const license = await fs.readFile(join(parserDir, 'LICENSE'), 'utf8')
  await build({
    entryPoints: [join(__dirname, 'lib/ember-index.cjs')],
    outfile: join(__dirname, '../public/ember-index-worker.js'),
    platform: 'node',
    target: 'node22',
    format: 'cjs',
    bundle: true,
    minify: true,
    banner: { js: '/*! js-yaml\n' + license + '*/' }
  })
}

async function ensureIndex() {
  const existing = await fs.readFile(output).catch((error) => {
    if (error.code !== 'ENOENT') throw error
  })
  if (existing && sha256(existing) === indexHash) return
  const response = await fetch(url, {
    credentials: 'omit',
    redirect: 'error',
    signal: AbortSignal.timeout(60000)
  })
  if (!response.ok)
    throw new Error('Game index download failed ' + response.status)
  const bytes = Buffer.from(await response.arrayBuffer())
  if (sha256(bytes) !== sourceHash)
    throw new Error('Ludusavi source SHA-256 mismatch')
  const { json, count } = renderIndex({ bytes, blob })
  if (count !== bundledCount || sha256(json) !== indexHash)
    throw new Error('Game index SHA-256 mismatch ' + sha256(json))
  const temp = output + '.' + randomUUID() + '.tmp'
  try {
    await fs.writeFile(temp, json, { flag: 'wx' })
    await fs.rename(temp, output)
  } finally {
    await fs.rm(temp, { force: true })
  }
  console.log('Verified game index with', count, 'executable paths')
}

module.exports = { buildIndex, ensureIndex }
if (require.main === module) {
  Promise.all([bundleWorker(), ensureIndex()]).catch((error) => {
    console.error(error)
    process.exitCode = 1
  })
}
