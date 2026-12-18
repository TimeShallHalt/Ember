// Only an explicitly added game's display name may become a search term.
// Never fall back to a parent directory, user name or executable path.
const binarySuffix = /\.(?:exe|x86_64|x86|appimage|sh|bin)$/i
const buildSuffix =
  /(?:[ ._-]+(?:win(?:dows)?(?:32|64)|linux(?:32|64)|x86[ _-]64|x64|amd64|dx1[12]|shipping))+$/i
const genericNames = new Set([
  'game',
  'game name',
  'game launcher',
  'game client',
  'games',
  'launcher',
  'launch',
  'play',
  'play game',
  'start',
  'start game',
  'main',
  'client',
  'server',
  'app',
  'application',
  'project',
  'program',
  'bin',
  'binaries',
  'demo',
  'test',
  'unknown',
  'default',
  'run',
  'windows',
  'win',
  'linux',
  'desktop',
  'downloads',
  'users',
  'documents',
  'steam',
  'steam client',
  'epic games launcher',
  'start protected game',
  'unity player'
])
const utility =
  /(?:^| )(?:unins\d*|uninstall|install(?:er)?|setup|update(?:r)?|crash(?:handler|reportclient)?|redistributable|redist|vcredist|dxsetup|easy anti cheat|unity crash handler)(?: |$)/i
const sensitive =
  /(?:^| )(?:pass(?:word|phrase)|credentials?|auth(?:entication|orization)?|bearer|token|api ?key|private|licen[cs]e key|secret(?! of )|oauth|login|steam ?id|user ?id|id rsa)(?: |$)/i
const identifier =
  /(?:\d{5}|[a-f0-9]{16}|[a-z0-9]{28}|(?:\d{1,3}\.){3}\d{1,3}|[a-f0-9]{8}(?:[ _-][a-f0-9]{4}){3}[ _-][a-f0-9]{12})/i
const credential =
  /(?:^|[ _-])(?:gh[pousr]|github[ _-]pat|glpat|sk|xox[baprs])[ _-]|(?:AKIA|ASIA)[A-Z0-9]{16}/i

function words(name: string) {
  return name
    .replace(/[_-]+/g, ' ')
    .replace(/(\p{Ll})(\p{Lu})/gu, '$1 $2')
    .replace(/(\p{Lu})(\p{Lu}\p{Ll})/gu, '$1 $2')
    .replace(/(\p{L})(\p{N})/gu, '$1 $2')
    .replace(/\s+/g, ' ')
    .trim()
}

function safeName(value: string): string | undefined {
  if (typeof value !== 'string' || value.length > 120 || /\p{C}/u.test(value))
    return
  const name = value.replace(/[™®©]/g, '').normalize('NFKC').trim()
  if (
    !/^[\p{L}\p{M}\p{N} ._'’&+:!()–—-]+$/u.test(name) ||
    /(?:^[.-]|^[A-Za-z]:|\.\.|:\S|\.(?:com|net|org|json|txt|ini|log|pem|key|env|config)\b)/i.test(
      name
    ) ||
    identifier.test(name) ||
    credential.test(name)
  )
    return

  const title = words(name.replace(binarySuffix, '').replace(buildSuffix, ''))
  const plain = title.replace(/[^\p{L}\p{N}]+/gu, ' ').trim()
  const base = plain
    .toLowerCase()
    .replace(/^(?:my|new|unknown|local|sample|test|the|a) /, '')
    .replace(/ \d+$/, '')
  if (
    binarySuffix.test(title) ||
    !/\p{L}/u.test(plain) ||
    (plain.replace(/ /g, '').length < 3 &&
      !/[\p{Script=Han}\p{Script=Hangul}]{2}/u.test(plain)) ||
    genericNames.has(base) ||
    utility.test(plain) ||
    sensitive.test(plain)
  )
    return
  return title
}

/** Recover spacing from the install folder only when every letter already
 * occurs in the imported title, in the same order. No path goes online. */
export function localSearchTitle(
  title: string,
  executable?: string
): string | undefined {
  const query = safeName(title)
  if (!query || !executable || query.includes(' ')) return query
  const folder = executable.split(/[\\/]/).at(-2)
  const spaced = folder && safeName(folder)
  return spaced &&
    spaced.replace(/ /g, '').toLowerCase() === query.toLowerCase()
    ? spaced
    : query
}

const sequels = new Map([
  ['ii', '2'],
  ['iii', '3'],
  ['iv', '4'],
  ['v', '5'],
  ['vi', '6'],
  ['vii', '7'],
  ['viii', '8'],
  ['ix', '9']
])

// Fold typography and word boundaries but retain every subtitle, year, edition
// and number. "X" can be a distinct series (Mega Man X versus Mega Man 10).
function identity(title: string) {
  return title
    .replace(/[™®©]/g, '')
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .trim()
    .replace(
      /\s+([iv]+|ix)$/u,
      (_, suffix: string) => sequels.get(suffix) ?? suffix
    )
    .replace(/(\p{N}+)/gu, '#$1#')
    .replace(/[^\p{L}\p{N}#+&]/gu, '')
}

export function sameLocalTitle(query: string, candidate: string): boolean {
  const title = safeName(query)
  return Boolean(
    title &&
    typeof candidate === 'string' &&
    candidate.length <= 250 &&
    identity(title) === identity(candidate)
  )
}

/** One source at a time. An ambiguous result is never resolved by ranking. */
export function matchLocalTitle<T extends { title: string }>(
  query: string,
  candidates: readonly T[]
): T | undefined {
  let selected: T | undefined
  for (const candidate of candidates) {
    if (!sameLocalTitle(query, candidate.title)) continue
    if (selected) return
    selected = candidate
  }
  return selected
}
