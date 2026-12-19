const { execFileSync } = require('node:child_process')
const { createHash } = require('node:crypto')
const { existsSync } = require('node:fs')
const { homedir } = require('node:os')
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

// Rust includes source paths in panic locations even in release builds.
// Let Cargo check the flags before reusing an existing target binary.
async function prepareWebview() {
  if (process.platform !== 'win32') return
  const root = path.resolve(__dirname, '..')
  const dest = path.join(root, 'public/bin/x64/win32/ember-webview.exe')
  const source = path.join(root, 'tools/ember-webview')
  const target = path.resolve(source, process.env.CARGO_TARGET_DIR || 'target')
  const built = path.join(target, 'release/ember-webview.exe')
  const home = homedir()
  const cargo = path.resolve(
    source,
    process.env.CARGO_HOME || path.join(home, '.cargo')
  )
  let file = process.env.EMBER_WEBVIEW_EXE
  if (!file || !existsSync(file)) {
    // Cargo's encoded separator keeps paths with spaces in a single argument.
    const flags = [
      process.env.CARGO_ENCODED_RUSTFLAGS ??
        process.env.RUSTFLAGS?.trim().replace(/\s+/g, '\x1f'),
      '--remap-path-prefix=' + home + '=/home/build',
      '--remap-path-prefix=' + cargo + '=/cargo',
      '--remap-path-prefix=' + root + '=/src'
    ]
      .filter(Boolean)
      .join('\x1f')
    try {
      execFileSync('cargo', ['build', '--release', '--locked'], {
        cwd: source,
        env: { ...process.env, CARGO_ENCODED_RUSTFLAGS: flags },
        stdio: 'ignore',
        timeout: 600000
      })
      file = built
    } catch (error) {
      console.warn(
        'WebView2 helper not built (' +
          (error.code || error.message) +
          '). Install Rust or set EMBER_WEBVIEW_EXE to include it.'
      )
      file = [built, dest].find(existsSync)
      if (!file) return
    }
  }
  const existing = await readFile(dest).catch(() => null)
  const bytes = await readFile(file)
  if (
    [home, cargo, root].some(
      (prefix) =>
        bytes.includes(prefix) || bytes.includes(Buffer.from(prefix, 'utf16le'))
    )
  )
    throw new Error(
      'WebView2 helper contains local build paths. Rebuild with Cargo.'
    )
  if (existing && hash(existing) === hash(bytes)) return
  await mkdir(path.dirname(dest), { recursive: true })
  await writeFile(dest, bytes)
  console.log('Prepared win32/ember-webview.exe')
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
  await Promise.all([...helpers.map(ensure), prepareWebview()])
}

prepare().catch((error) => {
  console.error(error)
  process.exitCode = 1
})
