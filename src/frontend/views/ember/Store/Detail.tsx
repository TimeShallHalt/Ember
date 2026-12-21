import { useEffect, useRef, useState } from 'react'
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { ArrowLeft, Clock, History, PackageOpen, Trophy } from 'lucide-react'
import type { GameDetail, ProviderId } from 'common/types/ember'
import {
  EmptyState,
  ErrorState,
  InstallButton,
  ProviderMark,
  Tabs
} from 'frontend/components/ember'
import { gameKey, useEmber } from 'frontend/shell/useEmber'
import { Thumbnail, useViewportWidth } from '../Library/Shared'
import { WindowedRows } from '../Library/WindowedRows'
import { GameArt, GameTitle } from './HeroBanner'
import { ConnectPanel, StoreLoading } from './Home'
import { AchievementProgress, Badge, Overview } from './Overview'
import { GamePreferences } from './GamePreferences'
import { dateLabel, durationLabel } from './storefront'
import { customizeGame } from 'frontend/shell/engine'
import './Detail.css'

function GameHeader({ game }: { game: GameDetail }) {
  const { providerName } = useEmber()
  const navigate = useNavigate()
  const year = game.releaseDate?.match(/\b\d{4}\b/)?.[0]
  return (
    <header className="emb-hero emb-detail__header">
      <GameArt game={game} />
      <button
        type="button"
        aria-label="Back"
        className="emb-detail__back"
        onClick={() => {
          if (((window.history.state as { idx?: number } | null)?.idx ?? 0) > 0)
            navigate(-1)
          else navigate('/', { replace: true })
        }}
      >
        <ArrowLeft size={20} aria-hidden />
      </button>
      <div className="emb-hero__copy">
        <h1>
          <GameTitle game={game} />
        </h1>
        <div className="emb-detail__meta">
          {game.developers.length > 0 && (
            <span>{game.developers.join(', ')}</span>
          )}
          {year && <span>{year}</span>}
          <span className="emb-detail__provider">
            <ProviderMark provider={game.provider} size={18} />
            {providerName(game.provider)}
          </span>
        </div>
        <div className="emb-hero__actions">
          <InstallButton game={game} size="lg" />
        </div>
      </div>
    </header>
  )
}

function Dlc({ game }: { game: GameDetail }) {
  const { games } = useEmber()
  if (!game.dlc?.length)
    return (
      <EmptyState
        icon={<PackageOpen size={36} />}
        title="No DLC for this title."
      />
    )
  const current = new Map(games.map((item) => [gameKey(item), item]))
  return (
    <WindowedRows
      items={game.dlc}
      label="DLC"
      className="emb-detail__dlc"
      itemKey={gameKey}
      rowHeight={88}
      render={(item) => {
        const dlc = current.get(gameKey(item)) ?? item
        return (
          <div className="emb-detail__dlc-row">
            <Thumbnail src={dlc.coverUrl ?? game.coverUrl} />
            <strong>{dlc.title}</strong>
            {dlc.owned && <span>{dlc.installed ? 'Installed' : 'Owned'}</span>}
            {!dlc.installed && <InstallButton game={dlc} />}
          </div>
        )
      }}
    />
  )
}

function Achievements({ game }: { game: GameDetail }) {
  const width = useViewportWidth()
  const summary = game.achievements
  if (!summary?.total)
    return (
      <EmptyState
        icon={<Trophy size={36} />}
        title="Achievements aren't available for this game."
      />
    )
  const awards = [...(summary.recent ?? [])].sort(
    (a, b) =>
      Number(b.unlocked) - Number(a.unlocked) ||
      (b.unlockedAt ?? 0) - (a.unlockedAt ?? 0)
  )
  return (
    <section className="emb-detail__achievements">
      <AchievementProgress summary={summary} />
      <WindowedRows
        items={awards}
        itemKey={(item) => item.id}
        label="Achievements"
        className="emb-detail__awards"
        gap={16}
        columns={width >= 1350 ? 3 : width >= 850 ? 2 : 1}
        rowHeight={96}
        render={(award) => (
          <article className="emb-detail__award" data-locked={!award.unlocked}>
            <Badge award={award} />
            <div>
              <strong>{award.name}</strong>
              {award.description && (
                <span title={award.description}>{award.description}</span>
              )}
              <small>
                {!award.unlocked
                  ? 'Locked'
                  : award.unlockedAt
                    ? 'Unlocked · ' + dateLabel(award.unlockedAt)
                    : 'Unlocked'}
              </small>
            </div>
          </article>
        )}
      />
    </section>
  )
}

