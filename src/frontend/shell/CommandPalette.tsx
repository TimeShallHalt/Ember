import {
  type KeyboardEvent,
  type ReactNode,
  useEffect,
  useId,
  useRef,
  useState
} from 'react'
import { useNavigate } from 'react-router-dom'
import Fuse from 'fuse.js'
import {
  ArrowRight,
  CheckCircle2,
  Clock3,
  CornerDownLeft,
  Download,
  FolderOpen,
  Gamepad2,
  LayoutGrid,
  Pause,
  RefreshCw,
  Search,
  Settings2
} from 'lucide-react'
import type { GameSummary } from 'common/types/ember'
import { Modal, ProviderMark, Skeleton } from 'frontend/components/ember'
import { settingsFields, titles } from 'frontend/views/ember/Settings/fields'
import { gameKey, gamePath, useEmber } from './useEmber'
import { recentQueries, rememberQuery, useGameResults } from './Search'

interface Command {
  id: string
  title: string
  icon: ReactNode
  description?: string
  installed?: boolean
  shortcut?: 'Play' | 'Install'
  run: (quickAction: boolean) => void
}

interface Group {
  heading: string
  items: Command[]
}

function match(items: Command[], query: string) {
  if (!query) return items.slice(0, 8)
  const index = new Fuse(items, {
    keys: ['title', 'description'],
    threshold: 0.34,
    ignoreLocation: true
  })
  return index.search(query, { limit: 8 }).map((result) => result.item)
}

function GameIcon({ game }: { game: GameSummary }) {
  const [failed, setFailed] = useState(false)
  return (
    <span className="eb-palette-cover">
      {game.coverUrl && !failed ? (
        <img
          width={24}
          height={32}
          src={game.coverUrl}
          alt=""
          loading="lazy"
          onError={() => setFailed(true)}
        />
      ) : (
        <Gamepad2 size={17} />
      )}
    </span>
  )
}

function useCommands(query: string) {
  const navigate = useNavigate()
  const state = useEmber()
  const result = useGameResults(query)
  const [recent] = useState(recentQueries)
  function allResults(term: string) {
    rememberQuery(term)
    navigate('/search?q=' + encodeURIComponent(term))
  }

  const games = result.games.slice(0, 8).map((game): Command => {
    const status = state.installState(game)
    const playable =
      (status === 'installed' || status === 'update-available') &&
      state.can(game.provider, 'launch')
    return {
      id: gameKey(game),
      title: game.title,
      icon: <GameIcon game={game} />,
      description: state.providerName(game.provider),
      installed: game.installed,
      shortcut: playable ? 'Play' : status === 'owned' ? 'Install' : undefined,
      run: (quickAction) => {
        rememberQuery(query)
        if (quickAction && playable) void state.action(game, 'play')
        else if (quickAction && status === 'owned') void state.primary(game)
        else navigate(gamePath(game))
      }
    }
  })

  const actions: Command[] = [
    {
      id: 'refresh',
      title: 'Refresh library',
      icon: <RefreshCw size={18} />,
      run: () => void state.refresh()
    },
    {
      id: 'folder',
      title: 'Open downloads folder',
      icon: <FolderOpen size={18} />,
      run: async () => {
        try {
          await state.native('open-downloads')
        } catch {
          state.toast('Couldn’t open your downloads folder.', true)
        }
      }
    },
    {
      id: 'view',
      title: 'Toggle grid/list',
      icon: <LayoutGrid size={18} />,
      run: async () => {
        try {
          await state.updateSettings({
            libraryView: state.settings.libraryView === 'grid' ? 'list' : 'grid'
          })
          navigate('/library')
        } catch {
          state.toast('Couldn’t change the library view.', true)
        }
      }
    }
  ]
  if (state.downloads.some((task) => task.state === 'downloading')) {
    actions.push({
      id: 'pause',
      title: 'Pause all downloads',
      icon: <Pause size={18} />,
      run: () => {
        for (const task of state.downloads) {
          if (task.state === 'downloading')
            void state.download(task.id, 'pause')
        }
      }
    })
  }
  if (
    state.accounts.some(
      (account) => account.connected && account.capabilities.includes('update')
    )
  ) {
    actions.push({
      id: 'updates',
      title: 'Install all updates',
      icon: <Download size={18} />,
      run: () => {
        for (const game of state.games) {
          if (
            state.can(game.provider, 'update') &&
            state.installState(game) === 'update-available'
          ) {
            void state.action(game, 'update')
          }
        }
      }
    })
  }

  const groups: Group[] = []
  if (query) {
    groups.push({ heading: 'Games', items: games })
  } else {
    groups.push({
      heading: 'Recent searches',
      items: recent.map((term) => ({
        id: term,
        title: term,
        icon: <Clock3 size={18} />,
        run: () => allResults(term)
      }))
    })
  }
  groups.push({ heading: 'Actions', items: match(actions, query) })
  if (query) {
    groups.push({
      heading: 'Settings',
      items: match(
        settingsFields.map(({ tab, id, title }) => ({
          id,
          title,
          description: titles[tab],
          icon: <Settings2 size={18} />,
          run: () => navigate('/settings/' + tab + '?focus=' + id)
        })),
        query
      )
    })
    const stores = state.accounts.filter(
      (a) => a.connected && a.capabilities.includes('store')
    )
    groups.push({
      heading: 'Stores',
      items: match(
        stores.map(({ provider }) => ({
          id: provider,
          title: state.providerName(provider),
          icon: <ProviderMark provider={provider} size={19} />,
          run: () => navigate('/store/' + provider)
        })),
        query
      )
    })
  }

  return {
    groups: groups.filter((group) => group.items.length > 0),
    result,
    allResults
  }
}

