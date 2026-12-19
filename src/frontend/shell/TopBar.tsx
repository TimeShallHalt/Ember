import { useEffect, useRef, useState, type KeyboardEvent } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import {
  ArrowDown,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  LogOut,
  Search,
  UserRound,
  UsersRound
} from 'lucide-react'
import type { Account } from 'common/types/ember'
import {
  Button,
  Modal,
  ProgressRing,
  ProviderMark
} from 'frontend/components/ember'
import { useEmber } from './useEmber'

function Avatar({ account }: { account?: Account }) {
  const [failed, setFailed] = useState('')
  const image = account?.avatarUrl
  const initials = account?.displayName
    ?.split(/[\s_-]+/)
    .slice(0, 2)
    .map((word) => word[0])
    .join('')
    .toLocaleUpperCase()
  return (
    <span className="eb-avatar" aria-hidden="true">
      {image && image !== failed ? (
        <img
          src={image}
          alt=""
          loading="lazy"
          width={36}
          height={36}
          onError={() => setFailed(image)}
        />
      ) : (
        initials || <UserRound size={19} />
      )}
    </span>
  )
}

const accountKey = 'ember.selectedAccount'

export function AccountSwitcher() {
  const { accounts, providerName, disconnect, status } = useEmber()
  const [selected, setSelected] = useState(() =>
    localStorage.getItem(accountKey)
  )
  const [open, setOpen] = useState(false)
  const [confirm, setConfirm] = useState(false)
  const anchor = useRef<HTMLDivElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  const navigate = useNavigate()
  const connected = accounts.filter(
    (account) => account.connected && account.provider !== 'local'
  )
  const disconnectable = connected.filter(
    (account) => account.disconnectable !== false
  )
  const current =
    connected.find((account) => account.provider === selected) ?? connected[0]

  useEffect(() => {
    if (!open) return
    function outside(event: Event) {
      if (
        event.target instanceof Node &&
        !anchor.current?.contains(event.target)
      )
        setOpen(false)
    }
    document.addEventListener('pointerdown', outside)
    document.addEventListener('focusin', outside)
    anchor.current
      ?.querySelector<HTMLElement>(
        '.eb-account-menu button, .eb-account-menu a'
      )
      ?.focus()
    return () => {
      document.removeEventListener('pointerdown', outside)
      document.removeEventListener('focusin', outside)
    }
  }, [open])

  function close() {
    setOpen(false)
    trigger.current?.focus()
  }

  function nav(event: KeyboardEvent<HTMLDivElement>) {
    if (!open) return
    if (event.key === 'Escape') {
      event.preventDefault()
      close()
    } else if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
      event.preventDefault()
      const rows = Array.from(
        event.currentTarget.querySelectorAll<HTMLElement>(
          '.eb-account-menu button, .eb-account-menu a'
        )
      )
      const index = rows.findIndex((row) => row === document.activeElement)
      rows[
        (index + rows.length + (event.key === 'ArrowDown' ? 1 : -1)) %
          rows.length
      ]?.focus()
    }
  }

  function switchTo(account: Account) {
    setSelected(account.provider)
    localStorage.setItem(accountKey, account.provider)
    close()
    if (account.capabilities.includes('store'))
      navigate('/store/' + account.provider)
    else if (account.capabilities.includes('library'))
      navigate('/library?provider=' + account.provider)
    else navigate('/settings/integrations')
  }

  return (
    <>
      <div className="eb-accounts" ref={anchor} onKeyDown={nav}>
        <button
          type="button"
          ref={trigger}
          aria-label="Account switcher"
          className="eb-account-trigger"
          title={current?.displayName || 'Manage accounts'}
          aria-haspopup="dialog"
          aria-expanded={open}
          onClick={() => setOpen(!open)}
        >
          <Avatar account={current} />
          <ChevronDown size={16} />
        </button>
        {open && (
          <div className="eb-account-menu" role="dialog" aria-label="Accounts">
            <h2>Accounts</h2>
            {status === 'loading' && <p role="status">Loading accounts…</p>}
            {status === 'error' && (
              <p role="alert">Couldn’t refresh your accounts.</p>
            )}
            {!connected.length &&
              status !== 'loading' &&
              status !== 'error' && <p>No accounts connected.</p>}
            {connected.map((account) => (
              <button
                key={account.provider}
                type="button"
                aria-pressed={current === account}
                onClick={() => switchTo(account)}
              >
                <span className="eb-provider-avatar">
                  <Avatar account={account} />
                  <ProviderMark provider={account.provider} size={15} />
                </span>
                <span className="eb-account-name">
                  <strong>
                    {account.displayName || providerName(account.provider)}
                  </strong>
                  <span>
                    {providerName(account.provider)}
                    {account.syncing && (
                      <span className="eb-sync">Syncing</span>
                    )}
                  </span>
                </span>
                {current === account && (
                  <Check size={16} aria-label="Selected" />
                )}
              </button>
            ))}
            <hr />
            <Link to="/settings/integrations" onClick={close}>
              <UsersRound size={18} /> Manage accounts
            </Link>
            {disconnectable.length > 0 && (
              <button
                type="button"
                className="eb-sign-out"
                onClick={() => {
                  close()
                  setConfirm(true)
                }}
              >
                <LogOut size={18} /> Sign out of all
              </button>
            )}
          </div>
        )}
      </div>
      {confirm && (
        <Modal
          open
          title="Sign out of all accounts?"
          onClose={() => setConfirm(false)}
        >
          <p>You’ll need to reconnect your accounts to sync your games.</p>
          <div className="eb-actions">
            <Button
              variant="secondary"
              data-autofocus
              onClick={() => setConfirm(false)}
            >
              Cancel
            </Button>
            <Button
              variant="danger"
              onClick={() => {
                setConfirm(false)
                void Promise.all(
                  disconnectable.map((account) =>
                    disconnect(account.provider)
                  )
                )
              }}
            >
              Sign out of all
            </Button>
          </div>
        </Modal>
      )}
    </>
  )
}

