import { execFile } from 'node:child_process'
import { realpath } from 'node:fs/promises'
import { dirname, join, sep } from 'node:path'
import { promisify } from 'node:util'
import { inDirectory, pathIsLocal } from './nativeValidation'

const run = promisify(execFile)
const limits = { windowsHide: true, timeout: 1800, maxBuffer: 256 * 1024 }

// Only match windows owned by a process inside this game's installation.
// Neither the file path nor any provider text is interpolated into a command.
const activate = [
  '$windows = @(Get-Process | Where-Object { $_.MainWindowHandle -ne 0 -and $_.Path -and $_.Path.StartsWith($env:EMBER_GAME_DIRECTORY, [StringComparison]::OrdinalIgnoreCase) })',
  'if ($windows.Count -ne 1) { exit 1 }',
  'if (-not (New-Object -ComObject WScript.Shell).AppActivate([int]$windows[0].Id)) { exit 1 }'
].join('\n')

async function focusWindows(folder: string) {
  const binary = join(
    process.env.SystemRoot || 'C:\\Windows',
    'System32',
    'WindowsPowerShell',
    'v1.0',
    'powershell.exe'
  )
  await run(binary, ['-NoProfile', '-NonInteractive', '-Command', activate], {
    ...limits,
    env: { ...process.env, EMBER_GAME_DIRECTORY: folder + sep }
  })
  return true
}

export function windowsWithPid(output: string) {
  return output.split('\n').flatMap((line) => {
    const match = /^(0x[a-f0-9]+)\s+-?\d+\s+([1-9]\d{0,9})\s+/i.exec(line)
    return match ? [{ window: match[1], pid: match[2] }] : []
  })
}

async function focusLinux(folder: string) {
  if (!process.env.DISPLAY) return false
  const binary = '/usr/bin/wmctrl'
  const { stdout } = await run(binary, ['-lp'], limits)
  for (const { window, pid } of windowsWithPid(stdout)) {
    const exe = await realpath(`/proc/${pid}/exe`).catch(() => undefined)
    if (!exe || !inDirectory(folder, exe)) continue
    await run(binary, ['-i', '-a', window], limits)
    return true
  }
  return false
}

/** Compositors can refuse focus. Never re-launch the game when that happens. */
export async function focusInstalledGame(path?: string): Promise<boolean> {
  if (!path || !pathIsLocal(path)) return false
  try {
    const folder = await realpath(path)
    if (!pathIsLocal(folder) || folder === dirname(folder)) return false
    if (process.platform === 'win32') return await focusWindows(folder)
    if (process.platform === 'linux') return await focusLinux(folder)
  } catch {
    return false
  }
  return false
}