function Activity({ game }: { game: GameDetail }) {
  const { entry } = useEmber()
  const record = entry(game)
  const playtime = record?.playtimeMinutes || game.playtimeMinutes || 0
  const lastPlayed = record?.lastPlayed || game.lastPlayed
  const sessions = [...(game.sessions ?? [])].sort((a, b) => b.date - a.date)
  const events = [...(game.events ?? [])].sort((a, b) => b.date - a.date)
  if (!playtime && !lastPlayed && !sessions.length && !events.length) {
    return <EmptyState icon={<History size={36} />} title="No activity yet." />
  }
  return (
    <section className="emb-detail__activity">
      <div className="emb-detail__stats">
        <Clock size={28} aria-hidden />
        <div>
          <span>Total playtime</span>
          <strong>{durationLabel(playtime)}</strong>
        </div>
        {lastPlayed && (
          <div>
            <span>Last played</span>
            <strong>{dateLabel(lastPlayed, true)}</strong>
          </div>
        )}
      </div>
      {!!sessions.length && (
        <section>
          <h2>Play sessions</h2>
          <div role="table" aria-label="Play sessions">
            <div role="row" className="emb-detail__activity-row">
              <strong role="columnheader">Date</strong>
              <strong role="columnheader">Duration</strong>
            </div>
            <WindowedRows
              tableRows
              items={sessions}
              className="emb-detail__sessions"
              label="Session history"
              rowHeight={48}
              itemKey={(session) => String(session.date)}
              render={(session) => (
                <div role="row" className="emb-detail__activity-row">
                  <span role="cell">{dateLabel(session.date, true)}</span>
                  <span role="cell">
                    {durationLabel(session.durationMinutes)}
                  </span>
                </div>
              )}
            />
          </div>
        </section>
      )}
      {!!events.length && (
        <section>
          <h2>Install history</h2>
          <WindowedRows
            items={events}
            className="emb-detail__events"
            label="Install history"
            rowHeight={48}
            itemKey={(event) => event.label + event.date}
            render={(event) => (
              <div className="emb-detail__activity-row">
                <span>{dateLabel(event.date, true)}</span>
                <span>{event.label}</span>
              </div>
            )}
          />
        </section>
      )}
    </section>
  )
}

const tabs = [
  { value: 'overview', label: 'Overview' },
  { value: 'dlc', label: 'DLC' },
  { value: 'achievements', label: 'Achievements' },
  { value: 'activity', label: 'Activity' },
  { value: 'settings', label: 'Settings' }
]