function DownloadIndicator() {
  const { downloads } = useEmber()
  const active = downloads.filter(
    (task) => !['complete', 'cancelled', 'error'].includes(task.state)
  )
  const total = active.reduce((n, task) => n + task.bytesTotal, 0)
  const progress = total
    ? Math.floor(
        (active.reduce((n, task) => n + task.bytesDone, 0) / total) * 100
      )
    : 0
  const label = active.length
    ? 'Downloads, ' + progress + '% complete'
    : 'Downloads'
  return (
    <Link
      to="/downloads"
      className="eb-download-link"
      title={label}
      aria-label={label}
    >
      <ProgressRing value={progress} size={32} label="Downloads progress">
        <ArrowDown size={17} />
      </ProgressRing>
    </Link>
  )
}

export interface TopBarProps {
  canGoBack: boolean
  canGoForward: boolean
  onSearch: () => void
}

export function TopBar({ canGoBack, canGoForward, onSearch }: TopBarProps) {
  const navigate = useNavigate()
  return (
    <header className="eb-topbar">
      <div className="eb-history">
        <button
          type="button"
          className="eb-icon-button"
          aria-label="Back"
          title="Back (Alt+Left)"
          disabled={!canGoBack}
          onClick={() => navigate(-1)}
        >
          <ChevronLeft size={22} />
        </button>
        <button
          type="button"
          className="eb-icon-button"
          aria-label="Forward"
          title="Forward (Alt+Right)"
          disabled={!canGoForward}
          onClick={() => navigate(1)}
        >
          <ChevronRight size={22} />
        </button>
      </div>
      <button
        type="button"
        className="eb-search-trigger"
        aria-haspopup="dialog"
        aria-keyshortcuts="Control+k Meta+k"
        aria-label="Search games, actions and settings"
        onClick={onSearch}
        onFocus={(event) => {
          // The native dialog returns focus to this button when it closes.
          if (!event.relatedTarget?.closest('dialog')) onSearch()
        }}
      >
        <Search size={18} />
        <span>Search games, actions and settings</span>
        <kbd>Ctrl K</kbd>
      </button>
      <div className="eb-toolbar">
        <DownloadIndicator />
        <AccountSwitcher />
      </div>
    </header>
  )
}
