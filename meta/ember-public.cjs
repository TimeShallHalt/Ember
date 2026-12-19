// Only copy resources used by the desktop shell. The demo artwork and fixtures
// must never appear in a release build.
const fs = require('node:fs')
const path = require('node:path')
const root = path.resolve(__dirname, '..')
const build = path.join(root, 'build')
const source = path.join(root, 'public')
for (const filename of ['COPYING', 'NOTICE']) {
  fs.copyFileSync(path.join(root, filename), path.join(build, filename))
}
for (const filename of fs.readdirSync(source)) {
  if (
    /^(icon.*\.png|win_icon\.ico|ember\.svg|manifest\.json|game-index\.json|ember-index-worker\.js|bin|licenses)$/.test(
      filename
    )
  ) {
    fs.cpSync(path.join(source, filename), path.join(build, filename), {
      recursive: true,
      filter: (value) => !path.basename(value).startsWith('.')
    })
  }
}
for (const locale of fs.readdirSync(path.join(source, 'locales'), {
  withFileTypes: true
})) {
  if (!locale.isDirectory()) continue
  const out = path.join(build, 'locales', locale.name)
  fs.mkdirSync(out, { recursive: true })
  for (const ns of ['translation.json', 'gamepage.json', 'login.json']) {
    const file = path.join(source, 'locales', locale.name, ns)
    if (!fs.existsSync(file)) continue
    const data = JSON.parse(fs.readFileSync(file, 'utf8'))
    const output = JSON.stringify(data, (_key, value) =>
      typeof value === 'string'
        ? value.replace(
            /https?:\/\/[^\s"<>]+|\{\{[^}]+\}\}|\bheroic:\/\/|\bheroic(?: games launcher)?\b/gi,
            (word) =>
              word.startsWith('{{') || /^https?:/i.test(word)
                ? word
                : word.endsWith('://')
                  ? 'ember://'
                  : 'Ember'
          )
        : value
    )
    fs.writeFileSync(path.join(out, ns), output + '\n')
  }
}
fs.copyFileSync(
  path.join(root, 'meta', 'ember-helpers.json'),
  path.join(build, 'licenses', 'ember-helpers.json')
)
for (const font of ['archivo', 'inter']) {
  fs.copyFileSync(
    path.join(root, 'node_modules/@fontsource-variable', font, 'LICENSE'),
    path.join(build, 'LICENSE-' + font)
  )
}
if (fs.existsSync(path.join(build, 'demo')))
  throw new Error('Demo assets present in the desktop build.')
