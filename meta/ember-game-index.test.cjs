const assert = require('node:assert/strict')
const { createHash } = require('node:crypto')
const { once } = require('node:events')
const { test } = require('node:test')
const { existsSync } = require('node:fs')
const fs = require('node:fs/promises')
const { join } = require('node:path')
const { Worker } = require('node:worker_threads')
const { buildIndex, ensureIndex } = require('./ember-game-index.cjs')
const { renderIndex } = require('./lib/ember-index.cjs')

test('retains only identifier, folder and normalized game paths per title', () => {
  const index = buildIndex(String.raw`
---
1145360:
  installDir: Hades
  cloud: {saves: [{path: Saved Games/Hades}]}
  launch:
    - executable: 'x64\Hades.exe'
      arguments: '-ignored'
      workingdir: x64
      config: {oslist: windows}
    - executable: ./x64/HADES.EXE
    - executable: x86/Hades.exe
      config: {oslist: windows}
    - executable: Debug/Hades.exe
      config: {betakey: nightly}
413150:
  installDir: Stardew Valley
  launch:
    - executable: Stardew Valley.exe
    - executable: ./StardewValley
      config: {oslist: linux}
    - executable: Contents/MacOS/StardewValley
      config: {oslist: macos}
1234:
  installDir: 2020
  launch:
    - executable: './Start & Play.x86_64'
      config: {oslist: 'macos,linux'}
`)
  assert.deepEqual(index, [
    ['1234', '2020', 'Start & Play.x86_64'],
    ['413150', 'Stardew Valley', 'Stardew Valley.exe'],
    ['413150', 'Stardew Valley', 'StardewValley'],
    ['1145360', 'Hades', 'x64/Hades.exe'],
    ['1145360', 'Hades', 'x86/Hades.exe']
  ])
})

test('rejects unsafe paths, commands and non-game documents', () => {
  const paths = [
    '',
    '..',
    '../other.exe',
    'bin/../other.exe',
    'bin\\..\\other.exe',
    'C:/app.exe',
    'C:app.exe',
    '/app.exe',
    '\\\\host\\app.exe',
    'bin//app.exe',
    'nul.exe',
    '.hidden/game.exe',
    'dir./app.exe',
    'dir /app.exe',
    'control\n.exe',
    'app.exe:extra.exe',
    'https://example.org/app.exe',
    'cmd.exe',
    'pwsh.exe',
    'app.exe --mode',
    'shell.exe /c app.exe',
    'game.exe && other.exe',
    'installer.cmd',
    'setup.exe',
    'notes.txt',
    'manual.pdf',
    'game.app/Contents/MacOS/app',
    '%command%',
    'game.exe\u0000',
    'a'.repeat(256) + '.exe'
  ]
  const launch = paths.map((executable) => ({
    executable,
    config: { oslist: 'linux' }
  }))
  assert.deepEqual(
    buildIndex(JSON.stringify({ 10: { installDir: 'Demo', launch } })),
    []
  )
})

test('rejects invalid IDs, unsafe folders, unsupported systems and YAML object tags', () => {
  const data = {}
  const launch = [{ executable: 'Game.exe' }]
  for (const id of ['-1', '0', '002', '4.2', '7e2', '4294967296', 'text']) {
    data[id] = { installDir: 'Good', launch }
  }
  for (const [i, installDir] of [
    '',
    '.',
    '..',
    '/path',
    'folder/sub',
    'folder\\sub',
    'NUL',
    'a'.repeat(129)
  ].entries()) {
    data[i + 10] = { installDir, launch }
  }
  data[30] = {
    installDir: 'Other',
    launch: [
      { executable: 'Game.exe', config: { oslist: 'macos' } },
      { executable: 'Game.exe', config: { oslist: 'android' } },
      { executable: 'Game.exe', config: { oslist: ['windows'] } },
      { executable: 'Editor.exe', type: 'editor' }
    ]
  }
  assert.deepEqual(buildIndex(JSON.stringify(data)), [])
  assert.throws(
    () => buildIndex('10: !!js/function "function () {}"'),
    /unknown tag/
  )
})

test('a damaged cache triggers a pinned fetch and a changed source cannot overwrite it', async (t) => {
  t.mock.method(fs, 'readFile', async () => Buffer.from('invalid cache'))
  const write = t.mock.method(fs, 'writeFile', async () => {})
  const request = t.mock.method(globalThis, 'fetch', async () => ({
    ok: true,
    arrayBuffer: async () => Buffer.from('10: !!js/function "function () {}"')
  }))
  await assert.rejects(ensureIndex(), /source SHA-256 mismatch/)
  assert.equal(write.mock.callCount(), 0)
  const [url, options] = request.mock.calls[0].arguments
  assert.match(
    url,
    /^https:\/\/raw\.githubusercontent\.com\/mtkennerly\/ludusavi-manifest\/[0-9a-f]{40}\/data\/steam-game-cache\.yaml$/
  )
  assert.equal(options.redirect, 'error')
  assert.equal(options.credentials, 'omit')
})

