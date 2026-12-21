import { useRef, useState, type FormEvent } from 'react'
import {
  Check,
  CheckCircle2,
  ExternalLink,
  RefreshCw,
  Trash2
} from 'lucide-react'
import { steamSignInMessage, steamSignInMessages } from 'common/steamSignIn'
import type { Account, Capability, ProviderId } from 'common/types/ember'
import {
  Button,
  EmptyState,
  ErrorState,
  Modal,
  ProviderMark,
  Skeleton
} from 'frontend/components/ember'
import { useEmber } from 'frontend/shell/useEmber'
import { Row } from './Controls'

const badges: Partial<Record<Capability, string>> = {
  library: 'Library',
  store: 'Store',
  install: 'Install',
  'cloud-saves': 'Cloud saves',
  achievements: 'Achievements'
}

const summaries: Partial<Record<ProviderId, string>> = {
  steam:
    'Installed games work without signing in. Connect Steam to sync owned games.',
  manifests:
    'Writes Steam manifest files for SteamTools to unlock games in your Steam client.',
  epic: 'Find and install your Epic games.',
  gog: 'Bring your GOG collection to Ember.',
  amazon: 'Play games claimed with Prime.',
  itchio: 'Bring your indie games into your library.',
  humble: 'Import purchases from Humble Bundle.'
}

const priority = Object.keys(summaries)

function SteamKey({
  connected,
  locked,
  saving,
  onSaving
}: {
  connected: boolean
  locked: boolean
  saving: boolean
  onSaving: (saving: boolean) => void
}) {
  const { settings, updateSettings, native, offline, toast } = useEmber()
  const [key, setKey] = useState('')
  const [error, setError] = useState('')
  const input = useRef<HTMLInputElement>(null)
  const saved = settings.steamApiKeySaved

  async function save(value: string) {
    if (locked) return
    setError('')
    onSaving(true)
    try {
      await updateSettings({ steamApiKey: value })
      setKey('')
    } catch {
      setError('Could not update your key. Try again.')
    } finally {
      onSaving(false)
      requestAnimationFrame(() => {
        if (document.activeElement === document.body) input.current?.focus()
      })
    }
  }

  function submit(event: FormEvent) {
    event.preventDefault()
    if (locked || !key.trim()) return
    if (!/^[a-f0-9]{32}$/i.test(key.trim())) {
      setError('Enter all 32 characters of your key using 0â€“9 and Aâ€“F.')
      input.current?.focus()
      return
    }
    void save(key.trim())
  }

  async function openSteam() {
    try {
      const message = await native('steam-key')
      if (message) toast(message)
    } catch {
      toast('Could not open Steam. Try again.', true)
    }
  }

  return (
    <Row
      field="steamApiKey"
      stacked
      description={
        <>
          <span id="pref-key-help" role="status">
            {saved ? 'Key set.' : 'The Web API key is optional.'}{' '}
            {!connected && 'Connect Steam to import your library. '}
            Steam Store sign-in syncs owned games. An optional key adds playtime
            using public game details.
          </span>{' '}
          <button
            type="button"
            className="pref-link"
            disabled={offline}
            onClick={openSteam}
          >
            Get a key <ExternalLink size={13} aria-hidden="true" />
          </button>
        </>
      }
    >
      <form className="pref-key" onSubmit={submit} autoComplete="off">
        <input
          ref={input}
          type="password"
          autoComplete="new-password"
          spellCheck={false}
          placeholder={
            saved ? 'Enter a replacement key' : 'Enter your Web API key'
          }
          value={key}
          aria-label="Steam Web API key"
          aria-invalid={!!error}
          aria-describedby={
            error ? 'pref-key-error pref-key-help' : 'pref-key-help'
          }
          maxLength={128}
          readOnly={saving}
          onChange={(event) => {
            setError('')
            setKey(event.target.value)
          }}
        />
        <Button
          type="submit"
          variant="secondary"
          disabled={locked || !key.trim()}
        >
          {saving ? 'Savingâ€¦' : 'Save key'}
        </Button>
        {saved && (
          <Button
            variant="ghost"
            aria-label="Remove saved Steam Web API key"
            title="Remove saved key"
            onClick={() => save('')}
            disabled={locked}
          >
            <Trash2 size={16} aria-hidden="true" />
          </Button>
        )}
      </form>
      {error && (
        <div id="pref-key-error" className="pref-error" role="alert">
          {error}
        </div>
      )}
    </Row>
  )
}

