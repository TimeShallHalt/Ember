import { useEffect, useRef, useState, type MouseEventHandler } from 'react'
import { Link } from 'react-router-dom'
import { Clock3, Ellipsis, Gamepad2, Heart } from 'lucide-react'
import cn from 'classnames'
import type { GameSummary } from 'common/types/ember'
import { gamePath, useEmber } from 'frontend/shell/useEmber'
import { Button } from './Controls'
import { Skeleton } from './Feedback'
import { useGameMenu } from './GameMenu'
import { InstallButton } from './InstallButton'
import { PriceTag, ProviderMark } from './Metadata'

interface LayoutProps {
  variant?: 'portrait' | 'wide'
  className?: string
}

interface CardProps extends LayoutProps {
  game: GameSummary
  skeleton?: false
  showDiscount?: boolean
  onContextMenu?: MouseEventHandler<HTMLElement>
}

export type GameCardProps = CardProps | (LayoutProps & { skeleton: true })

export function GameCard(props: GameCardProps) {
  if (props.skeleton)
    return (
      <div
        aria-hidden="true"
        className={cn(
          'e-card',
          `e-card--${props.variant ?? 'portrait'}`,
          props.className
        )}
      >
        <Skeleton className="e-card__art" variant="card" />
        <div className="e-card__caption">
          <Skeleton style={{ width: '78%' }} />
          <Skeleton style={{ width: '45%' }} />
        </div>
      </div>
    )
  return <GameTile {...props} />
}

function GameTile({
  game,
  variant = 'portrait',
  className,
  showDiscount = true,
  onContextMenu
}: CardProps) {
  const app = useEmber()
  const { menu, openMenu, isOpen } = useGameMenu(game)
  const prefetch = useRef<number>()
  const wide = variant === 'wide'
  const entry = app.entry(game)
  const name = app.providerName(game.provider)
  const minutes = Math.round(
    entry?.playtimeMinutes ?? game.playtimeMinutes ?? 0
  )
  const time =
    minutes < 60
      ? `${minutes}m`
      : `${Math.floor(minutes / 60)}h ${minutes % 60}m`
  const discount =
    showDiscount &&
    !game.owned &&
    game.price?.available &&
    game.price.discountPercent
  const url = wide
    ? game.capsuleUrl || game.heroUrl || game.coverUrl
    : game.coverUrl || game.capsuleUrl
  const [failed, setFailed] = useState<string>()
  const menuHandler = onContextMenu ?? openMenu
  useEffect(() => () => window.clearTimeout(prefetch.current), [])
  return (
    <article
      className={cn('e-card', `e-card--${variant}`, className, {
        'e-card--open': isOpen
      })}
      onContextMenu={menuHandler}
      onMouseEnter={() => {
        prefetch.current = window.setTimeout(() => app.prefetch(game), 250)
      }}
      onMouseLeave={() => window.clearTimeout(prefetch.current)}
    >
      <Link
        to={gamePath(game)}
        aria-label={`${game.title}, ${name}, ${game.installed ? 'Installed' : 'Not installed'}`}
        className="e-card__link"
        onKeyDown={(event) => {
          if (event.key !== ' ') return
          event.preventDefault()
          if (!event.repeat) void app.primary(game)
        }}
      >
        <span className="e-card__art">
          {url && failed !== url ? (
            <img
              loading="lazy"
              decoding="async"
              alt=""
              width={wide ? 320 : 220}
              height={wide ? 180 : 293}
              src={url}
              onError={() => setFailed(url)}
            />
          ) : (
            <Gamepad2 size={44} strokeWidth={1.4} aria-hidden />
          )}
          {discount && discount > 0 ? (
            <span className="e-discount">−{discount}%</span>
          ) : null}
          {entry?.favorite && (
            <span className="e-card__favorite">
              <Heart size={16} fill="currentColor" aria-label="Favourite" />
            </span>
          )}
        </span>
        <span className="e-card__caption">
          <strong>{game.title}</strong>
          <span className="e-card__meta">
            <ProviderMark provider={game.provider} size={17} />
            {wide && minutes > 0 ? (
              <span className="e-card__played">
                <Clock3 size={13} /> {time}
              </span>
            ) : (
              <span className="e-card__provider">{name}</span>
            )}
            {game.installed ? (
              <span className="e-card__installed">Installed</span>
            ) : (
              !game.owned && <PriceTag price={game.price} hideDiscount />
            )}
          </span>
        </span>
      </Link>
      <div className="e-card__actions">
        {!wide && minutes > 0 && (
          <span className="e-card__played">
            <Clock3 size={13} />
            {time}
            <span>played</span>
          </span>
        )}
        <InstallButton game={game} size="sm" />
        <Button
          variant="secondary"
          size="sm"
          aria-label={`More actions for ${game.title}`}
          aria-haspopup="menu"
          aria-expanded={isOpen}
          onClick={menuHandler}
        >
          <Ellipsis size={18} />
        </Button>
      </div>
      {menu}
    </article>
  )
}
