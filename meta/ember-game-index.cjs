/* global module */
// Build-time lookup hints from Ludusavi's MIT-licensed Steam cache. The desktop
// app compares names against these rows. It never runs a command from the index.
const { createHash, randomUUID } = require('node:crypto')
const fs = require('node:fs/promises')
const { join } = require('node:path')
const { load, FAILSAFE_SCHEMA } = require('js-yaml')

const revision = 'c9b4bd461eabb9d153d082c86f1d845ae76f97d3'
const url =
  'https://raw.githubusercontent.com/mtkennerly/ludusavi-manifest/' +
  revision +
  '/data/steam-game-cache.yaml'
const sourceHash =
  'e3888a95b6fb5c8c625b64a7db71f380261ef653a73c37f83613fbcd1380e138'
const indexHash =
  '231e6c16f1092dfacb48c59f39e5c7b5ee8c860d726a6b0eb59653fe3484f35f'
const output = join(__dirname, '../public/game-index.json')
const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex')

function safePart(name) {
  const part = name.normalize('NFKC')
  return (
    part.length > 0 &&
    part === part.trim() &&
    !/^[.~-]|\.$|[\p{Cc}\p{Cf}\p{Zl}\p{Zp}/\\:"<>|?*;%$`]|&&/u.test(part) &&
    !/^(?:con|prn|aux|nul|com\d|lpt\d)(?:\.|$)/i.test(part)
  )
}

function gamePath(launch) {
  const executable = launch?.executable
  if (typeof executable !== 'string' || executable.length > 256) return
  const { oslist, betakey, ownsdlc } = launch.config ?? {}
  if (
    betakey ||
    ownsdlc ||
    /^(?:manual|editor|config|server)$/i.test(launch.type)
  )
    return
  if (oslist !== undefined && typeof oslist !== 'string') return
  const systems = oslist?.toLowerCase().split(/[,\s]+/)
  const linux = systems?.includes('linux')
  if (systems && !linux && !systems.includes('windows')) return

  const path = executable.replaceAll('\\', '/').replace(/^(?:\.\/)+/, '')
  const parts = path.split('/')
  if (
    !parts.every(safePart) ||
    /\.app\/|\.(?:exe|sh|bin|bat|cmd)\s|\s--?\w/i.test(path)
  )
    return
  const file = parts.at(-1)
  if (
    /^(?:cmd|powershell|pwsh|cscript|wscript|rundll32|msiexec|explorer|mshta|bash|sh)(?:\.exe)?$/i.test(
      file
    )
  )
    return
  if (
    /^(?:setup|install|unins\d*|uninstall|dxsetup|vc_?redist.*|unitycrashhandler\d*)\.exe$/i.test(
      file
    )
  )
    return
  if (/\.exe$/i.test(file)) return path
  if (systems && !linux) return
  if (linux && !file.includes('.')) return path
  if (
    /\.(?:x86_64|x86|sh|bin|appimage|x64|x32|run|amd64|64|32|out|elf|i386|i686)$/i.test(
      file
    )
  )
    return path
}

function buildIndex(source) {
  // Preserve filenames and IDs as strings. Never resolve application tags.
  const games = load(source, { schema: FAILSAFE_SCHEMA })
  const rows = []
  for (const [id, game] of Object.entries(games)) {
    if (!/^[1-9]\d{0,9}$/.test(id) || Number(id) > 0xffffffff) continue
    const dir = game?.installDir
    if (
      typeof dir !== 'string' ||
      dir.length > 128 ||
      !safePart(dir) ||
      !Array.isArray(game.launch)
    )
      continue
    const paths = new Set()
    for (const launch of game.launch) {
      const path = gamePath(launch)
      if (!path || paths.has(path.toLowerCase())) continue
      paths.add(path.toLowerCase())
      rows.push([id, dir, path])
    }
  }
  return rows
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
  const rows = buildIndex(bytes.toString('utf8'))
  const json = JSON.stringify(rows) + '\n'
  if (sha256(json) !== indexHash)
    throw new Error('Game index SHA-256 mismatch ' + sha256(json))
  const temp = output + '.' + randomUUID() + '.tmp'
  try {
    await fs.writeFile(temp, json, { flag: 'wx' })
    await fs.rename(temp, output)
  } finally {
    await fs.rm(temp, { force: true })
  }
  console.log('Verified game index with', rows.length, 'executable paths')
}

module.exports = { buildIndex, ensureIndex }
if (require.main === module) {
  ensureIndex().catch((error) => {
    console.error(error)
    process.exitCode = 1
  })
}
