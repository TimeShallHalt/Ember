import { type KeyboardEvent, type ReactNode, useState } from 'react'
import { Link, useLocation, useNavigate } from 'react-router-dom'
import {
  CheckCircle2,
  Download,
  Folder,
  Grid2x2,
  Heart,
  House,
  LibraryBig,
  PanelLeftClose,
  PanelLeftOpen,
  Plus,
  RotateCw,
  Settings2
} from 'lucide-react'
import {
  Button,
  Modal,
  ProviderMark,
  Skeleton
} from 'frontend/components/ember'
import { useEmber } from './useEmber'

function Item({
  to,
  label,
  icon,
  badge,
  active
}: {
  to: string
  label: string
  icon: ReactNode
  badge?: number
  active?: boolean
}) {
  const { pathname } = useLocation()
  const current = active ?? pathname === to
  return (
    <Link
      to={to}
      className="eb-nav-item"
      aria-current={current ? 'page' : undefined}
      title={label}
      aria-label={label}
    >
      {icon}
      <span className="eb-nav-text">{label}</span>
      {badge ? <span className="eb-nav-count">{badge}</span> : null}
    </Link>
  )
}

function CollectionDialog({ close }: { close: () => void }) {
  const { collections, createCollection } = useEmber()
  const navigate = useNavigate()
  const [value, setValue] = useState('')
  const name = value.trim()
  const duplicate = ['installed', 'favourites', '.', '..', ...collections].some(
    (item) => item.toLocaleLowerCase() === name.toLocaleLowerCase()
  )

  return (
    <Modal open title="New collection" onClose={close}>
      <form
        className="eb-collection-form"
        onSubmit={(event) => {
          event.preventDefault()
          if (!name || duplicate) return
          createCollection(name)
          close()
          navigate('/library/' + encodeURIComponent(name))
        }}
      >
        <label>
          Collection name
          <input
            data-autofocus
            value={value}
            required
            maxLength={80}
            aria-invalid={duplicate}
            onChange={(event) => setValue(event.target.value)}
          />
        </label>
        {duplicate && (
          <div role="alert">Choose a different name for this collection.</div>
        )}
        <div className="eb-actions">
          <Button variant="ghost" onClick={close}>
            Cancel
          </Button>
          <Button type="submit" disabled={!name || duplicate}>
            Create collection
          </Button>
        </div>
      </form>
    </Modal>
  )
}

function LibraryNav({ onCreate }: { onCreate: () => void }) {
  const { collections, accounts, providerName } = useEmber()
  const { pathname, search } = useLocation()
  const provider = new URLSearchParams(search).get('provider')
  return (
    <div className="eb-library-nav" role="group" aria-label="Library filters">
      <Item
        to="/library"
        label="All games"
        active={
          pathname === '/library' &&
          !provider &&
          !new URLSearchParams(search).has('filter')
        }
        icon={<Grid2x2 size={16} />}
      />
      <Item
        to="/library/installed"
        label="Installed"
        icon={<CheckCircle2 size={16} />}
      />
      <Item
        to="/library/favourites"
        label="Favourites"
        icon={<Heart size={16} />}
      />
      <h2>Collections</h2>
      {collections.map((name) => (
        <Item
          key={name}
          label={name}
          icon={<Folder size={16} />}
          to={'/library/' + encodeURIComponent(name)}
        />
      ))}
      <button type="button" className="eb-nav-item" onClick={onCreate}>
        <Plus size={16} /> New collection
      </button>
      {accounts.some(
        (account) =>
          account.connected && account.capabilities.includes('library')
      ) && <h2>Sources</h2>}
      {accounts
        .filter(
          (account) =>
            account.connected && account.capabilities.includes('library')
        )
        .map((account) => (
          <Item
            key={account.provider}
            label={providerName(account.provider)}
            to={'/library?provider=' + account.provider}
            active={provider === account.provider}
            icon={<ProviderMark provider={account.provider} size={16} />}
          />
        ))}
    </div>
  )
}

