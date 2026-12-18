import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import {
  Navigate,
  NavigationType,
  Route,
  Routes,
  useLocation,
  useNavigate,
  useNavigationType
} from 'react-router-dom'
import { WifiOff } from 'lucide-react'
import { Home, Store, Detail } from 'frontend/views/ember/Store'
import { Library, Downloads } from 'frontend/views/ember/Library'
import { Settings } from 'frontend/views/ember/Settings'
import { useEmber } from './useEmber'
import { Sidebar } from './Sidebar'
import { TopBar } from './TopBar'
import { CommandPalette } from './CommandPalette'
import { Search } from './Search'
import './shell.css'

const sidebarKey = 'ember.sidebar.collapsed'

function useSidebar() {
  const [narrow, setNarrow] = useState(() => window.innerWidth < 1152)
  const [preferred, setPreferred] = useState(
    () => localStorage.getItem(sidebarKey) === 'true'
  )
  const [expanded, setExpanded] = useState(false)
  useEffect(() => {
    const breakpoint = window.matchMedia('(width < 1152px)')
    function change() {
      setNarrow(breakpoint.matches)
      setExpanded(false)
    }
    breakpoint.addEventListener('change', change)
    return () => breakpoint.removeEventListener('change', change)
  }, [])
  return {
    collapsed: narrow ? !expanded : preferred,
    onToggle: () => {
      if (narrow) setExpanded(!expanded)
      else {
        localStorage.setItem(sidebarKey, String(!preferred))
        setPreferred(!preferred)
      }
    }
  }
}

function useHistoryControls() {
  const action = useNavigationType()
  const location = useLocation()
  // HashRouter's index excludes browser history from before this app opened.
  const state = window.history.state as { idx?: number } | null
  const index = state?.idx ?? 0
  const last = useRef(index)
  const end =
    action === NavigationType.Push ? index : Math.max(last.current, index)
  useLayoutEffect(() => {
    last.current = end
  }, [end, location.key])
  return { canGoBack: index > 0, canGoForward: index < end }
}

export function Shell() {
  const { offline } = useEmber()
  const sidebar = useSidebar()
  const history = useHistoryControls()
  const [palette, setPalette] = useState<string>()
  const location = useLocation()
  const navigate = useNavigate()
  const main = useRef<HTMLElement>(null)
  const scroll = useRef(new Map<string, number>())
  const previousPath = useRef('')
  const { canGoBack, canGoForward } = history
  const term =
    location.pathname === '/search'
      ? (new URLSearchParams(location.search).get('q') ?? '')
      : ''
  // Keep toolbar choices and focused queue rows mounted during sub-navigation.
  const page =
    location.pathname.match(/^\/(library|downloads|settings)\b/)?.[0] ??
    location.pathname

  useLayoutEffect(() => {
    if (!main.current) return
    const sameGame =
      previousPath.current === location.pathname &&
      /^\/store\/[^/]+\/[^/]+$/.test(location.pathname)
    previousPath.current = location.pathname
    // A tab change should leave a sticky game header in place.
    const offset = scroll.current.get(location.key)
    if (!sameGame || offset !== undefined) main.current.scrollTop = offset ?? 0
  }, [location.key, location.pathname])

  useEffect(() => {
    function shortcuts(event: KeyboardEvent) {
      if (event.defaultPrevented || event.isComposing || event.repeat) return
      const key = event.key.toLowerCase()
      const command = event.ctrlKey || event.metaKey
      const historyKey =
        event.altKey && (key === 'arrowleft' || key === 'arrowright')
      if (!historyKey && !(command && ['k', 'f', ','].includes(key))) return
      event.preventDefault()
      if (document.querySelector('dialog[open], [role="menu"]')) return
      if (historyKey) {
        if (key === 'arrowleft' && canGoBack) navigate(-1)
        if (key === 'arrowright' && canGoForward) navigate(1)
      } else if (key === ',') navigate('/settings/general')
      else setPalette(key === 'f' ? term : '')
    }
    window.addEventListener('keydown', shortcuts)
    return () => window.removeEventListener('keydown', shortcuts)
  }, [canGoBack, canGoForward, navigate, term])

  return (
    <div className="eb-shell" data-collapsed={sidebar.collapsed}>
      <a
        href="#ember-main"
        className="eb-skip"
        onClick={(event) => {
          event.preventDefault()
          main.current?.focus()
        }}
      >
        Skip to content
      </a>
      <Sidebar {...sidebar} />
      <TopBar {...history} onSearch={() => setPalette(term)} />
      {offline && (
        <div className="eb-offline" role="status">
          <WifiOff size={16} /> You&apos;re offline. Showing cached library.
        </div>
      )}
      <main
        id="ember-main"
        className="ember-main"
        ref={main}
        tabIndex={-1}
        onScroll={(event) => {
          const positions = scroll.current
          positions.set(location.key, event.currentTarget.scrollTop)
          if (positions.size > 100)
            positions.delete(positions.keys().next().value ?? '')
        }}
      >
        <div key={page} className="ember-content">
          <Routes>
            <Route path="/" element={<Home />} />
            <Route path="/library/:collection?" element={<Library />} />
            <Route path="/store/:provider" element={<Store />} />
            <Route path="/store/:provider/:gameId" element={<Detail />} />
            <Route path="/search" element={<Search onSearch={setPalette} />} />
            <Route path="/downloads/:taskId?" element={<Downloads />} />
            <Route
              path="/settings"
              element={<Navigate replace to="/settings/general" />}
            />
            <Route path="/settings/:tab" element={<Settings />} />
            <Route path="*" element={<Navigate replace to="/" />} />
          </Routes>
        </div>
      </main>
      {palette !== undefined && (
        <CommandPalette
          initialQuery={palette}
          onClose={() => setPalette(undefined)}
        />
      )}
    </div>
  )
}
