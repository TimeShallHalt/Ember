import sanitizeHtml from 'sanitize-html'
import type { AstralGame } from './astralApi'

const gameLink =
  /^(?:https:\/\/astralgames\.net)?\/game\/([a-z0-9][a-z0-9_-]{0,199})\/?$/i

interface Card {
  title?: string
  heading?: boolean
  ambiguous?: boolean
  coverUrl?: string
}

function addTitle(card: Card, raw = '') {
  const value = raw.trim().replace(/\s+/g, ' ')
  if (!value || /^(?:download|read more|view game|view details)$/i.test(value))
    return
  if (
    raw.length > 512 ||
    /[<>\p{Cc}]/u.test(value) ||
    (card.title && value.toLowerCase() !== card.title.toLowerCase())
  ) {
    card.ambiguous = true
    return
  }
  card.title ??= value
}

function cover(src: string | undefined) {
  if (!src || src.length > 2048 || src.includes('\\')) return
  try {
    const url = new URL(src, 'https://astralgames.net')
    if (url.protocol === 'https:' && !url.username && !url.password)
      return url.href
  } catch {
    // A bad image does not invalidate a usable game link.
  }
  return undefined
}

/** Read static browse cards only. Never render the page or follow its links. */
export function catalogCards(html: string, limit: number): AstralGame[] {
  const count = Math.min(100, Math.floor(limit))
  if (!(count > 0) || Buffer.byteLength(html) > 4 * 1024 * 1024) return []
  const games = new Map<string, AstralGame>()
  let card: Card | undefined
  let anchors = 0
  let depth = 0
  // sanitize-html has no parser.stop() hook. Catch only our own early exit.
  const stop = new Error('Finished reading browse cards')

  try {
    sanitizeHtml(html, {
      allowedTags: ['a', 'img', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6'],
      allowedAttributes: { a: ['href', 'title'], img: ['src', 'alt'] },
      allowedSchemes: ['https'],
      allowProtocolRelative: false,
      nonTextTags: [
        'script',
        'style',
        'template',
        'noscript',
        'iframe',
        'textarea',
        'option',
        'svg',
        'math',
        'object',
        'title'
      ],
      onOpenTag() {
        if (++depth > 128) throw stop
      },
      onCloseTag(tag, implied) {
        depth--
        if (tag === 'a' && implied) card = undefined
      },
      // Unlike onOpenTag, transformations skip content inside nonTextTags.
      transformTags: {
        a(tagName, attribs) {
          card = ++anchors === 1 ? {} : undefined
          return { tagName, attribs }
        }
      },
      exclusiveFilter({ tag, attribs, text }) {
        if (tag === 'img') {
          if (card) {
            addTitle(card, attribs.alt)
            card.coverUrl ??= cover(attribs.src)
          }
        } else if (tag !== 'a') {
          if (card && text.trim()) {
            addTitle(card, text)
            card.heading = true
          }
        } else {
          anchors--
          const item = card
          card = undefined
          const slug = gameLink.exec(attribs.href || '')?.[1]
          if (!item || !slug || games.has(slug)) return true
          addTitle(item, attribs.title)
          // A heading separates the name from platform and size badges.
          if (!item.heading) addTitle(item, text)
          if (item.title && !item.ambiguous) {
            games.set(slug, {
              slug,
              title: item.title,
              platforms: ['windows'],
              containerId: '',
              coverUrl: item.coverUrl
            })
            if (games.size >= count) throw stop
          }
        }
        return true
      }
    })
  } catch (error) {
    if (error !== stop) throw error
  }
  return [...games.values()]
}
