const keyPattern = /^[A-Za-z_][A-Za-z_0-9]*$/

export function parseVariables(text: string) {
  const variables = new Map<string, string>()
  for (const line of text.split(/\r?\n/)) {
    if (!line.trim()) continue
    const divider = line.indexOf('=')
    const name = line.slice(0, divider).trim()
    if (
      divider < 1 ||
      !keyPattern.test(name) ||
      name === '__proto__' ||
      variables.has(name)
    ) {
      throw new Error('Use one unique NAME=value pair per line.')
    }
    const value = line.slice(divider + 1)
    if (value.length > 4096 || value.includes('\0'))
      throw new Error('Check the environment variable value.')
    variables.set(name, value)
  }
  return Object.fromEntries(variables)
}

export function formatVariables(variables: Record<string, string> = {}) {
  return Object.entries(variables)
    .map(([name, value]) => name + '=' + value)
    .join('\n')
}
