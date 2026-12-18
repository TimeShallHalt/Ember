import { z } from 'zod'
import type { LocalCompatibility } from 'common/types/ember'
import { localJson } from './localHttp'
import { isAppId } from './steamLibrary'

// SteamOS and Deck use distinct enums. Neither indicates a native Linux build.
const deck = ['unknown', 'unsupported', 'playable', 'verified'] as const
const steamOs = ['unknown', 'unsupported', 'compatible'] as const
const category = (length: number) =>
  z.number().int().min(0).lt(length).optional().catch(undefined)
const valveReport = z.object({
  success: z.literal(1),
  results: z.object({
    appid: z.number(),
    resolved_category: category(deck.length),
    steamos_resolved_category: category(steamOs.length)
  })
})
const communityReport = z.object({
  tier: z.enum(['platinum', 'gold', 'silver', 'bronze', 'borked', 'pending']),
  total: z.number().int().min(0).max(0xffffffff).optional().catch(undefined)
})

// Keep independent evidence when one source is down or has no report.
function report(url: string, signal: AbortSignal) {
  return localJson(url, signal, 64 * 1024).catch(() => undefined)
}

async function lookup(
  id: string,
  signal?: AbortSignal
): Promise<LocalCompatibility> {
  const timeout = AbortSignal.timeout(5000)
  const request = signal ? AbortSignal.any([signal, timeout]) : timeout
  const [steam, proton] = await Promise.all([
    report(
      'https://store.steampowered.com/saleaction/ajaxgetdeckappcompatibilityreport?nAppID=' +
        id,
      request
    ),
    report(
      'https://www.protondb.com/api/v1/reports/summaries/' + id + '.json',
      request
    )
  ])
  if (signal?.aborted) return {}

  const result: LocalCompatibility = {}
  const valve = valveReport.safeParse(steam)
  if (valve.success && valve.data.results.appid === Number(id)) {
    const { resolved_category: handheld, steamos_resolved_category: os } =
      valve.data.results
    if (handheld !== undefined) result.steamDeck = deck[handheld]
    if (os !== undefined) result.steamOs = steamOs[os]
  }
  const community = communityReport.safeParse(proton)
  if (community.success) {
    result.protonTier = community.data.tier
    if (community.data.total !== undefined)
      result.protonReports = community.data.total
  }
  return result
}

const pending = new Map<string, Promise<LocalCompatibility>>()

/** The local metadata service owns the persistent cache and paces library scans. */
export async function localCompatibility(
  appId: string,
  { offline, signal }: { offline?: boolean; signal?: AbortSignal } = {}
): Promise<LocalCompatibility> {
  if (
    offline ||
    signal?.aborted ||
    typeof appId !== 'string' ||
    !isAppId(appId)
  )
    return {}
  // A caller with its own cancellation scope must not interrupt another lookup.
  if (signal) return lookup(appId, signal)
  let active = pending.get(appId)
  if (!active) {
    active = lookup(appId).finally(() => pending.delete(appId))
    pending.set(appId, active)
  }
  return active
}
