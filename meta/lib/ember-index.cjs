/* global module */
// Shared by the pinned build and the runtime worker. Only produce lookup hints.
// No filesystem, network, subprocesses or access to local game files.
const { createHash } = require('node:crypto')
const { TextDecoder } = require('node:util')
const { isMainThread, workerData, parentPort } = require('node:worker_threads')
const { load, FAILSAFE_SCHEMA } = require('js-yaml')

const maxSource = 32 * 1024 * 1024
const maxOutput = 8 * 1024 * 1024
const maxEntries = 120000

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
  const executable = launch.executable
  if (executable.length > 256) return
  const { oslist, betakey, ownsdlc } = launch.config ?? {}
  if (
    betakey ||
    ownsdlc ||
    /^(?:manual|editor|config|server)$/i.test(launch.type)
  )
    return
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

function mapping(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

// The upstream generator emits plain mappings, sequences and scalar strings.
// Reject aliases and explicit tags, and limit parser work before building rows.
function parseManifest(source) {
  let depth = 0
  let nodes = 0
  const games = load(source, {
    schema: FAILSAFE_SCHEMA,
    listener(event, state) {
      if (event === 'open') {
        if (++depth > 16 || ++nodes > 3200000)
          throw new Error('Game database is too complex.')
        return
      }
      depth--
      if (
        state.anchor !== null ||
        (state.tag !== null && state.tag !== '?') ||
        (typeof state.result === 'string' && state.result.length > 8192)
      )
        throw new Error('Unsupported game database value.')
    }
  })
  if (!mapping(games) || Object.keys(games).length > maxEntries)
    throw new Error('Invalid game database structure.')
  return games
}

function validLaunch(launch) {
  return (
    mapping(launch) &&
    typeof launch.executable === 'string' &&
    (launch.type === undefined || typeof launch.type === 'string') &&
    (launch.config === undefined ||
      (mapping(launch.config) &&
        (launch.config.oslist === undefined ||
          typeof launch.config.oslist === 'string')))
  )
}

function buildIndex(source, complete = false) {
  const games = parseManifest(source)
  const rows = []
  let titles = 0
  for (const [id, game] of Object.entries(games)) {
    if (
      !/^[1-9]\d{0,9}$/.test(id) ||
      Number(id) > 0xffffffff ||
      !mapping(game) ||
      (game.installDir !== undefined && typeof game.installDir !== 'string') ||
      (game.launch !== undefined &&
        (!Array.isArray(game.launch) || typeof game.installDir !== 'string'))
    ) {
      if (complete) throw new Error('Invalid game record.')
      continue
    }
    if (!game.launch) continue
    if (game.launch.length > 256)
      throw new Error('Too many launch options for one game.')
    const dir = game.installDir
    if (typeof dir !== 'string' || dir.length > 128 || !safePart(dir)) continue
    const paths = new Set()
    for (const launch of game.launch) {
      if (!validLaunch(launch)) {
        if (complete) throw new Error('Invalid launch record.')
        continue
      }
      const path = gamePath(launch)
      if (!path || paths.has(path.toLowerCase())) continue
      paths.add(path.toLowerCase())
      if (rows.length >= maxEntries) throw new Error('Too many game paths.')
      rows.push([id, dir, path])
    }
    if (paths.size) titles++
  }
  // The bundled version contains 43,142 distinct titles and 55,160 paths.
  // An incomplete response or schema change must not replace a usable index.
  if (complete && (titles < 35000 || rows.length < 40000))
    throw new Error('Incomplete game database.')
  return rows
}

function renderIndex({ bytes, blob }) {
  if (
    !(bytes instanceof Uint8Array) ||
    bytes.byteLength === 0 ||
    bytes.byteLength > maxSource ||
    typeof blob !== 'string' ||
    !/^[0-9a-f]{40}$/.test(blob)
  )
    throw new Error('Invalid game database input.')
  // Reproduce Git's blob ID, including the object header and decoded byte count.
  const digest = createHash('sha1')
    .update('blob ' + bytes.byteLength + '\0')
    .update(bytes)
    .digest('hex')
  if (digest !== blob) throw new Error('Game database blob mismatch.')
  const source = new TextDecoder('utf-8', { fatal: true }).decode(bytes)
  if (!source.startsWith('---\n') || !source.endsWith('\n'))
    throw new Error('Incomplete game database document.')
  const rows = buildIndex(source, true)
  const json = JSON.stringify(rows) + '\n'
  if (Buffer.byteLength(json) > maxOutput)
    throw new Error('Generated game index exceeds 8 MiB.')
  return { json, count: rows.length }
}

module.exports = { buildIndex, renderIndex }
if (!isMainThread && require.main === module) {
  try {
    parentPort.postMessage(renderIndex(workerData))
  } catch {
    // Parser exceptions can contain untrusted source text. Never forward them.
    throw new Error('The game database could not be verified.')
  }
}
