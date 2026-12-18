import { useEffect, useRef, type KeyboardEvent } from 'react'
import { Link, useLocation, useParams } from 'react-router-dom'
import {
  Download,
  HardDrive,
  Info,
  Palette,
  Plug,
  Settings2,
  SlidersHorizontal
} from 'lucide-react'
import { ErrorState, Skeleton } from 'frontend/components/ember'
import { useEmber } from 'frontend/shell/useEmber'
import { settingsFields, titles, type Section } from './fields'
import { Appearance, DownloadPreferences, General } from './Preferences'
import { About, Advanced, Integrations, Storage } from './Device'
import './settings.css'

const tabs = {
  general: { Icon: Settings2, Page: General },
  appearance: { Icon: Palette, Page: Appearance },
  downloads: { Icon: Download, Page: DownloadPreferences },
  storage: { Icon: HardDrive, Page: Storage },
  integrations: { Icon: Plug, Page: Integrations },
  advanced: { Icon: SlidersHorizontal, Page: Advanced },
  about: { Icon: Info, Page: About }
}

function move(event: KeyboardEvent<HTMLElement>) {
  if (event.altKey || event.ctrlKey || event.metaKey) return
  const horizontal =
    getComputedStyle(event.currentTarget).flexDirection === 'row'
  const links = Array.from(event.currentTarget.querySelectorAll('a'))
  const current = links.findIndex((link) => link === document.activeElement)
  if (current === -1) return
  const positions: Record<string, number> = {
    [horizontal ? 'ArrowLeft' : 'ArrowUp']: current - 1,
    [horizontal ? 'ArrowRight' : 'ArrowDown']: current + 1,
    Home: 0,
    End: links.length - 1
  }
  const next = positions[event.key]
  if (next === undefined) return
  event.preventDefault()
  links[(next + links.length) % links.length].focus()
}

export function Settings() {
  const { status, refresh } = useEmber()
  const { tab } = useParams()
  const location = useLocation()
  const current =
    (Object.keys(tabs) as Section[]).find((id) => id === tab) ?? 'general'
  const { Page } = tabs[current]
  const nav = useRef<HTMLElement>(null)

  useEffect(() => {
    const menu = nav.current
    if (!menu || menu.clientWidth >= menu.scrollWidth) return
    menu
      .querySelector('[aria-current="page"]')
      ?.scrollIntoView({ inline: 'nearest', block: 'nearest' })
  }, [current])

  useEffect(() => {
    const id = new URLSearchParams(location.search).get('focus')
    if (
      !settingsFields.some((field) => field.tab === current && field.id === id)
    )
      return
    const root = document.getElementById('ember-preferences')
    if (!root) return
    // Storage and About fetch native information before mounting rows.
    const focus = () => {
      const field = document.getElementById('pref-' + id)
      if (!field) return
      field.focus({ preventScroll: true })
      field.scrollIntoView({ block: 'center', inline: 'nearest' })
      observer.disconnect()
    }
    const observer = new MutationObserver(focus)
    observer.observe(root, { subtree: true, childList: true })
    const handle = requestAnimationFrame(focus)
    return () => {
      cancelAnimationFrame(handle)
      observer.disconnect()
    }
  }, [location, current])

  return (
    <div className="ember-settings" id="ember-preferences">
      <aside>
        <h1>Settings</h1>
        <nav ref={nav} aria-label="Settings" onKeyDown={move}>
          {(Object.keys(tabs) as Section[]).map((id) => {
            const { Icon } = tabs[id]
            return (
              <Link
                key={id}
                to={'/settings/' + id}
                aria-current={id === current ? 'page' : undefined}
              >
                <Icon size={18} aria-hidden="true" />
                {titles[id]}
              </Link>
            )
          })}
        </nav>
      </aside>
      <section className="pref-pane" aria-label={titles[current]}>
        <h2>{titles[current]}</h2>
        {status === 'loading' ? (
          <div
            className="pref-loading"
            role="status"
            aria-label="Loading settings"
          >
            {[0, 1, 2, 3].map((key) => (
              <Skeleton key={key} variant="row" />
            ))}
          </div>
        ) : status === 'error' ? (
          <ErrorState
            title="Could not load settings."
            onRetry={() => refresh()}
          />
        ) : (
          <Page />
        )}
      </section>
    </div>
  )
}
