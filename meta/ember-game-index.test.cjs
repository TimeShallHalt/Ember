const assert = require('node:assert/strict')
const { test } = require('node:test')
const { existsSync } = require('node:fs')
const fs = require('node:fs/promises')
const { join } = require('node:path')
const { buildIndex, ensureIndex } = require('./ember-game-index.cjs')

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
