import { randomUUID } from 'node:crypto'
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { app, safeStorage } from 'electron'

function directory() {
  return join(app.getPath('userData'), 'providers', 'steam')
}

async function write(name: string, data: Buffer | string) {
  const dir = directory()
  await mkdir(dir, { recursive: true, mode: 0o700 })
  const temp = join(dir, randomUUID() + '.tmp')
  try {
    await writeFile(temp, data, { mode: 0o600, flag: 'wx' })
    await rename(temp, join(dir, name))
  } finally {
    await rm(temp, { force: true })
  }
}

export async function readData(name: string): Promise<unknown> {
  try {
    return JSON.parse(
      await readFile(join(directory(), name), 'utf8')
    ) as unknown
  } catch {
    return undefined
  }
}

export function saveData(name: string, value: unknown): Promise<void> {
  return write(name, JSON.stringify(value))
}

export function forgetData(name: string): Promise<void> {
  return rm(join(directory(), name), { force: true })
}

function hasKeyring(): boolean {
  return (
    safeStorage.isEncryptionAvailable() &&
    (process.platform !== 'linux' ||
      !['basic_text', 'unknown'].includes(
        safeStorage.getSelectedStorageBackend()
      ))
  )
}

// Never put a user key into exportable settings or a plaintext fallback file.
let sessionOnlyKey: string | undefined
const secretName = 'webapi.bin'
const keyPattern = /^[A-Fa-f0-9]{32}$/

export async function saveSteamKey(input: string): Promise<void> {
  const key = input.trim()
  if (key && !keyPattern.test(key))
    throw new Error('Enter a valid Steam Web API key.')
  if (!key || !hasKeyring()) {
    await forgetData(secretName)
    sessionOnlyKey = key || undefined
    return
  }
  await write(secretName, safeStorage.encryptString(key))
  sessionOnlyKey = undefined
}

export async function readSteamKey(): Promise<string | undefined> {
  if (sessionOnlyKey) return sessionOnlyKey
  try {
    const data = await readFile(join(directory(), secretName))
    if (!hasKeyring()) return
    const key = safeStorage.decryptString(data)
    return keyPattern.test(key) ? key : undefined
  } catch {
    return undefined
  }
}

export async function hasSteamKey(): Promise<boolean> {
  return Boolean(await readSteamKey())
}
