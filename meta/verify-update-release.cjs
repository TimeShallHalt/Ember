// Offline preflight for Ember's single-architecture electron-builder feeds.
// Pass --win or --linux to check one feed. The default checks both in dist/.
const { createHash } = require('node:crypto')
const { createReadStream } = require('node:fs')
const { lstat, readFile } = require('node:fs/promises')
const { join, resolve } = require('node:path')
const { parseArgs } = require('node:util')
const { load } = require('js-yaml')
const { valid } = require('semver')
const { version } = require('../package.json')

const targets = [
  ['win', 'latest.yml', `Ember-${version}-Setup-x64.exe`],
  ['linux', 'latest-linux.yml', `Ember-${version}-linux-x64.AppImage`]
]

async function regularFile(path) {
  const stat = await lstat(path)
  if (!stat.isFile() || !stat.size)
    throw new Error(`Expected a nonempty regular file at ${path}`)
  return stat
}

async function verify(dir, manifest, name) {
  const metadata = join(dir, manifest)
  const stat = await regularFile(metadata)
  if (stat.size > 1024 * 1024) throw new Error('Manifest exceeds 1 MiB')
  // Use electron-updater's YAML schema so a merged key cannot conceal a
  // package URL from the preflight and still be active at runtime.
  const info = load(await readFile(metadata, 'utf8'))
  if (info?.version !== version)
    throw new Error(`Expected package version ${version}`)
  if (
    !Array.isArray(info.files) ||
    info.files.length !== 1 ||
    'packages' in info
  )
    throw new Error('Expected exactly one installer and no web packages')

  // Never resolve an untrusted filename from YAML. Both modern and legacy
  // clients must be directed to the very same local artifact.
  const [file] = info.files
  if (file?.url !== name || info.path !== name)
    throw new Error(`Expected files[0].url and path to equal ${name}`)
  const artifact = join(dir, name)
  const { size } = await regularFile(artifact)
  if (file.size !== size) throw new Error(`Size mismatch for ${name}`)

  const sha512 = createHash('sha512')
  const sha256 = createHash('sha256')
  for await (const chunk of createReadStream(artifact)) {
    sha512.update(chunk)
    sha256.update(chunk)
  }
  const digest = sha512.digest('base64')
  if (file.sha512 !== digest || info.sha512 !== digest)
    throw new Error(`SHA-512 mismatch for ${name}`)
  const hex = sha256.digest('hex')
  for (const entry of [info, file]) {
    if ('sha2' in entry && entry.sha2 !== hex)
      throw new Error(`SHA-256 mismatch for ${name}`)
  }
  console.log(`Verified ${manifest} against ${name} (${size} bytes)`)
}

async function main() {
  const { values } = parseArgs({
    options: {
      win: { type: 'boolean' },
      linux: { type: 'boolean' },
      dir: { type: 'string', default: join(__dirname, '..', 'dist') }
    }
  })
  if (!values.dir) throw new Error('Expected --dir=<folder>')
  if (valid(version) !== version) throw new Error('Invalid package version')
  const dir = resolve(values.dir)
  for (const [platform, manifest, name] of targets) {
    if ((values.win || values.linux) && !values[platform]) continue
    try {
      await verify(dir, manifest, name)
    } catch (error) {
      throw new Error(`${manifest}: ${error.message}`, { cause: error })
    }
  }
}

main().catch((error) => {
  console.error(error.message)
  process.exitCode = 1
})
