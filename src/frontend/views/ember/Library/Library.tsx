import { useEffect, useMemo, useState } from 'react'
import { useNavigate, useParams, useSearchParams } from 'react-router-dom'
import {
  ArrowDownWideNarrow,
  LayoutGrid,
  LibraryBig,
  List,
  Plus,
  Search,
  SearchX,
  Store
} from 'lucide-react'
import {
  Button,
  EmptyState,
  ErrorState,
  FilterChip,
  SegmentedControl,
  Skeleton
} from 'frontend/components/ember'
import { isLibraryGame } from 'frontend/shell/engine'
import { useEmber } from 'frontend/shell/useEmber'
import { GameGrid } from './GameGrid'
import { GameList } from './GameList'
import { Picker, useViewportWidth } from './Shared'
import { gridColumns } from './window'
import {
  libraryFilters,
  librarySorts,
  selectGames,
  type Filter,
  type Sort
} from './model'

const viewOptions = [
  { value: 'grid', label: 'Grid', icon: <LayoutGrid size={17} /> },
  { value: 'list', label: 'List', icon: <List size={18} /> }
] as const

function Loading() {
  const { settings } = useEmber()
  const width = useViewportWidth()
  const grid = settings.libraryView === 'grid'
  const columns = grid ? gridColumns(width, settings.cardSize) : 1
  return (
    <div
      className="library-grid"
      aria-busy="true"
      aria-label="Loading games"
      style={{
        display: 'grid',
        gridTemplateColumns: 'repeat(' + columns + ', 1fr)',
        gap: grid ? 24 : 12
      }}
    >
      {Array.from({ length: grid ? columns * 2 : 8 }, (_, index) => (
        <Skeleton key={index} variant={grid ? 'card' : 'row'} />
      ))}
    </div>
  )
}