function DetailsPage({ provider, id }: { provider: ProviderId; id: string }) {
  const { games, detail, offline, edits } = useEmber()
  const [response, setResponse] = useState<GameDetail | 'error'>()
  const [attempt, setAttempt] = useState(0)
  const [search, setSearch] = useSearchParams()
  const panel = useRef<HTMLDivElement>(null)
  const summary = games.find(
    (item) => item.provider === provider && item.id === id
  )
  // A match can arrive after the page opens. Download ticks also replace
  // summary objects, so only refetch when this game's metadata changes.
  const revision = summary?.localInfo?.revision
  useEffect(() => {
    let active = true
    detail({ provider, id }).then(
      (data) => {
        if (active) setResponse(data)
      },
      () => {
        if (active) setResponse('error')
      }
    )
    return () => {
      active = false
    }
  }, [detail, provider, id, attempt, revision])

  if (!response) return <StoreLoading detail />
  const retry = () => {
    setResponse(undefined)
    setAttempt((value) => value + 1)
  }
  if (response === 'error') {
    return (
      <div className="emb-detail">
        {summary && (
          <GameHeader
            game={{
              ...summary,
              description: '',
              developers: [],
              publishers: [],
              genres: [],
              languages: [],
              gallery: []
            }}
          />
        )}
        <ErrorState
          title={
            offline
              ? 'Game details are unavailable offline.'
              : 'This store is unreachable right now.'
          }
          onRetry={retry}
        />
      </div>
    )
  }
  const game = customizeGame(
    {
      ...response,
      ...summary,
      title: response.title || summary?.title || id,
      tags: response.tags.length ? response.tags : (summary?.tags ?? []),
      heroUrl: response.heroUrl || summary?.heroUrl,
      logoUrl: response.logoUrl || summary?.logoUrl
    },
    edits(response)
  )
  const available = tabs.filter(
    (tab) => tab.value !== 'settings' || game.installed
  )
  const selected =
    available.find((tab) => tab.value === search.get('tab')) ?? tabs[0]
  const selectTab = (tab: string) => {
    const content = panel.current
    const viewport = content?.closest('.ember-main')
    if (content && viewport) {
      // A sticky tab can be reached from halfway down a long overview.
      // Keep its position, while showing the start of the new panel.
      const bar = content.previousElementSibling
      const clipped =
        content.getBoundingClientRect().top -
        (bar?.getBoundingClientRect().bottom ?? 0)
      if (clipped < 0) viewport.scrollBy(0, clipped)
    }
    setSearch(tab === 'overview' ? {} : { tab }, { replace: true })
  }

  return (
    <article className="emb-detail">
      <GameHeader game={game} />
      <div className="emb-detail__tabs">
        <Tabs
          label="Game information"
          items={available.map((tab) => ({
            ...tab,
            controls: 'emb-detail-panel'
          }))}
          value={selected.value}
          onChange={selectTab}
        />
      </div>
      <div
        id="emb-detail-panel"
        ref={panel}
        role="tabpanel"
        aria-label={selected.label}
        tabIndex={0}
      >
        {selected.value === 'overview' && (
          <Overview
            game={game}
            showAchievements={() => selectTab('achievements')}
          />
        )}
        {selected.value === 'dlc' && <Dlc game={game} />}
        {selected.value === 'achievements' && <Achievements game={game} />}
        {selected.value === 'activity' && <Activity game={game} />}
        {selected.value === 'settings' && <GamePreferences game={game} />}
      </div>
    </article>
  )
}

export function Detail() {
  const { provider, gameId } = useParams()
  const { accounts, status, refresh, games } = useEmber()
  const account = accounts.find((item) => item.provider === provider)
  if (status === 'loading') return <StoreLoading detail />
  if (status === 'error')
    return <ErrorState onRetry={() => refresh(account?.provider)} />
  if (
    account &&
    !account.connected &&
    !(
      (account.provider === 'steam' ||
        (account.provider === 'epic' && gameId?.startsWith('offer-'))) &&
      account.capabilities.includes('store')
    ) &&
    !games.some((game) => game.provider === provider && game.id === gameId)
  ) {
    return (
      <section className="emb-store">
        <ConnectPanel provider={account.provider} />
      </section>
    )
  }
  if (!account || !gameId || status === 'empty')
    return (
      <EmptyState
        title="Game unavailable."
        action={<Link to="/library">View library</Link>}
      />
    )
  return (
    <DetailsPage
      key={account.provider + ':' + gameId}
      provider={account.provider}
      id={gameId}
    />
  )
}
