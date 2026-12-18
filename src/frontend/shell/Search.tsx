import { useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { Search as SearchIcon, SearchX } from 'lucide-react'
import type { GameSummary } from 'common/types/ember'
import {
  Button,
  EmptyState,
  ErrorState,
  Skeleton
} from 'frontend/components/ember'
import { GameGrid } from 'frontend/views/ember/Library'
import { useEmber } from './useEmber'

const recentKey = 'ember.search.recent'
export function recentQueries(): string[] {
  try {
    const stored: unknown = JSON.parse(localStorage.getItem(recentKey) || '[]')
    return Array.isArray(stored)
      ? stored
          .filter((term): term is string => typeof term === 'string')
          .slice(0, 5)
      : []
  } catch {
    return []
  }
}

export function rememberQuery(term: string) {
  if (!term) return
  const previous = recentQueries().filter(
    (query) => query.toLocaleLowerCase() !== term.toLocaleLowerCase()
  )
  localStorage.setItem(
    recentKey,
    JSON.stringify([term, ...previous].slice(0, 5))
  )
}

type Result = { query: string; games: GameSummary[]; error?: boolean }

export function useGameResults(query: string) {
  const { search, status, offline, games, refresh } = useEmber()
  const [result, setResult] = useState<Result>()
  const [attempt, setAttempt] = useState(0)
  // Download progress can replace the context while a query is pending.
  // Don't re-run store searches on unrelated snapshot updates.
  const searchRef = useRef(search)
  searchRef.current = search

  useEffect(() => {
    if (!query || offline || status !== 'ready') return
    const controller = new AbortController()
    const timer = window.setTimeout(() => {
      void searchRef
        .current(query, controller.signal)
        .then((matches) => {
          if (!controller.signal.aborted) setResult({ query, games: matches })
        })
        .catch(() => {
          if (!controller.signal.aborted)
            setResult({ query, games: [], error: true })
        })
    }, 60)
    return () => {
      window.clearTimeout(timer)
      controller.abort()
    }
  }, [query, status, attempt, offline])

  const cached = useMemo(() => {
    if (!query || (!offline && status !== 'offline')) return []
    const key = query.toLocaleLowerCase()
    return games.filter((game) => game.title.toLocaleLowerCase().includes(key))
  }, [offline, status, query, games])
  const useCache = offline || status === 'offline'
  const current = query && result?.query === query ? result : undefined
  return {
    games: useCache ? cached : status === 'ready' ? (current?.games ?? []) : [],
    error: status === 'error' || !!(!useCache && current?.error),
    loading:
      status === 'loading' ||
      !!(query && !useCache && status === 'ready' && !current),
    retry: () => {
      if (status === 'error') void refresh()
      setResult(undefined)
      setAttempt((value) => value + 1)
    }
  }
}

interface SearchProps {
  onSearch: (term: string) => void
}

export function Search({ onSearch }: SearchProps) {
  const [params] = useSearchParams()
  const query = params.get('q')?.trim() ?? ''
  const { games, error, loading, retry } = useGameResults(query)
  const navigate = useNavigate()

  return (
    <section className="eb-results">
      <header>
        <h1>{query ? 'Results for “' + query + '”' : 'Search'}</h1>
        <Button variant="secondary" onClick={() => onSearch(query)}>
          <SearchIcon size={18} /> Search
        </Button>
      </header>
      {loading ? (
        <div
          className="eb-results-placeholder"
          role="status"
          aria-label="Searching"
        >
          {Array.from({ length: 6 }, (_, i) => (
            <Skeleton key={i} variant="card" />
          ))}
        </div>
      ) : error ? (
        <ErrorState onRetry={retry} />
      ) : !query ? (
        <EmptyState
          title="Find a game"
          icon={<SearchIcon size={34} />}
          body="Search your library and connected stores."
        />
      ) : !games.length ? (
        <EmptyState
          title="No games found"
          icon={<SearchX size={34} />}
          body="Try another title or check your connected accounts."
          action={
            <Button
              variant="secondary"
              onClick={() => navigate('/settings/integrations')}
            >
              Manage accounts
            </Button>
          }
        />
      ) : (
        <>
          <p role="status">
            {games.length.toLocaleString()}{' '}
            {games.length === 1 ? 'game' : 'games'}
          </p>
          <GameGrid games={games} />
        </>
      )}
    </section>
  )
}
