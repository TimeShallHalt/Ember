import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { ChevronLeft, ChevronRight, Pause, Play } from 'lucide-react'
import type { GameSummary } from 'common/types/ember'
import { InstallButton, ProviderMark } from 'frontend/components/ember'
import { gameKey, gamePath, useEmber } from 'frontend/shell/useEmber'
import './HeroBanner.css'

export function GameArt({ game }: { game: GameSummary }) {
  const [failed, setFailed] = useState<string[]>([])
  const source = [game.heroUrl, game.capsuleUrl, game.coverUrl].find(
    (url) => url && !failed.includes(url)
  )
  if (!source) return null
  return (
    <img
      className="emb-hero__art"
      loading="lazy"
      width={1920}
      height={620}
      src={source}
      alt=""
      onError={() => setFailed((current) => [...current, source])}
    />
  )
}

// Fit the opaque part of a locally cached wordmark into the same reserved box.
// Only sample logos from our origin or a CDN that explicitly permits access.
function fitWordmark(image: HTMLImageElement) {
  if (
    !image.currentSrc ||
    (!image.crossOrigin &&
      (location.origin === 'null' ||
        new URL(image.currentSrc).origin !== location.origin))
  )
    return
  const canvas = document.createElement('canvas')
  const width = (canvas.width = 128)
  const height = (canvas.height = 72)
  const context = canvas.getContext('2d')
  if (!context) return
  context.drawImage(image, 0, 0, width, height)
  const pixels = context.getImageData(0, 0, width, height).data
  let left = width,
    right = 0,
    top = height,
    bottom = 0
  for (let i = 0; i < width * height; i++) {
    if (pixels[i * 4 + 3] < 110) continue
    const x = i % width,
      y = Math.floor(i / width)
    left = Math.min(left, x)
    right = Math.max(right, x + 1)
    top = Math.min(top, y)
    bottom = Math.max(bottom, y + 1)
  }
  if (right <= left || bottom <= top) return

  const aspect = image.naturalWidth / image.naturalHeight
  const boxAspect = 3
  const w = (right - left) / width
  const h = (bottom - top) / height
  const scaleY = Math.min(1 / h, boxAspect / aspect / w, 2.5)
  const scaleX = (scaleY * aspect) / boxAspect
  image.style.width = 100 * scaleX + '%'
  image.style.height = 100 * scaleY + '%'
  image.style.left = (-100 * scaleX * left) / width + '%'
  image.style.top = 100 * ((1 - scaleY * h) / 2 - (scaleY * top) / height) + '%'
}
export function GameTitle({ game }: { game: GameSummary }) {
  const [failed, setFailed] = useState<string>()
  const [original, setOriginal] = useState<string>()
  const fitRemote =
    game.logoUrl?.startsWith('https://images.gog-statics.com/') &&
    original !== game.logoUrl
  return game.logoUrl && failed !== game.logoUrl ? (
    <span className="emb-hero__wordmark">
      <img
        className="emb-hero__logo"
        key={game.logoUrl + (fitRemote ? ':anonymous' : '')}
        crossOrigin={fitRemote ? 'anonymous' : undefined}
        onLoad={(event) => fitWordmark(event.currentTarget)}
        loading="lazy"
        width={560}
        height={160}
        src={game.logoUrl}
        alt={game.title}
        onError={() =>
          fitRemote ? setOriginal(game.logoUrl) : setFailed(game.logoUrl)
        }
      />
    </span>
  ) : (
    <span>{game.title}</span>
  )
}

export function HeroBanner({ games }: { games: GameSummary[] }) {
  const { settings, providerName, prefetch } = useEmber()
  const [index, setIndex] = useState(0)
  const [paused, setPaused] = useState(false)
  const [hover, setHover] = useState(false)
  const [focus, setFocus] = useState(false)
  const [reduced, setReduced] = useState(
    () => window.matchMedia('(prefers-reduced-motion: reduce)').matches
  )
  const [hidden, setHidden] = useState(document.hidden)
  const position = games.length ? index % games.length : 0
  const game = games[position]
  const manual = reduced || settings.reduceMotion
  const auto =
    games.length > 1 && !manual && !paused && !hover && !focus && !hidden

  useEffect(() => {
    const media = window.matchMedia('(prefers-reduced-motion: reduce)')
    const onChange = () => setReduced(media.matches)
    const onVisibility = () => setHidden(document.hidden)
    media.addEventListener('change', onChange)
    document.addEventListener('visibilitychange', onVisibility)
    return () => {
      media.removeEventListener('change', onChange)
      document.removeEventListener('visibilitychange', onVisibility)
    }
  }, [])
  useEffect(() => {
    if (!auto) return
    const timer = window.setInterval(
      () => setIndex((current) => (current + 1) % games.length),
      8000
    )
    return () => window.clearInterval(timer)
  }, [auto, games.length])
  useEffect(() => {
    if (!game || (!hover && !focus)) return
    const timer = window.setTimeout(() => prefetch(game), 250)
    return () => window.clearTimeout(timer)
  }, [hover, focus, game, prefetch])

  if (!game) return null

  return (
    <section
      className="emb-hero"
      aria-label="Featured games"
      aria-roledescription="carousel"
      onMouseEnter={() => setHover(true)}
      onMouseLeave={() => setHover(false)}
      onFocus={() => setFocus(true)}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) setFocus(false)
      }}
      onKeyDown={(event) => {
        if (
          event.altKey ||
          event.ctrlKey ||
          event.metaKey ||
          event.defaultPrevented ||
          games.length === 1
        )
          return
        if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
          event.preventDefault()
          setIndex(
            (position + games.length + (event.key === 'ArrowLeft' ? -1 : 1)) %
              games.length
          )
        }
      }}
    >
      <GameArt game={game} />
      <div
        className="emb-hero__copy"
        aria-live={auto ? 'off' : 'polite'}
        aria-atomic="true"
      >
        <span className="emb-hero__pill">
          <ProviderMark provider={game.provider} size={18} />
          {providerName(game.provider)}
        </span>
        <h1>
          <Link to={gamePath(game)} aria-label={`View ${game.title}`}>
            <GameTitle game={game} />
          </Link>
        </h1>
        {game.tagline && <p>{game.tagline}</p>}
        <div className="emb-hero__actions">
          <InstallButton game={game} key={gameKey(game)} size="lg" />
        </div>
      </div>
      {games.length > 1 && (
        <div className="emb-hero__controls">
          {!manual && (
            <button
              type="button"
              className="emb-hero__pause"
              aria-label={paused ? 'Resume slideshow' : 'Pause slideshow'}
              onClick={() => setPaused(!paused)}
            >
              {paused ? (
                <Play size={14} fill="currentColor" aria-hidden />
              ) : (
                <Pause size={14} fill="currentColor" aria-hidden />
              )}
            </button>
          )}
          <div className="emb-hero__dots">
            {games.map((item, slot) => (
              <button
                type="button"
                key={gameKey(item)}
                aria-label={`Show ${item.title}`}
                aria-current={position === slot}
                onClick={() => setIndex(slot)}
              />
            ))}
          </div>
          <button
            type="button"
            aria-label="Previous featured game"
            className="emb-hero__arrow"
            onClick={() =>
              setIndex((position + games.length - 1) % games.length)
            }
          >
            <ChevronLeft aria-hidden size={22} />
          </button>
          <button
            type="button"
            aria-label="Next featured game"
            className="emb-hero__arrow"
            onClick={() => setIndex((position + 1) % games.length)}
          >
            <ChevronRight aria-hidden size={22} />
          </button>
        </div>
      )}
    </section>
  )
}