function RestartUpdate({ version }: { version?: string }) {
  const { native, toast } = useEmber()
  const [busy, setBusy] = useState(false)

  async function restart() {
    if (busy) return
    setBusy(true)
    try {
      const message = await native('restart-update')
      if (message) toast(message)
    } catch {
      toast('Couldn’t restart Ember to update. Try again.', true)
    } finally {
      setBusy(false)
    }
  }

  return (
    <button
      type="button"
      className="eb-restart"
      aria-label="Restart to update"
      title={
        version
          ? 'Restart to update Ember to ' + version
          : 'Restart to update Ember'
      }
      disabled={busy}
      aria-busy={busy}
      onClick={restart}
    >
      <RotateCw size={16} aria-hidden />
      <span>Restart</span>
    </button>
  )
}

function stepSidebar(event: KeyboardEvent<HTMLElement>) {
  if (event.altKey || event.ctrlKey || event.metaKey) return
  if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
    const footer = event.currentTarget.querySelector('.eb-nav-footer')
    if (!footer?.contains(document.activeElement)) return
    const next = footer.querySelector<HTMLElement>(
      event.key === 'ArrowRight' ? 'button:enabled' : 'a'
    )
    if (next && next !== document.activeElement) {
      event.preventDefault()
      next.focus()
    }
    return
  }
  if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return
  const links = Array.from(
    event.currentTarget.querySelectorAll<HTMLElement>('a, button:enabled')
  )
  const i = links.findIndex((link) => link === document.activeElement)
  if (i < 0) return
  event.preventDefault()
  links[
    (i + links.length + (event.key === 'ArrowDown' ? 1 : -1)) % links.length
  ].focus()
}

export interface SidebarProps {
  collapsed: boolean
  onToggle: () => void
}

export function Sidebar({ collapsed, onToggle }: SidebarProps) {
  const { downloads, accounts, status, providerName, appUpdate } = useEmber()
  const { pathname } = useLocation()
  const [creating, setCreating] = useState(false)
  const library = pathname === '/library' || pathname.startsWith('/library/')
  const stores = accounts.filter(
    (account) => account.connected && account.capabilities.includes('store')
  )
  const count = downloads.filter(
    (task) => !['complete', 'cancelled'].includes(task.state)
  ).length

  return (
    <>
      <nav
        className="eb-sidebar"
        aria-label="Main"
        onKeyDown={stepSidebar}
        data-collapsed={collapsed}
      >
        <div className="eb-brand">
          <img alt="" width={36} height={36} src="./ember.svg" />
          <span>Ember</span>
          <button
            type="button"
            className="eb-icon-button"
            onClick={onToggle}
            aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
            title={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
            aria-controls="eb-nav-content"
            aria-expanded={!collapsed}
          >
            {collapsed ? (
              <PanelLeftOpen size={19} />
            ) : (
              <PanelLeftClose size={19} />
            )}
          </button>
        </div>
        <div className="eb-nav-content" id="eb-nav-content">
          <Item
            label="Home"
            to="/"
            active={pathname === '/'}
            icon={<House size={21} />}
          />
          <Item
            label="Library"
            to="/library"
            active={library}
            icon={<LibraryBig size={21} />}
          />
          {!collapsed && library && (
            <LibraryNav onCreate={() => setCreating(true)} />
          )}
          <Item
            label="Downloads"
            to="/downloads"
            active={pathname.startsWith('/downloads')}
            icon={<Download size={21} />}
            badge={count}
          />
          {(stores.length > 0 || status === 'loading') && (
            <div className="eb-stores">
              <h2>Stores</h2>
              {status === 'loading' ? (
                <Skeleton variant="row" />
              ) : (
                stores.map((account) => {
                  const route = '/store/' + account.provider
                  return (
                    <Item
                      key={route}
                      label={providerName(account.provider)}
                      to={route}
                      active={
                        pathname === route || pathname.startsWith(route + '/')
                      }
                      icon={
                        <ProviderMark provider={account.provider} size={21} />
                      }
                    />
                  )
                })
              )}
            </div>
          )}
        </div>
        <div className="eb-nav-footer">
          <Item
            label="Settings"
            to="/settings/general"
            icon={<Settings2 size={21} />}
            active={pathname.startsWith('/settings')}
          />
          {appUpdate?.phase === 'ready' && (
            <RestartUpdate version={appUpdate.version} />
          )}
        </div>
      </nav>
      {creating && <CollectionDialog close={() => setCreating(false)} />}
    </>
  )
}
