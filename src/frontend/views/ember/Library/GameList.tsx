import { useEffect, useRef } from 'react'
import { Link } from 'react-router-dom'
import { ArrowDown, ArrowUp, Ellipsis, Heart } from 'lucide-react'
import type { GameSummary } from 'common/types/ember'
import {
  InstallButton,
  ProviderMark,
  useGameMenu
} from 'frontend/components/ember'
import { gameKey, gamePath, useEmber } from 'frontend/shell/useEmber'
import { WindowedRows } from './WindowedRows'
import { Thumbnail } from './Shared'
import { bytes, duration, type Sort } from './model'

const dates = new Intl.DateTimeFormat(undefined, {
  day: 'numeric',
  month: 'short',
  year: 'numeric'
})

function GameRow({ game }: { game: GameSummary }) {
  const { entry, primary, providerName, prefetch } = useEmber()
  const { menu, openMenu } = useGameMenu(game)
  const hoverTimer = useRef<number>()
  const details = entry(game)
  const minutes = details?.playtimeMinutes ?? game.playtimeMinutes
  const lastPlayed = details?.lastPlayed ?? game.lastPlayed
  const provider = providerName(game.provider)
  useEffect(() => () => window.clearTimeout(hoverTimer.current), [])

  return (
    <div
      className="library-row library-columns"
      onContextMenu={openMenu}
      onMouseEnter={() => {
        hoverTimer.current = window.setTimeout(() => prefetch(game), 250)
      }}
      onMouseLeave={() => window.clearTimeout(hoverTimer.current)}
    >
      <Link
        className="library-row-title"
        to={gamePath(game)}
        aria-label={[
          game.title,
          provider,
          game.installed ? 'Installed' : 'Not installed'
        ].join(', ')}
        title={game.title}
        onKeyDown={(event) => {
          if (event.key === ' ') {
            event.preventDefault()
            if (!event.repeat) void primary(game)
          }
        }}
      >
        <Thumbnail src={game.coverUrl} />
        <span>
          <strong>{game.title}</strong>
          <span className="library-mobile-provider">{provider}</span>
        </span>
        {details?.favorite && (
          <Heart size={14} fill="currentColor" aria-label="Favourite" />
        )}
      </Link>
      <span className="library-col-provider">
        <ProviderMark provider={game.provider} size={16} /> {provider}
      </span>
      <span className="library-col-size">
        {game.installed ? bytes(details?.sizeOnDisk ?? game.sizeBytes) : '—'}
      </span>
      <span className="library-col-recent">
        {lastPlayed ? dates.format(lastPlayed) : '—'}
      </span>
      <span className="library-col-playtime">
        {minutes ? duration(minutes * 60) : '—'}
      </span>
      <div className="library-row-actions">
        <InstallButton game={game} size="md" />
        <button
          type="button"
          className="library-row-menu"
          aria-label={'More options for ' + game.title}
          onClick={openMenu}
          aria-haspopup="menu"
        >
          <Ellipsis size={18} />
        </button>
      </div>
      {menu}
    </div>
  )
}

const headings = [
  ['title', 'Title'],
  ['provider', 'Provider'],
  ['size', 'On disk'],
  ['recent', 'Last played'],
  ['playtime', 'Playtime']
] as const

interface ListProps {
  games: GameSummary[]
  sort: Sort
  reverse: boolean
  onSort: (sort: Sort) => void
}

export function GameList({ games, sort, reverse, onSort }: ListProps) {
  const ascending = (sort === 'title' || sort === 'provider') !== reverse
  return (
    <div className="library-list">
      <div
        className="library-columns library-list-head"
        role="group"
        aria-label="Sort games"
      >
        {headings.map(([field, label]) => (
          <button
            type="button"
            className={'library-col-' + field}
            key={field}
            aria-label={
              label +
              (sort === field
                ? ascending
                  ? ', ascending'
                  : ', descending'
                : '')
            }
            onClick={() => onSort(field)}
          >
            {label}
            {sort === field &&
              (ascending ? <ArrowUp size={14} /> : <ArrowDown size={14} />)}
          </button>
        ))}
      </div>
      <WindowedRows
        className="library-rows"
        items={games}
        label="Games"
        itemKey={gameKey}
        rowHeight={72}
        render={(game) => <GameRow game={game} />}
      />
    </div>
  )
}