export interface CommandPaletteProps {
  onClose: () => void
  initialQuery?: string
}

export function CommandPalette({
  onClose,
  initialQuery = ''
}: CommandPaletteProps) {
  const { offline } = useEmber()
  const [value, setValue] = useState(initialQuery)
  const [cursor, setCursor] = useState(0)
  const pendingEnter = useRef<{ quick: boolean }>()
  const id = useId()
  const query = value.trim()
  const { groups, result, allResults } = useCommands(query)
  const items = groups.flatMap((group) => group.items)
  const active = Math.min(cursor, items.length - 1)
  const options = useRef<HTMLDivElement>(null)
  const busy = Boolean(query && result.loading)

  useEffect(() => {
    if (active < 0 || busy) return
    options.current
      ?.querySelector('[aria-selected="true"]')
      ?.scrollIntoView({ block: 'nearest' })
  }, [active, busy])

  function execute(item?: Command, quickAction = false) {
    if (!item && !query) return
    onClose()
    if (item) item.run(quickAction)
    else allResults(query)
  }

  // Enter during the debounce still opens the first match for this query.
  // Input changes invalidate the intent along with the pending search.
  useEffect(() => {
    if (!pendingEnter.current || busy) return
    const { quick } = pendingEnter.current
    pendingEnter.current = undefined
    if (!result.error) execute(items[active], quick)
  })

  function move(event: KeyboardEvent<HTMLElement>) {
    if (event.target !== event.currentTarget) return
    if (event.nativeEvent.isComposing) return
    if (event.key === 'Enter') {
      event.preventDefault()
      if (query && (event.ctrlKey || event.metaKey)) execute()
      else if (busy) pendingEnter.current = { quick: event.shiftKey }
      else execute(items[active], event.shiftKey)
      return
    }
    if (!items.length || busy) return
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault()
      setCursor(
        (active + items.length + (event.key === 'ArrowDown' ? 1 : -1)) %
          items.length
      )
    }
  }

  return (
    <Modal
      open
      label="Command palette"
      onClose={onClose}
      className="eb-palette"
    >
      <div className="eb-palette-top">
        <Search size={21} />
        <input
          data-autofocus
          role="combobox"
          aria-label="Search games, actions and settings"
          aria-autocomplete="list"
          aria-expanded
          aria-controls={id}
          autoComplete="off"
          aria-activedescendant={
            active >= 0 && !busy ? id + '-' + active : undefined
          }
          placeholder="Search games, actions and settings"
          value={value}
          onChange={(event) => {
            pendingEnter.current = undefined
            setValue(event.target.value)
            setCursor(0)
            if (options.current) options.current.scrollTop = 0
          }}
          onKeyDown={move}
        />
        <button
          type="button"
          aria-label="Close command palette"
          onClick={onClose}
        >
          <kbd>Esc</kbd>
        </button>
      </div>
      <div
        className="eb-palette-scroll"
        ref={options}
        tabIndex={0}
        role="region"
        aria-label="Commands"
        onKeyDown={move}
      >
        {offline && (
          <p role="status">You&apos;re offline. Showing cached library.</p>
        )}
        {busy && (
          <div role="status">
            <p>Searching…</p>
            <Skeleton variant="row" />
          </div>
        )}
        {query && result.error && (
          <p role="alert">
            This store is unreachable right now.
            <button type="button" onClick={result.retry}>
              Retry
            </button>
          </p>
        )}
        {!busy && !result.error && !items.length && (
          <p role="status">No matches for “{query}”.</p>
        )}
        <div role="listbox" id={id} aria-label="Search results">
          {groups.map((group) => (
            <div role="group" aria-label={group.heading} key={group.heading}>
              <h2 aria-hidden="true">{group.heading}</h2>
              {group.items.map((item) => {
                const index = items.indexOf(item)
                const selected = active === index && !busy
                return (
                  <button
                    key={item.id}
                    id={id + '-' + index}
                    role="option"
                    aria-selected={selected}
                    type="button"
                    tabIndex={-1}
                    onMouseMove={() => setCursor(index)}
                    onMouseDown={(event) => event.preventDefault()}
                    onClick={(event) => execute(item, event.shiftKey)}
                  >
                    <span className="eb-option-icon">{item.icon}</span>
                    <span className="eb-option-title">{item.title}</span>
                    {item.installed && (
                      <span className="eb-installed">
                        <CheckCircle2 size={13} />
                        Installed
                      </span>
                    )}
                    {item.description && (
                      <span className="eb-option-meta">{item.description}</span>
                    )}
                    {selected && <CornerDownLeft size={15} />}
                  </button>
                )
              })}
            </div>
          ))}
        </div>
      </div>
      {query && (
        <div className="eb-palette-footer">
          {items[active]?.shortcut && (
            <span>
              <kbd>Shift + Enter</kbd> {items[active]?.shortcut}
            </span>
          )}
          <button type="button" onClick={() => execute()}>
            View all results <ArrowRight size={16} />
          </button>
        </div>
      )}
    </Modal>
  )
}
