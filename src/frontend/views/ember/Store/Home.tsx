import { useMemo, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import {
  ArrowRight,
  FolderPlus,
  LibraryBig,
  Store as Shop,
  WifiOff
} from 'lucide-react'
import type { GameSummary, ProviderId } from 'common/types/ember'
import {
  Button,
  EmptyState,
  ErrorState,
  GameCard,
  InstallButton,
  ProviderMark,
  Shelf,
  Skeleton
} from 'frontend/components/ember'
import { gameKey, gamePath, useEmber } from 'frontend/shell/useEmber'
import { HeroBanner } from './HeroBanner'
import { storeSections } from './storefront'
import './Home.css'

export function StoreLoading({ detail = false }: { detail?: boolean }) {
  return (
    <section
      className="emb-store"
      aria-label={detail ? 'Loading game details' : 'Loading store'}
      aria-busy="true"
    >
      <Skeleton
        variant="hero"
        className={
          detail ? 'emb-store__skeleton-detail' : 'emb-store__skeleton-hero'
        }
      />
      {detail ? (
        <>
          <Skeleton variant="row" />
          <Skeleton variant="text" />
          <Skeleton variant="text" />
        </>
      ) : (
        ['wide', 'portrait'].map((shape) => (
          <div
            className={'emb-store__loading emb-store__loading--' + shape}
            key={shape}
          >
            <Skeleton className="emb-store__skeleton-title" />
            <div>
              {Array.from({ length: 6 }, (_, index) => (
                <Skeleton variant="card" key={index} />
              ))}
            </div>
          </div>
        ))
      )}
    </section>
  )
}

export function ConnectPanel({ provider }: { provider?: ProviderId }) {
  const { accounts, providerName, connect, native, offline, toast } = useEmber()
  const [busy, setBusy] = useState<ProviderId>()
  const options = accounts.filter(
    (account) =>
      (!provider || account.provider === provider) &&
      !account.connected &&
      account.provider !== 'local' &&
      account.capabilities.includes('library')
  )
  return (
    <EmptyState
      className="emb-store__connect"
      icon={offline ? <WifiOff size={40} /> : <LibraryBig size={40} />}
      title={
        offline
          ? 'No cached games available.'
          : 'Connect an account to see your library'
      }
      action={
        <div className="emb-store__connect-buttons">
          {!offline &&
            options.map((account) => (
              <Button
                key={account.provider}
                variant="secondary"
                disabled={!!busy}
                onClick={async () => {
                  setBusy(account.provider)
                  try {
                    await connect(account.provider)
                  } catch {
                    toast(
                      "Couldn't connect. Try again, or check the account settings.",
                      true
                    )
                  } finally {
                    setBusy(undefined)
                  }
                }}
              >
                <ProviderMark provider={account.provider} />
                {busy === account.provider
                  ? 'Connecting…'
                  : providerName(account.provider)}
              </Button>
            ))}
          {!provider && (
            <Button
              variant="secondary"
              onClick={() =>
                native('add-local')
                  .then((message) => {
                    if (message) toast(message)
                  })
                  .catch(() => toast('Couldn’t add this game.', true))
              }
            >
              <FolderPlus size={18} aria-hidden /> Add a game
            </Button>
          )}
          {(!options.length || offline) && (
            <Link to="/settings/integrations">Manage accounts</Link>
          )}
        </div>
      }
    />
  )
}

function GameShelf({
  games,
  title,
  wide = false
}: {
  games: GameSummary[]
  title: string
  wide?: boolean
}) {
  if (!games.length) return null
  return (
    <Shelf title={title}>
      {games.map((game) => (
        <GameCard
          game={game}
          key={gameKey(game)}
          showDiscount={title === 'Deals'}
          variant={wide ? 'wide' : 'portrait'}
        />
      ))}
    </Shelf>
  )
}

function Storefront({ provider }: { provider?: ProviderId }) {
  const {
    games,
    entries,
    accounts,
    status,
    refresh,
    providerName,
    can,
    offline
  } = useEmber()
  const data = useMemo(
    () => storeSections(accounts, games, entries, provider),
    [games, accounts, entries, provider]
  )
  const stores = data.connected.filter((account) =>
    can(account.provider, 'store')
  )
  const updates = data.updates.filter((game) => can(game.provider, 'update'))

  if (status === 'loading') return <StoreLoading />
  if (status === 'error')
    return <ErrorState onRetry={() => refresh(provider)} />
  if (
    !data.connected.length ||
    (!data.games.length &&
      data.connected.every((account) => account.provider === 'local'))
  )
    return (
      <section className="emb-store">
        <ConnectPanel provider={provider} />
      </section>
    )

  return (
    <div className="emb-store">
      {provider && (
        <header className="emb-store__header">
          <h2>
            <ProviderMark provider={provider} size={30} />
            {providerName(provider)}
          </h2>
          <Link to={'/library?provider=' + provider}>
            View library <ArrowRight size={18} aria-hidden />
          </Link>
        </header>
      )}
      {data.slides.length > 0 ? (
        <HeroBanner games={data.slides} />
      ) : (
        <EmptyState
          icon={offline ? <WifiOff size={40} /> : <Shop size={40} />}
          title={
            offline ? 'No cached games available.' : 'No games available yet.'
          }
          action={
            <Button variant="secondary" onClick={() => refresh(provider)}>
              Refresh library
            </Button>
          }
        />
      )}
      <GameShelf title="Continue playing" games={data.history} wide />
      <GameShelf title="Deals" games={data.deals} />
      <GameShelf title="New & trending" games={data.trending} />
      {provider && (
        <GameShelf
          title="From your library"
          games={data.games
            .filter((game) => game.owned || game.installed)
            .slice(0, 20)}
        />
      )}
      {!provider && stores.length > 0 && (
        <Shelf title="Your stores">
          {stores.map((account) => {
            const count = data.owned.get(account.provider) ?? 0
            return (
              <Link
                className="emb-store__tile"
                key={account.provider}
                to={'/store/' + account.provider}
              >
                <ProviderMark provider={account.provider} size={36} />
                <span>
                  <strong>{providerName(account.provider)}</strong>
                  <small>
                    {count.toLocaleString()} {count === 1 ? 'game' : 'games'}{' '}
                    owned
                  </small>
                </span>
                <span className="emb-store__browse">
                  Browse <ArrowRight size={16} aria-hidden />
                </span>
              </Link>
            )
          })}
        </Shelf>
      )}
      {updates.length > 0 && (
        <Shelf title="Recently updated">
          {updates.map((game) => (
            <div
              key={gameKey(game)}
              className="emb-store__tile emb-store__update"
            >
              <Link to={gamePath(game)}>
                {game.coverUrl && (
                  <img
                    width={40}
                    height={53}
                    loading="lazy"
                    alt=""
                    src={game.coverUrl}
                  />
                )}
                <strong>{game.title}</strong>
              </Link>
              <InstallButton game={game} size="sm" />
            </div>
          ))}
        </Shelf>
      )}
    </div>
  )
}

export function Home() {
  return <Storefront />
}

export function Store() {
  const { provider } = useParams()
  const { accounts, status } = useEmber()
  const store = accounts.find(
    (account) =>
      account.provider === provider && account.capabilities.includes('store')
  )
  if (status === 'loading') return <StoreLoading />
  if (!store)
    return (
      <EmptyState
        title="This store is unavailable."
        action={<Link to="/">Go home</Link>}
      />
    )
  return <Storefront key={store.provider} provider={store.provider} />
}
