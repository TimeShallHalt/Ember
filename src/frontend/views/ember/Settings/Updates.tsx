import { useState } from 'react'
import { RefreshCw, RotateCw } from 'lucide-react'
import { Button, ProgressBar } from 'frontend/components/ember'
import { useEmber } from 'frontend/shell/useEmber'
import { Row } from './Controls'

const actions = {
  'check-updates': 'Check now',
  'restart-update': 'Restart to update',
  'refresh-database': 'Refresh database'
}

function UpdateButton({
  action,
  disabled,
  working
}: {
  action: keyof typeof actions
  disabled: boolean
  working: boolean
}) {
  const { native, toast } = useEmber()
  const [request, setRequest] = useState<keyof typeof actions>()
  const pending = request === action
  const restart = action === 'restart-update'
  const Icon = restart ? RotateCw : RefreshCw

  async function start() {
    if (disabled || working || pending) return
    setRequest(action)
    try {
      const message = await native(action)
      if (message) toast(message)
    } catch {
      toast(
        restart
          ? 'Could not restart Ember. Try again.'
          : 'Could not start the update. Try again.',
        true
      )
    } finally {
      setRequest((active) => (active === action ? undefined : active))
    }
  }

  return (
    <div className="pref-actions">
      <Button
        variant={restart ? 'primary' : 'secondary'}
        size={action === 'refresh-database' ? 'sm' : 'md'}
        disabled={disabled}
        aria-disabled={working || pending || undefined}
        onClick={start}
      >
        <Icon size={16} aria-hidden="true" />
        {actions[action]}
      </Button>
    </div>
  )
}

function Timestamp({ label, at }: { label: string; at?: number }) {
  if (!at) return null
  const date = new Date(at)
  if (!Number.isFinite(date.getTime())) return null
  return (
    <time dateTime={date.toISOString()}>
      {label}{' '}
      {date.toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })}
    </time>
  )
}

export function LauncherUpdate() {
  const { appUpdate, offline } = useEmber()
  const phase = appUpdate?.phase ?? 'idle'
  const version = appUpdate?.version ? 'Ember ' + appUpdate.version : 'Ember'
  const restart = phase === 'ready' || phase === 'installing'
  const downloading = phase === 'downloading'
  const working = phase === 'checking' || downloading || phase === 'installing'
  const percent =
    appUpdate?.percent !== undefined && Number.isFinite(appUpdate.percent)
      ? Math.max(0, Math.min(100, Math.round(appUpdate.percent)))
      : undefined
  const status = {
    idle: 'New stable releases download automatically from GitHub.',
    checking: 'Checking for updates…',
    current: 'Ember is up to date.',
    downloading: 'Downloading ' + version + '…',
    ready: version + ' is ready to install.',
    installing: 'Installing ' + version + '…',
    unsupported:
      appUpdate?.message || 'Updates are unavailable for this build.',
    error: appUpdate?.message || 'Could not update Ember. Try again.'
  }

  return (
    <Row
      field="check"
      description={
        <div className="pref-update">
          <div
            role="status"
            className={phase === 'error' ? 'pref-error' : undefined}
          >
            {status[phase]}
          </div>
          {downloading && (
            <div className="pref-update-progress">
              <ProgressBar label="Launcher update" value={percent} />
              {percent !== undefined && <span>{percent}%</span>}
            </div>
          )}
          <Timestamp label="Last checked" at={appUpdate?.checkedAt} />
          {offline && !restart && phase !== 'unsupported' && (
            <span>Connect to the internet to check for updates.</span>
          )}
        </div>
      }
    >
      <UpdateButton
        action={restart ? 'restart-update' : 'check-updates'}
        disabled={phase === 'unsupported' || (offline && !restart)}
        working={working}
      />
    </Row>
  )
}

export function GameDatabase({ busy }: { busy: boolean }) {
  const { databaseUpdate, settings, offline } = useEmber()
  const phase =
    settings.localMetadata === false
      ? 'disabled'
      : (databaseUpdate?.phase ?? 'idle')
  const count = databaseUpdate?.count
  const status = {
    idle: '',
    checking: 'Checking the game database…',
    downloading: 'Downloading the game database…',
    current: 'The game database is up to date.',
    disabled: 'Turn on “Look up local game info” to refresh the database.',
    error:
      databaseUpdate?.message ||
      'Could not refresh the game database. Try again.'
  }

  return (
    <Row
      field="gameDatabase"
      description={
        <div className="pref-update">
          <span>
            {phase === 'disabled'
              ? 'Automatic updates from the public Ludusavi index are paused.'
              : 'Ember checks the public Ludusavi index daily for new game detection rules.'}
          </span>
          <div className="pref-update-history">
            {count !== undefined && (
              <span>
                {count.toLocaleString()} {count === 1 ? 'entry' : 'entries'}
              </span>
            )}
            {databaseUpdate?.updatedAt ? (
              <Timestamp label="Last updated" at={databaseUpdate.updatedAt} />
            ) : (
              <span>Bundled with Ember</span>
            )}
            <Timestamp label="Last checked" at={databaseUpdate?.checkedAt} />
          </div>
          <div
            role="status"
            className={phase === 'error' ? 'pref-error' : undefined}
          >
            {status[phase]}
          </div>
          {phase === 'downloading' && (
            <ProgressBar label="Game database update" />
          )}
          {offline && phase !== 'disabled' && (
            <span>Connect to the internet to refresh the database.</span>
          )}
        </div>
      }
    >
      <UpdateButton
        action="refresh-database"
        disabled={offline || busy || phase === 'disabled'}
        working={phase === 'checking' || phase === 'downloading'}
      />
    </Row>
  )
}