const output = join(__dirname, '../public/game-index.json')
test(
  'generated cache works offline and contains only retail paths for sample IDs',
  {
    skip:
      !existsSync(output) &&
      'Run node meta/ember-game-index.cjs to verify the generated index.'
  },
  async (t) => {
    const request = t.mock.method(globalThis, 'fetch', () =>
      assert.fail('Unexpected fetch')
    )
    await ensureIndex()
    assert.equal(request.mock.callCount(), 0)
    const rows = JSON.parse(await fs.readFile(output, 'utf8'))
    assert.deepEqual(
      rows.filter(([id]) => ['413150', '1145360', '990080'].includes(id)),
      [
        ['413150', 'Stardew Valley', 'Stardew Valley.exe'],
        ['413150', 'Stardew Valley', 'StardewValley'],
        ['990080', 'Hogwarts Legacy', 'HogwartsLegacy.exe'],
        ['1145360', 'Hades', 'x64/Hades.exe'],
        ['1145360', 'Hades', 'x86/Hades.exe'],
        ['1145360', 'Hades', 'x64Vk/Hades.exe']
      ]
    )
  }
)

function gitBlob(source) {
  const bytes = Buffer.from(source)
  const blob = createHash('sha1')
    .update('blob ' + bytes.length + '\0')
    .update(bytes)
    .digest('hex')
  return { bytes, blob }
}

test('checks git object identity, byte limits and UTF-8 before parsing updates', () => {
  const input = gitBlob('---\n1: {}\n')
  assert.throws(() => renderIndex({ ...input, blob: 'master' }), /Invalid/)
  assert.throws(
    () => renderIndex({ ...input, blob: 'a'.repeat(40) }),
    /blob mismatch/
  )
  assert.throws(() => renderIndex(gitBlob('')), /Invalid/)
  assert.throws(
    () =>
      renderIndex({ ...input, bytes: new Uint8Array(32 * 1024 * 1024 + 1) }),
    /Invalid/
  )
  assert.throws(() => renderIndex(gitBlob([0xff, 0xfe])), /encoded data/i)
})

test('rejects a corrupted, partial or unexpectedly structured update', () => {
  for (const source of [
    '1: {}\n',
    '---\n1: {}',
    '---\n1: {}\n',
    '---\n1: {launch: []}\n',
    '---\n1: {installDir: Game, launch: [{executable: []}]}\n',
    '---\n1: &entry {}\n2: *entry\n',
    '---\n1: &loop [*loop]\n',
    '---\n1: !!map {}\n',
    '---\n1: {}\n---\n2: {}\n',
    '---\n1: ' + '['.repeat(24) + 'x' + ']'.repeat(24) + '\n',
    '---\n1: {installDir: ' + 'a'.repeat(8193) + '}\n',
    '---\n1:\n  installDir: Demo\n  launch:\n' +
      '    - executable: a.exe\n'.repeat(257)
  ])
    assert.throws(() => renderIndex(gitBlob(source)))
})

async function runWorker(workerData) {
  const bundled = join(__dirname, '../public/ember-index-worker.js')
  const entry = existsSync(bundled)
    ? bundled
    : require.resolve('./lib/ember-index.cjs')
  const worker = new Worker(entry, {
    env: {},
    execArgv: [],
    workerData,
    resourceLimits: {
      maxOldGenerationSizeMb: 256,
      maxYoungGenerationSizeMb: 32
    }
  })
  const messages = []
  worker.on('message', (message) => messages.push(message))
  const [exit] = await once(worker, 'exit')
  assert.equal(exit, 0)
  assert.equal(messages.length, 1)
  return messages[0]
}

test('the worker never returns parser details from untrusted data', async () => {
  await assert.rejects(
    runWorker(gitBlob('---\n1: !!js/function "do not return this string"\n')),
    { message: 'The game database could not be verified.' }
  )
})

test('the worker produces only validated triples for a full-sized update', async () => {
  const source = ['---\n']
  for (let id = 1; id <= 40000; id++) {
    source.push(
      id +
        ':\n  installDir: Game ' +
        id +
        '\n  launch:\n    - executable: game.exe\n'
    )
  }
  source.push(
    '    - executable: ../other.exe\n    - executable: game.exe\n      arguments: private\n'
  )
  const result = await runWorker(gitBlob(source.join('')))
  assert.deepEqual(Object.keys(result).sort(), ['count', 'json'])
  assert.equal(result.count, 40000)
  const rows = JSON.parse(result.json)
  assert.equal(rows.length, result.count)
  assert.deepEqual(rows.at(-1), ['40000', 'Game 40000', 'game.exe'])
  assert.doesNotMatch(result.json, /private|other\.exe/)
})
