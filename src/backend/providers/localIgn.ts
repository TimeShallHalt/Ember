import { z } from 'zod'
import type { LocalIgn } from 'common/types/ember'
import { localJson } from './localHttp'
import { isAppId } from './steamLibrary'

const term = z.object({ value: z.string().min(1).max(1024) })
// Ask for one extra record so a truncated result never looks unambiguous.
const maxBindings = 32
const result = z.object({
  results: z.object({
    bindings: z
      .array(
        z.object({
          appId: term,
          game: term,
          slug: term.optional(),
          score: term.optional(),
          platform: term.optional(),
          review: term.optional()
        })
      )
      .max(maxBindings)
  })
})

// A lookup only sends a validated public Steam ID. Repeat that constraint in
// nested OPTIONALs so WDQS can narrow the joins before resolving references.
function queryUrl(appId: string) {
  const byId = `?game wdt:P1733 "${appId}"`
  const ignReview = `${byId} ; p:P444 ?statement . ?statement pq:P447 wd:Q207708`
  const url = new URL('https://query-next.wikidata.org/sparql')
  url.searchParams.set(
    'query',
    `
    SELECT DISTINCT ?appId ?game ?slug ?score ?platform ?review WHERE {
      VALUES ?appId { "${appId}" }
      ?game wdt:P1733 ?appId .
      OPTIONAL { ?game wdt:P5385 ?slug . }
      OPTIONAL {
        ${ignReview} ; ps:P444 ?score ; wikibase:rank ?rank .
        FILTER (?rank != wikibase:DeprecatedRank)
        OPTIONAL { ?statement pq:P400 ?platform . }
        OPTIONAL {
          ${ignReview} ; prov:wasDerivedFrom ?source .
          ?source pr:P854 ?review .
        }
      }
    } LIMIT ${String(maxBindings + 1)}`
  )
  return url.href
}

// Wikidata occasionally stores a full URL where a game slug is expected.
// Rebuild both destinations on a fixed host, dropping unrelated references.
function gameUrl(raw = '') {
  const slug =
    /^(?:https?:\/\/(?:www\.)?ign\.com\/games\/)?([a-z0-9]+(?:-[a-z0-9]+)*)\/?$/.exec(
      raw
    )?.[1]
  if (
    slug &&
    !/^(feature|franchise|genre|platform|producer|publisher)$/.test(slug)
  )
    return 'https://www.ign.com/games/' + slug
  return undefined
}

function articleUrl(raw = '') {
  const article =
    /^https?:\/\/(?:www\.)?ign\.com\/articles\/((?:\d{4}\/\d{2}\/\d{2}\/)?[a-z0-9]+(?:-[a-z0-9]+)*)\/?$/.exec(
      raw
    )?.[1]
  return article ? 'https://www.ign.com/articles/' + article : undefined
}

function only(values: (string | undefined)[]) {
  const distinct = new Set(values.filter(Boolean))
  return distinct.size === 1 ? [...distinct][0] : undefined
}

function readIgn(data: unknown, appId: string): LocalIgn | undefined {
  const response = result.safeParse(data)
  if (!response.success) return
  const rows = response.data.results.bindings
  if (rows.some((row) => row.appId.value !== appId)) return
  const entity = only(rows.map((row) => row.game.value))
  const id = /^https?:\/\/www\.wikidata\.org\/entity\/(Q[1-9]\d*)$/.exec(
    entity ?? ''
  )?.[1]
  if (!id) return
  const url = only(rows.map((row) => gameUrl(row.slug?.value)))
  const reviews = rows.filter((row) =>
    /^(?:\d(?:\.\d{1,2})?|10(?:\.00?)?)\/10$/.test(row.score?.value ?? '')
  )
  // Prefer PC, Windows or Linux reviews over platform-independent scores.
  const pc = reviews.filter((row) =>
    /^https?:\/\/www\.wikidata\.org\/entity\/(?:Q16338|Q1406|Q388)$/.test(
      row.platform?.value ?? ''
    )
  )
  const best = pc.length ? pc : reviews.filter((row) => !row.platform)
  const score = only(best.map((row) => row.score?.value))
  const reviewUrl =
    score && only(best.map((row) => articleUrl(row.review?.value)))
  if (!url && !score) return
  return {
    url,
    score,
    reviewUrl,
    wikidataUrl: 'https://www.wikidata.org/wiki/' + id
  }
}

/** Read CC0 Wikidata statements without fetching or copying IGN review pages. */
export async function localIgn(
  appId: string,
  signal?: AbortSignal
): Promise<LocalIgn | undefined> {
  if (typeof appId !== 'string' || !isAppId(appId) || signal?.aborted) return
  const timeout = AbortSignal.timeout(5000)
  const request = signal ? AbortSignal.any([signal, timeout]) : timeout
  const data = await localJson(queryUrl(appId), request, 64 * 1024, {
    Accept: 'application/sparql-results+json',
    'User-Agent':
      'EmberGameLauncher/2.22.4 (https://github.com/TimeShallHalt/Ember)'
  }).catch(() => undefined)
  if (request.aborted) return
  return readIgn(data, appId)
}
