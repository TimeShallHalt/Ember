// Windows file modes don't survive a Linux cross-build. Set permissions in the
// archive itself, without changing the checkout or requiring a Unix tar binary.
const { randomUUID } = require('node:crypto')
const { copyFile, open, rename, rm } = require('node:fs/promises')
const { join } = require('node:path')
const tar = require('tar')
const { version } = require('../package.json')
const helpers = require('./ember-helpers.json')

const dist = join(
  __dirname,
  '..',
  'dist',
  process.argv.includes('--check') ? 'update-check' : ''
)
const cwd = join(dist, 'linux-unpacked')
const prefix = 'Ember-' + version + '-linux-x64'
const bins = 'resources/app.asar.unpacked/build/bin/x64/'
const executables = new Set([
  'ember',
  'chrome-sandbox',
  'chrome_crashpad_handler',
  bins + 'linux/vulkan-helper',
  ...helpers
    .filter(({ target }) => target.startsWith('linux/'))
    .map(({ target }) => bins + target)
])

async function verify(file) {
  const required = new Set([
    ...executables,
    'games.ember.launcher.desktop',
    'games.ember.launcher.png',
    'resources/app.asar',
    'resources/app.asar.unpacked/build/ember-index-worker.js',
    bins + 'win32/GalaxyCommunication.exe',
    bins + 'win32/EpicGamesLauncher.exe'
  ])
  const invalid = []
  await tar.list({
    file,
    strict: true,
    onReadEntry(entry) {
      const name = entry.path.slice(prefix.length + 1)
      if (
        !entry.path.startsWith(prefix + '/') ||
        name.split('/').includes('..')
      )
        invalid.push(entry.path)
      if (entry.type !== 'File') return
      const mode = executables.has(name) ? 0o755 : 0o644
      if (entry.mode !== mode || (required.has(name) && !entry.size))
        invalid.push(entry.path)
      required.delete(name)
    }
  })
  if (invalid.length || required.size)
    throw new Error(
      'Missing or invalid Linux files: ' + [...required, ...invalid].join(', ')
    )
}

async function pack() {
  const header = Buffer.alloc(20)
  const handle = await open(join(cwd, 'ember'), 'r')
  try {
    await handle.read(header)
  } finally {
    await handle.close()
  }
  if (
    header.toString('hex', 0, 6) !== '7f454c460201' ||
    header.readUInt16LE(18) !== 62
  )
    throw new Error('Expected the Linux x86-64 Ember executable.')

  // AppImage includes a desktop entry of its own. Only the standalone
  // tarball needs these two files at its root.
  await copyFile(
    join(__dirname, '../games.ember.launcher.desktop'),
    join(cwd, 'games.ember.launcher.desktop')
  )
  await copyFile(
    join(__dirname, '../public/icon.png'),
    join(cwd, 'games.ember.launcher.png')
  )
  const file = join(dist, prefix + '.tar.gz')
  const temp = file + '.' + randomUUID() + '.tmp'
  try {
    await tar.create(
      {
        file: temp,
        cwd,
        prefix,
        portable: true,
        strict: true,
        gzip: true,
        onWriteEntry(entry) {
          const name = entry.path.replace(/^\.\//, '')
          const mode =
            entry.type === 'Directory' || executables.has(name) ? 0o755 : 0o644
          entry.stat.mode = (entry.stat.mode & ~0o7777) | mode
        }
      },
      ['.']
    )
    await verify(temp)
    await rename(temp, file)
    console.log('Verified Linux archive', file)
  } finally {
    await rm(temp, { force: true })
  }
}

pack().catch((error) => {
  console.error(error)
  process.exitCode = 1
})