export function Library() {
  const {
    accounts,
    entry,
    games,
    native,
    providerName,
    refresh,
    settings,
    status,
    toast,
    updateSettings
  } = useEmber()
  const { collection: path } = useParams()
  const [params, setParams] = useSearchParams()
  const navigate = useNavigate()
  const [query, setQuery] = useState('')
  const [search, setSearch] = useState('')
  const [sort, setSort] = useState<Sort>('title')
  const [reverse, setReverse] = useState(false)
  const [adding, setAdding] = useState(false)
  const provider = params.get('provider') ?? ''
  const area = path === 'installed' || path === 'favourites' ? path : undefined
  const collection = area ? undefined : path
  const paramFilter = params.get('filter')
  const filter: Filter =
    area ??
    (paramFilter && Object.hasOwn(libraryFilters, paramFilter)
      ? (paramFilter as Filter)
      : 'all')

  useEffect(() => {
    const timer = window.setTimeout(() => setSearch(query), 60)
    return () => window.clearTimeout(timer)
  }, [query])

  const owned = useMemo(() => games.filter(isLibraryGame), [games])
  const providers = useMemo(
    () => [
      ...new Set([
        ...accounts
          .filter(
            (account) =>
              account.connected && account.capabilities.includes('library')
          )
          .map((account) => account.provider),
        ...owned.map((game) => game.provider)
      ])
    ],
    [accounts, owned]
  )
  const matches = useMemo(
    () =>
      selectGames(owned, entry, {
        collection,
        provider,
        query: search,
        filter,
        sort,
        reverse
      }),
    [owned, entry, collection, provider, search, filter, sort, reverse]
  )

  function chooseFilter(value: Filter) {
    const next = new URLSearchParams(params)
    const route =
      !collection && (value === 'installed' || value === 'favourites')
        ? value
        : collection
    if (value === 'all' || (!collection && value === route))
      next.delete('filter')
    else next.set('filter', value)
    navigate({
      pathname: route ? '/library/' + encodeURIComponent(route) : '/library',
      search: next.toString()
    })
  }

  function chooseProvider(value: string) {
    const next = new URLSearchParams(params)
    if (value) next.set('provider', value)
    else next.delete('provider')
    setParams(next)
  }

  async function addLocal() {
    setAdding(true)
    try {
      await native('add-local')
    } catch {
      toast('Couldn’t add this game. Check its location and try again.', true)
    } finally {
      setAdding(false)
    }
  }

  const ready = status !== 'loading' && status !== 'error'
  const populated = ready && status !== 'empty' && owned.length > 0
  const connected = accounts.some(
    (account) =>
      account.provider !== 'local' &&
      account.disconnectable !== false &&
      account.connected &&
      account.capabilities.includes('library')
  )
  const emptyStore = accounts.find(
    (account) =>
      account.capabilities.includes('store') &&
      account.connected &&
      provider === account.provider &&
      !owned.some((game) => game.provider === account.provider)
  )

  return (
    <section className="library-page" aria-labelledby="library-title">
      <header className="library-header">
        <h1 id="library-title">
          {collection ?? 'Library'}
          {populated && (
            <span aria-live="polite" className="library-count">
              {matches.length.toLocaleString()}
            </span>
          )}
        </h1>
        {populated && (
          <>
            <label className="library-search">
              <Search size={17} aria-hidden="true" />
              <input
                type="search"
                placeholder="Search library"
                aria-label="Search library"
                value={query}
                onChange={(event) => setQuery(event.target.value)}
              />
            </label>
            <Picker
              label="Sort by"
              icon={<ArrowDownWideNarrow size={17} />}
              value={sort}
              onChange={(value) => {
                setSort(value as Sort)
                setReverse(false)
              }}
            >
              {Object.entries(librarySorts).map(([value, label]) => (
                <option key={value} value={value}>
                  {value === sort && reverse && sort === 'title'
                    ? 'Z–A'
                    : label}
                </option>
              ))}
            </Picker>
            <SegmentedControl
              className="library-view"
              label="Library view"
              options={viewOptions}
              value={settings.libraryView}
              onChange={(view) => void updateSettings({ libraryView: view })}
            />
          </>
        )}
        {ready &&
          accounts.some(
            (a) => a.provider === 'local' && a.capabilities.includes('library')
          ) && (
            <Button
              variant="secondary"
              className="library-add"
              onClick={addLocal}
              disabled={adding}
              aria-label="Add game"
              title="Add game"
            >
              <Plus size={17} />
              <span>Add game</span>
            </Button>
          )}
      </header>
      {populated && (
        <div className="library-toolbar">
          <div className="library-chips" role="group" aria-label="Filter games">
            {(Object.keys(libraryFilters) as Filter[]).map((value) => (
              <FilterChip
                key={value}
                active={filter === value}
                onClick={() => chooseFilter(value)}
              >
                {libraryFilters[value]}
              </FilterChip>
            ))}
          </div>
          <Picker
            label="Filter by provider"
            icon={<Store size={16} />}
            value={provider}
            onChange={chooseProvider}
          >
            <option value="">All providers</option>
            {providers.map((id) => (
              <option value={id} key={id}>
                {providerName(id)}
              </option>
            ))}
          </Picker>
        </div>
      )}
      {status === 'loading' ? (
        <Loading />
      ) : status === 'error' ? (
        <ErrorState
          title="Couldn’t load your library."
          onRetry={() => void refresh()}
        />
      ) : emptyStore ? (
        <EmptyState
          title={`No games installed from ${providerName(emptyStore.provider)} yet.`}
          body="Games appear here after installation."
          icon={<Store size={36} />}
          action={
            <Button onClick={() => navigate('/store/' + emptyStore.provider)}>
              Browse {providerName(emptyStore.provider)}
            </Button>
          }
        />
      ) : !populated ? (
        <EmptyState
          title="Your library is empty."
          body={
            connected
              ? 'Refresh your library to check for games.'
              : 'Connect an account to get started.'
          }
          icon={<LibraryBig size={36} />}
          action={
            connected ? (
              <Button onClick={() => void refresh()}>Refresh library</Button>
            ) : (
              <Button onClick={() => navigate('/settings/integrations')}>
                Connect an account
              </Button>
            )
          }
        />
      ) : !matches.length ? (
        <EmptyState
          title="No games match these filters."
          icon={<SearchX size={36} />}
          body={
            collection && !query && !provider && filter === 'all'
              ? 'Open a game menu in your library to add it to this collection.'
              : undefined
          }
          action={
            <Button
              variant="secondary"
              onClick={() => {
                setQuery('')
                setSearch('')
                navigate('/library')
              }}
            >
              Clear filters
            </Button>
          }
        />
      ) : settings.libraryView === 'grid' ? (
        <GameGrid games={matches} />
      ) : (
        <GameList
          games={matches}
          sort={sort}
          reverse={reverse}
          onSort={(value) => {
            setReverse(value === sort && !reverse)
            setSort(value)
          }}
        />
      )}
    </section>
  )
}
