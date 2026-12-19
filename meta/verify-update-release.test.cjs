const assert = require('node:assert/strict')
const { spawnSync } = require('node:child_process')
const { createHash } = require('node:crypto')
const {
  mkdtempSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmdirSync,
  symlinkSync,
  unlinkSync,
  writeFileSync
} = require('node:fs')
const { tmpdir } = require('node:os')
const { join } = require('node:path')
const test = require('node:test')
const { dump } = require('js-yaml')
const { version } = require('../package.json')

const verifier = join(__dirname, 'verify-update-release.cjs')
const win = `Ember-${version}-Setup-x64.exe`
const linux = `Ember-${version}-linux-x64.AppImage`

function fixture(t) {
  const dir = mkdtempSync(join(tmpdir(), 'ember update '))
  t.after(() => {
    for (const name of readdirSync(dir)) unlinkSync(join(dir, name))
    rmdirSync(dir)
  })
  const write = (name, data) => writeFileSync(join(dir, name), data)
  function feed(name, change = () => {}) {
    // These files are inert. The verifier only reads their bytes.
    const data = Buffer.from(`sample data for ${name}`)
    write(name, data)
    const sha512 = createHash('sha512').update(data).digest('base64')
    const info = {
      version,
      files: [{ url: name, sha512, size: data.length }],
      path: name,
      sha512,
      releaseDate: '2026-12-18T12:00:00.000Z'
    }
    if (name === win) {
      info.files[0].isAdminRightsRequired = true
      info.sha2 = createHash('sha256').update(data).digest('hex')
    } else info.files[0].blockMapSize = 12
    change(info)
    write(name === win ? 'latest.yml' : 'latest-linux.yml', dump(info))
  }
  function run(...flags) {
    const result = spawnSync(
      process.execPath,
      [verifier, `--dir=${dir}`, ...flags],
      {
        encoding: 'utf8'
      }
    )
    assert.ifError(result.error)
    return result
  }
  function fails(flags, expected) {
    const result = run(...flags)
    assert.equal(result.status, 1, result.stdout)
    assert.match(result.stderr, expected)
  }
  return { dir, write, feed, run, fails }
}

test('checks both manifests by default or with both flags', (t) => {
  const { feed, run, write } = fixture(t)
  feed(win)
  feed(linux)
  write('manual.tar.gz', 'not an update target')
  for (const flags of [[], ['--win', '--linux']]) {
    const result = run(...flags)
    assert.equal(result.status, 0, result.stderr)
    assert.ok(result.stdout.includes(win))
    assert.ok(result.stdout.includes(linux))
  }
})

test('accepts one platform only when explicitly selected', (t) => {
  const { feed, run, fails } = fixture(t)
  feed(win)
  assert.equal(run('--win').status, 0)
  fails([], /latest-linux\.yml/)
  feed(linux)
  feed(win, (info) => (info.version = '0.0.0-wrong'))
  assert.equal(run('--linux').status, 0)
  fails(['--win'], /package version/)
  fails(['--mac'], /Unknown option/)
})

test('rejects extra artifacts and web installer packages', (t) => {
  const { dir, feed, write, fails } = fixture(t)
  feed(win, (info) => info.files.push({ ...info.files[0], url: 'extra.exe' }))
  fails(['--win'], /exactly one installer/)
  feed(win, (info) => (info.packages = { x64: { path: 'other.7z' } }))
  fails(['--win'], /web packages/)
  feed(win)
  const clean = readFileSync(join(dir, 'latest.yml'), 'utf8')
  write('latest.yml', clean + '<<: { packages: { x64: { path: other.7z } } }\n')
  fails(['--win'], /web packages/)
})

test('requires canonical filenames on both modern and legacy paths', (t) => {
  const { feed, fails } = fixture(t)
  for (const url of [
    '../' + win,
    '..\\' + win,
    '%2e%2e%2f' + win,
    'https://example.invalid/' + win,
    win + '?override',
    linux
  ]) {
    feed(win, (info) => (info.files[0].url = url))
    fails(['--win'], /files\[0\]\.url/)
  }
  feed(linux, (info) => (info.path = '/tmp/other.AppImage'))
  fails(['--linux'], /path/)
})

test('requires a real nonempty local artifact and exact size', (t) => {
  const { dir, feed, write, fails } = fixture(t)
  feed(linux)
  unlinkSync(join(dir, linux))
  fails(['--linux'], /ENOENT/)
  write(linux, '')
  fails(['--linux'], /nonempty/)
  feed(linux, (info) => info.files[0].size++)
  fails(['--linux'], /Size mismatch/)
})

test('checks installer contents even if the size matches', (t) => {
  const { feed, write, fails } = fixture(t)
  feed(win)
  write(win, `edited data for ${win}`)
  fails(['--win'], /SHA-512 mismatch/)
})

test('rejects a symbolic link even when its target matches the manifest', (t) => {
  const { dir, feed, fails } = fixture(t)
  feed(linux)
  const original = join(dir, linux)
  const target = join(dir, 'other.AppImage')
  renameSync(original, target)
  try {
    symlinkSync(target, original, 'file')
  } catch (error) {
    if (error.code === 'EPERM')
      return t.skip('Creating symlinks requires a privilege on this host')
    throw error
  }
  fails(['--linux'], /regular file/)
})

test('rejects mismatched current and legacy hashes', (t) => {
  const { feed, fails } = fixture(t)
  feed(linux, (info) => delete info.files[0].sha512)
  fails(['--linux'], /SHA-512 mismatch/)
  feed(win, (info) => (info.sha512 = 'wrong'))
  fails(['--win'], /SHA-512 mismatch/)
  feed(win, (info) => (info.sha2 = 'wrong'))
  fails(['--win'], /SHA-256 mismatch/)
})

test('rejects invalid YAML and duplicate keys', (t) => {
  const { write, fails } = fixture(t)
  write('latest.yml', 'files: [')
  fails(['--win'], /latest\.yml/)
  write('latest.yml', `version: ${version}\nversion: ${version}\n`)
  fails(['--win'], /duplicated mapping key/)
})
