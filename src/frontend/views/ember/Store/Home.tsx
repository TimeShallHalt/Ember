import { useEffect, useMemo, useRef, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import {
  ArrowRight,
  FolderPlus,
  LibraryBig,
  Search,
  Store as Shop,
  WifiOff
} from 'lucide-react'
import { steamSignInMessage } from 'common/steamSignIn'
import { publicStores } from 'common/stores'
import type { Account, GameSummary, ProviderId } from 'common/types/ember'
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
import { GameGrid } from '../Library/GameGrid'
import { HeroBanner } from './HeroBanner'
import { catalogMatches, storeSections } from './storefront'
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
                  } catch (error) {
                    const reason =
                      account.provider === 'steam'
                        ? steamSignInMessage(error)
                        : undefined
                    toast(
                      reason ??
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

function Catalog({
  account,
  games,
  installed
}: {
  account: Account
  games: GameSummary[]
  installed: GameSummary[]
}) {
  const { provider } = account
  const { search, offline, providerName, refresh } = useEmber()
  const [query, setQuery] = useState('')
  const [result, setResult] = useState<GameSummary[] | 'loading' | 'error'>()
  const request = useRef<AbortController>()
  const term = query.trim()
  const matches = useMemo(
    () =>
      catalogMatches(
        provider,
        games,
        term,
        Array.isArray(result) ? result : []
      ),
    [games, provider, term, result]
  )
  useEffect(() => () => request.current?.abort(), [])

  function changeQuery(value: string) {
    request.current?.abort()
    setQuery(value)
    setResult(undefined)
  }

  async function searchStore() {
    if (!term || offline || result === 'loading') return
    const { signal } = (request.current = new AbortController())
    setResult('loading')
    try {
      const found = await search(term, signal, provider)
      if (!signal.aborted) setResult(found)
    } catch {
      if (!signal.aborted) setResult('error')
    }
  }

  const empty =
    !matches.length && !term && !account.catalogError && !account.syncing

  function noResults() {
    if (result === 'loading') return 'Searching the store…'
    if (result) return 'No games found.'
    return offline
      ? 'No matching cached games.'
      : 'No matches here. Search the store for more games.'
  }

  return (
    <>
      <GameShelf title="From your library" games={installed.slice(0, 20)} />
      <section aria-label="Browse games">
        <form
          className="emb-store__catalog"
          onSubmit={(event) => {
            event.preventDefault()
            void searchStore()
          }}
        >
          <h2>Browse games</h2>
          <label className="library-search">
            <Search size={17} aria-hidden />
            <input
              type="search"
              placeholder="Filter titles"
              aria-label={`Search ${providerName(provider)}`}
              value={query}
              onChange={(event) => changeQuery(event.target.value)}
            />
          </label>
          {!offline && (
            <Button
              type="submit"
              variant="secondary"
              disabled={!term || result === 'loading'}
            >
              {result === 'loading' ? 'Searching…' : 'Search store'}
            </Button>
          )}
        </form>
        {result === 'error' && (
          <p role="alert">Couldn’t search the store. Try again.</p>
        )}
        {matches.length > 0 && <GameGrid games={matches} />}
        {!matches.length && term && result !== 'error' && (
          <p role="status">{noResults()}</p>
        )}
        {empty && (
          <EmptyState
            title={
              offline ? 'No cached titles to browse.' : 'No titles loaded yet.'
            }
            action={
              !offline && (
                <Button variant="secondary" onClick={() => refresh(provider)}>
                  Refresh store
                </Button>
              )
            }
          />
        )}
      </section>
    </>
  )
}

function Storefront({ provider }: { provider?: ProviderId }) {
  const {
    games,
    entries,
    accounts,
    status,
    refresh,
    native,
    toast,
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
  const store = stores.find((account) => account.provider === provider)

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
      {!provider &&
        !accounts.some(
          (a) => a.connected && a.capabilities.includes('library')
        ) && <ConnectPanel />}
      {provider && (
        <header className="emb-store__header">
          <h2>
            <ProviderMark provider={provider} size={30} />
            {providerName(provider)}
          </h2>
          {(provider === 'epic' || provider === 'steam') && (
            <Button
              variant="secondary"
              disabled={offline}
              onClick={() =>
                native(
                  provider === 'epic' ? 'browse-epic' : 'browse-steam'
                ).catch(() => toast('Could not open the store.', true))
              }
            >
              Open {providerName(provider)} Store
            </Button>
          )}
          <Link to={'/library?provider=' + provider}>
            View library <ArrowRight size={18} aria-hidden />
          </Link>
        </header>
      )}
      {store?.syncing ? (
        <span role="status">Refreshing store…</span>
      ) : store?.catalogError ? (
        <div className="emb-store__notice" role="status">
          <span>
            {store.catalogError}
            {data.games.length > data.libraryGames.length &&
              ' Showing the previous catalog.'}
          </span>
          {!offline && (
            <Button
              variant="secondary"
              size="sm"
              onClick={() => refresh(provider)}
            >
              Retry
            </Button>
          )}
        </div>
      ) : null}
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
              {provider ? 'Refresh store' : 'Refresh library'}
            </Button>
          }
        />
      )}
      {store &&
      (store.provider.startsWith('plugin-') ||
        publicStores.has(store.provider)) ? (
        <Catalog
          account={store}
          games={data.games}
          installed={data.libraryGames}
        />
      ) : (
        <>
          <GameShelf title="Continue playing" games={data.history} wide />
          <GameShelf title="Deals" games={data.deals} />
          <GameShelf title="New & trending" games={data.trending} />
          {provider && (
            <GameShelf
              title="From your library"
              games={data.libraryGames.slice(0, 20)}
            />
          )}
        </>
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