interface AccountCardProps {
  account: Account
  compact?: boolean
  disabled?: boolean
  onBusy?: (busy: boolean) => void
}

export function AccountCard({
  account,
  compact,
  disabled,
  onBusy
}: AccountCardProps) {
  const { offline, providerName, connect, refresh, disconnect, settings } =
    useEmber()
  const [pending, setPending] = useState<'connect' | 'sync' | 'disconnect'>()
  const [savingKey, setSavingKey] = useState(false)
  const [error, setError] = useState('')
  const [confirm, setConfirm] = useState(false)
  const card = useRef<HTMLElement>(null)
  const { provider, connected, displayName, lastSync, capabilities } = account
  const name = account.providerName ?? providerName(provider)
  const canDisconnect = account.disconnectable !== false
  const locked = !!(disabled || pending || account.syncing || savingKey)
  const needsKey = provider === 'steam' && !settings.steamApiKeySaved
  const message = error || account.syncError
  const cancelled = message === steamSignInMessages.cancelled
  const syncTime = lastSync && Number.isFinite(lastSync) && new Date(lastSync)
  async function run(action: 'connect' | 'sync' | 'disconnect') {
    if (locked) return
    const hadFocus = confirm || card.current?.contains(document.activeElement)
    setConfirm(false)
    setError('')
    setPending(action)
    onBusy?.(true)
    try {
      await { connect, sync: refresh, disconnect }[action](provider)
    } catch (reason) {
      setError(
        action === 'connect'
          ? (provider === 'steam' && steamSignInMessage(reason)) ||
              "Couldn't connect. Try again, or check the account settings."
          : action === 'sync'
            ? 'Could not sync this account. Try again.'
            : 'Could not disconnect this account. Try again.'
      )
    } finally {
      setPending(undefined)
      onBusy?.(false)
      // A successful connection replaces the focused button. Keep directional
      // navigation in this row unless the user moved elsewhere during sign-in.
      if (hadFocus)
        requestAnimationFrame(() => {
          if (document.activeElement !== document.body || !card.current) return
          const button = card.current.querySelector<HTMLButtonElement>(
            '.pref-account-main button:enabled'
          )
          ;(button ?? card.current).focus()
        })
    }
  }

  return (
    <article
      ref={card}
      tabIndex={-1}
      className={
        compact ? 'pref-account pref-account--compact' : 'pref-account'
      }
      aria-label={name}
      aria-busy={!!pending || savingKey}
    >
      <div className="pref-account-main">
        <span className="pref-store-mark">
          <ProviderMark provider={provider} size={compact ? 24 : 28} />
        </span>
        <div className="pref-account-info" aria-live="polite">
          <h3>{name}</h3>
          {connected ? (
            <span className="pref-connected">
              {!compact && <CheckCircle2 size={14} aria-hidden="true" />}
              {displayName ? `Connected as ${displayName}` : 'Connected'}
            </span>
          ) : (
            <div className="pref-description">
              {compact
                ? (summaries[provider] ?? 'Add games from this account.')
                : 'Not connected'}
            </div>
          )}
          {compact && connected && needsKey && (
            <div className="pref-description">
              Owned games sync through Steam Store sign-in.
            </div>
          )}
        </div>
        {connected ? (
          compact ? (
            <Check size={20} aria-hidden="true" className="pref-check" />
          ) : (
            <div className="pref-actions">
              <Button
                variant="secondary"
                size="sm"
                disabled={locked || offline}
                aria-describedby={needsKey ? 'pref-steam-scan' : undefined}
                onClick={() => run('sync')}
              >
                <RefreshCw size={14} aria-hidden="true" />
                {pending === 'sync' || account.syncing
                  ? 'Syncingâ€¦'
                  : 'Sync now'}
              </Button>
              {canDisconnect && (
                <Button
                  variant="ghost"
                  size="sm"
                  disabled={locked}
                  onClick={() => setConfirm(true)}
                >
                  {pending === 'disconnect' ? 'Disconnectingâ€¦' : 'Disconnect'}
                </Button>
              )}
            </div>
          )
        ) : (
          <Button
            variant="secondary"
            size="sm"
            disabled={locked || offline}
            onClick={() => run('connect')}
          >
            {pending === 'connect' ? 'Connectingâ€¦' : 'Connect'}
          </Button>
        )}
      </div>
      {message && (
        <div
          className={cancelled ? 'pref-description' : 'pref-error'}
          role={cancelled ? 'status' : 'alert'}
        >
          {message}
        </div>
      )}
      {!compact && (
        <div className="pref-account-meta">
          <div className="pref-badges" role="group" aria-label="Capabilities">
            {capabilities.map(
              (cap) => badges[cap] && <span key={cap}>{badges[cap]}</span>
            )}
          </div>
          {connected && needsKey && (
            <span id="pref-steam-scan">
              Sync checks your Steam Store account and installed games.
            </span>
          )}
          {connected && !needsKey && (
            <span>
              {syncTime ? (
                <time dateTime={syncTime.toISOString()}>
                  Last sync{' '}
                  {syncTime.toLocaleString([], {
                    dateStyle: 'medium',
                    timeStyle: 'short'
                  })}
                </time>
              ) : (
                'Not synced yet'
              )}
            </span>
          )}
        </div>
      )}
      {!compact && provider === 'steam' && (
        <SteamKey
          connected={connected}
          locked={locked}
          saving={savingKey}
          onSaving={setSavingKey}
        />
      )}
      <Modal
        open={confirm && canDisconnect}
        title={`Disconnect ${name}?`}
        onClose={() => setConfirm(false)}
      >
        <p className="pref-description">
          You can reconnect this account in Integrations. Installed games will
          stay on disk.
        </p>
        <div className="pref-actions pref-actions--end">
          <Button variant="secondary" onClick={() => setConfirm(false)}>
            Cancel
          </Button>
          <Button variant="danger" onClick={() => run('disconnect')}>
            Disconnect
          </Button>
        </div>
      </Modal>
    </article>
  )
}

