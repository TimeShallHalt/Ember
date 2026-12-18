import type { LocalDrm, LocalGameCandidate } from 'common/types/ember'
import { plainText } from './officialData'

/** Describes the matched store edition only. Local files are never inspected. */
export function localDrm({
  source,
  drmNotice
}: {
  source: LocalGameCandidate['source']
  drmNotice?: string
}): LocalDrm {
  // GOG's published policy applies specifically to its own game releases.
  // https://www.gog.com/en/about_gog
  if (source === 'gog') return { status: 'drm-free' }

  // Steam's drm_notice is a publisher disclosure about third-party DRM.
  // Silence tells us nothing about the game's other requirements.
  // https://partner.steamgames.com/doc/store/review_process
  if (source !== 'steam' || typeof drmNotice !== 'string')
    return { status: 'unknown' }
  const notice = plainText(drmNotice.replace(/<br\s*\/?>|&nbsp;/gi, ' ')).trim()
  if (
    !/\p{L}/u.test(notice) ||
    /^(?:n\/?a|none|null|false|no|unknown|tbd|not applicable)\.?$/i.test(notice)
  )
    return { status: 'unknown' }

  if (/^(?:drm[- ]free|no drm)\.?$/i.test(notice)) return { status: 'drm-free' }
  if (/^(?:no|without)\b.*\bdrm\b|\bdrm[- ]free\b/i.test(notice))
    return { status: 'unknown' }
  return { status: 'reported', notice: notice.slice(0, 240) }
}
