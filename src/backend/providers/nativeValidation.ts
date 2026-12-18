import { isAbsolute, relative, sep } from 'node:path'
import { z } from 'zod'

const text = z
  .string()
  .max(4096)
  .refine((v) => !v.includes('\0'))
const rate = z.number().int().min(0).max(1_000_000_000)
const time = z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/)
const providerName = z.string().regex(/^[a-z][a-z0-9-]{0,49}$/)

// API keys are accepted separately and never serialized with exportable preferences.
export const settingsPatch = z
  .object({
    localMetadata: z.boolean(),
    language: z.string().regex(/^[A-Za-z]{2,3}(?:[-_][A-Za-z0-9]{2,8})*$/),
    startOnBoot: z.boolean(),
    minimiseToTray: z.boolean(),
    closeBehaviour: z.enum(['quit', 'minimise']),
    defaultView: z.enum(['home', 'library']),
    bandwidthSchedule: z.object({
      enabled: z.boolean(),
      start: time,
      end: time,
      limitBps: rate
    }),
    logLevel: z.enum(['error', 'warn', 'info', 'debug']),
    theme: z.enum(['dark', 'midnight', 'contrast']),
    accent: z.enum(['ember', 'mint', 'azure', 'magenta', 'amber']),
    cardSize: z.enum(['compact', 'standard', 'large']),
    libraryView: z.enum(['grid', 'list']),
    reduceMotion: z.boolean(),
    uiScale: z.number().min(90).max(125),
    downloadPathByProvider: z.record(providerName, text),
    concurrentDownloads: z.number().int().min(1).max(6),
    speedLimitBps: rate,
    autoUpdatePolicy: z.enum(['off', 'notify', 'auto']),
    onboardingComplete: z.boolean()
  })
  .partial()

export const launchPatch = z
  .object({
    executable: text,
    arguments: text,
    wineVersion: text,
    prefix: text,
    environment: z.record(z.string().regex(/^[A-Za-z_][A-Za-z_0-9]*$/), text),
    mangoHud: z.boolean(),
    gameMode: z.boolean(),
    gamescope: z.boolean(),
    resolution: z
      .string()
      .regex(/^(?:\d{2,5}\s*[x×]\s*\d{2,5}|native|auto)?$/i),
    fullscreen: z.boolean()
  })
  .partial()
  .strict()

export const gameId = z
  .string()
  .min(1)
  .max(250)
  .refine(
    (id) => !['.', '..', '__proto__', 'constructor', 'prototype'].includes(id)
  )
  .refine((id) => !/[\\/:]/.test(id) && !id.includes('\0'))

export const scanFolders = z.array(text).max(100)
export const searchText = text
export const pathIsLocal = (value: string): boolean =>
  isAbsolute(value) && !/^[/\\]{2}/.test(value) && !value.includes('\0')

export function inDirectory(parent: string, path: string): boolean {
  const offset = relative(parent, path)
  return (
    !!offset &&
    !isAbsolute(offset) &&
    offset !== '..' &&
    !offset.startsWith('..' + sep)
  )
}

export const steamManaged = (path: string): boolean =>
  /(^|[\\/])steamapps([\\/]|$)/i.test(path)