export function Accounts({
  compact,
  onBusy
}: Pick<AccountCardProps, 'compact' | 'onBusy'>) {
  const { accounts, status, refresh, offline } = useEmber()
  const [busy, setBusy] = useState<ProviderId>()
  const rank = (account: Account) => {
    const index = priority.indexOf(account.provider)
    return index === -1 ? priority.length : index
  }
  const providers = accounts
    .filter(
      ({ provider, capabilities }) =>
        provider !== 'local' &&
        !(compact && provider === 'humble') &&
        capabilities.length
    )
    .sort((a, b) => rank(a) - rank(b))

  if (status === 'loading')
    return (
      <div
        className="pref-account-list"
        role="status"
        aria-label="Loading accounts"
        aria-busy="true"
      >
        {[0, 1, 2].map((key) => (
          <Skeleton key={key} variant="row" />
        ))}
      </div>
    )
  if (status === 'error')
    return (
      <ErrorState title="Could not load accounts." onRetry={() => refresh()} />
    )
  if (!providers.length)
    return (
      <EmptyState
        title="No stores available"
        body="Connect a store when your providers are available."
      />
    )
  return (
    <div
      className="pref-account-list"
      id="pref-accounts"
      tabIndex={-1}
      role="group"
      aria-label="Connected accounts"
    >
      {offline && compact && (
        <p className="pref-description" role="status">
          Youâ€™re offline. You can connect accounts later.
        </p>
      )}
      {providers.map((account) => (
        <AccountCard
          key={account.provider}
          account={account}
          compact={compact}
          disabled={busy !== undefined && busy !== account.provider}
          onBusy={(working) => {
            setBusy(working ? account.provider : undefined)
            onBusy?.(working)
          }}
        />
      ))}
    </div>
  )
}
