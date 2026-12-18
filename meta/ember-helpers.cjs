const { createHash } = require('node:crypto')
const {
  mkdir,
  readFile,
  writeFile,
  chmod,
  rm,
  lstat
} = require('node:fs/promises')
const path = require('node:path')
const helpers = require('./ember-helpers.json')

const hash = (bytes) => createHash('sha256').update(bytes).digest('hex')
async function ensure({ target, url, sha256 }) {
  const file = path.join(__dirname, '../public/bin/x64', target)
  const existing = await readFile(file).catch(() => null)
  if (existing && hash(existing) === sha256) return
  const response = await fetch(url, { signal: AbortSignal.timeout(180000) })
  if (!response.ok)
    throw new Error(target + ' download failed ' + response.status)
  const bytes = Buffer.from(await response.arrayBuffer())
  if (hash(bytes) !== sha256) throw new Error(target + ' SHA-256 mismatch')
  await mkdir(path.dirname(file), { recursive: true })
  await writeFile(file, bytes)
  if (target.startsWith('linux/')) await chmod(file, 0o755)
  console.log('Verified', target)
}

async function prepare() {
  if (process.argv.includes('--clean')) {
    const root = path.resolve(__dirname, '..')
    const output = path.resolve(root, 'build')
    const existing = await lstat(output).catch(() => undefined)
    if (
      existing &&
      (existing.isSymbolicLink() ||
        !existing.isDirectory() ||
        path.dirname(output) !== root)
    ) {
      throw new Error('Unexpected build path.')
    }
    if (existing) await rm(output, { recursive: true, force: true })
  }
  await Promise.all(helpers.map(ensure))
}

prepare().catch((error) => {
  console.error(error)
  process.exitCode = 1
})
