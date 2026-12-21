import { useEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import {
  ExternalLink,
  FileJson,
  FolderOpen,
  HardDrive,
  Plus,
  ScanLine
} from 'lucide-react'
import type { NativeAction, NativeInfo, ProviderId } from 'common/types/ember'
import {
  Button,
  ErrorState,
  Modal,
  ProgressBar,
  ProviderMark,
  Skeleton
} from 'frontend/components/ember'
import { useEmber } from 'frontend/shell/useEmber'
import { WindowedRows } from '../Library/WindowedRows'
import { bytes } from '../Library/model'
import { Accounts } from './AccountCard'
import { Row, Select } from './Controls'
import { LocalMetadata, Scanner, useDeviceInfo } from './Scanner'
import { GameDatabase, LauncherUpdate } from './Updates'

function useNativeAction() {
  const { native, toast } = useEmber()
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  async function run(action: NativeAction) {
    setMessage('')
    setBusy(true)
    try {
      const result = await native(action)
      if (result)
        setMessage(
          action === 'add-local' ? `${result} added to your library.` : result
        )
    } catch {
      toast(
        action === 'import-detection'
          ? 'Could not import the list. Check that the file uses Discord’s application JSON format.'
          : 'Could not complete that action. Try again.',
        true
      )
    } finally {
      setBusy(false)
    }
  }
  const feedback = message && (
    <p className="pref-description" role="status">
      {message}
    </p>
  )
  return { busy, run, feedback }
}

function DiskUsage({ info }: { info: NativeInfo }) {
  const { games, entry, providerName } = useEmber()
  const { diskFreeBytes, diskTotalBytes } = info
  const usage = new Map<ProviderId, number>()
  let total = 0
  for (const game of games) {
    const item = entry(game)
    if (!(item?.installed ?? game.installed)) continue
    const size = item?.sizeOnDisk ?? game.sizeBytes ?? 0
    usage.set(game.provider, (usage.get(game.provider) ?? 0) + size)
    total += size
  }

  return (
    <Row field="usage" stacked>
      <div className="pref-disk">
        <HardDrive size={22} aria-hidden="true" />
        <span>
          {diskFreeBytes !== undefined
            ? `${bytes(diskFreeBytes)} free`
            : 'Free space unavailable'}
        </span>
        {diskTotalBytes !== undefined && (
          <span>of {bytes(diskTotalBytes)}</span>
        )}
        <span>Default drive</span>
      </div>
      {!!diskTotalBytes && diskFreeBytes !== undefined && (
        <ProgressBar
          label="Used space"
          value={100 * (1 - diskFreeBytes / diskTotalBytes)}
        />
      )}
      {usage.size ? (
        <div className="pref-provider-storage">
          <p className="pref-description">
            Installed games across all drives · {bytes(total)}
          </p>
          {[...usage]
            .sort((a, b) => b[1] - a[1])
            .map(([provider, size]) => (
              <div key={provider}>
                <ProviderMark provider={provider} size={18} />
                {providerName(provider)}
                <ProgressBar
                  label={providerName(provider) + ' share of games'}
                  value={total ? (size / total) * 100 : 0}
                />
                <span>{size ? bytes(size) : 'Unknown'}</span>
              </div>
            ))}
        </div>
      ) : (
        <p className="pref-description">No installed games found.</p>
      )}
    </Row>
  )
}

export function Storage() {
  const { data, failed, reload } = useDeviceInfo()
  const { busy, run, feedback } = useNativeAction()
  const [review, setReview] = useState(false)
  if (failed)
    return (
      <ErrorState
        title="Could not read storage information."
        onRetry={reload}
      />
    )
  if (!data) return <Skeleton variant="row" />
  const files = data.orphans
  return (
    <>
      <div className="pref-group">
        <DiskUsage info={data} />
      </div>
      <div className="pref-group">
        <Row
          field="cleanup"
          description={
            files.length
              ? `${files.length} unused cache ${files.length === 1 ? 'file' : 'files'} found.`
              : 'No orphaned files found.'
          }
        >
          <Button
            variant="secondary"
            onClick={() => setReview(true)}
            disabled={busy || !files.length}
          >
            Clean up
          </Button>
        </Row>
      </div>
      {feedback}
      <Modal
        open={review}
        title="Review unused files"
        onClose={() => setReview(false)}
      >
        <p className="pref-description">
          Only the files listed here will move to the trash.
        </p>
        <div data-queue-scroll className="pref-cleanup" tabIndex={0}>
          <WindowedRows
            items={files}
            label="Orphaned files"
            className="pref-cleanup-list"
            rowHeight={36}
            itemKey={(path) => path}
            render={(path) => <span title={path}>{path}</span>}
          />
        </div>
        <div className="pref-actions pref-actions--end">
          <Button variant="secondary" onClick={() => setReview(false)}>
            Cancel
          </Button>
          <Button
            variant="danger"
            onClick={async () => {
              setReview(false)
              await run('cleanup')
              reload()
            }}
          >
            Move to trash
          </Button>
        </div>
      </Modal>
    </>
  )
}

function GameDetection({
  busy,
  run
}: Pick<ReturnType<typeof useNativeAction>, 'busy' | 'run'>) {
  const { isDemo } = useEmber()
  const { data, failed, reload } = useDeviceInfo()
  const primary = useRef<HTMLButtonElement>(null)
  const restoreFocus = useRef(false)
  const count = data?.detectionCount ?? 0
  const imported = count > 0

  useEffect(() => {
    if (!restoreFocus.current || (!data && !failed)) return
    restoreFocus.current = false
    if (document.activeElement === document.body) primary.current?.focus()
  }, [data, failed])

  function refresh() {
    restoreFocus.current = true
    reload()
  }

  async function change(action: 'import-detection' | 'remove-detection') {
    await run(action)
    refresh()
  }

  return (
    <Row
      field="gameDetection"
      description={
        <>
          Add an optional JSON list in Discord’s application format if you have
          permission to use it. This list stays local and updates only when you
          replace it.
          {isDemo ? (
            ' Imports are available in the desktop app.'
          ) : failed ? (
            <div className="pref-error" role="alert">
              Could not read the detection list.
            </div>
          ) : imported ? (
            <div role="status">
              {count.toLocaleString()} {count === 1 ? 'game' : 'games'} in your
              imported list.
            </div>
          ) : null}
        </>
      }
    >
      {failed && !isDemo ? (
        <Button ref={primary} variant="secondary" size="sm" onClick={refresh}>
          Retry
        </Button>
      ) : (
        <div className="pref-actions">
          <Button
            ref={primary}
            variant="secondary"
            size="sm"
            disabled={busy || !data || isDemo}
            onClick={() => change('import-detection')}
          >
            <FileJson size={16} aria-hidden="true" />
            {imported ? 'Replace JSON' : 'Import JSON'}
          </Button>
          {imported && !isDemo && (
            <Button
              variant="ghost"
              size="sm"
              disabled={busy}
              onClick={() => change('remove-detection')}
            >
              Remove list
            </Button>
          )}
        </div>
      )}
    </Row>
  )
}

export function Integrations() {
  const { accounts } = useEmber()
  const { busy, run, feedback } = useNativeAction()
  const [scanning, setScanning] = useState(false)
  const [locked, setLocked] = useState(false)
  const local = accounts.some(
    (account) =>
      account.provider === 'local' && account.capabilities.includes('library')
  )
  return (
    <>
      <Accounts />
      {local && (
        <div className="pref-group">
          <LocalMetadata busy={busy || locked} onBusy={setLocked} />
          <GameDatabase busy={locked} />
          <GameDetection busy={busy || locked} run={run} />
          <Row field="scan" description="Add games already on this computer.">
            <div className="pref-actions">
              <Button
                variant="secondary"
                disabled={busy || locked}
                onClick={() => setScanning(true)}
              >
                <ScanLine size={16} aria-hidden="true" /> Scan folders
              </Button>
              <Button
                variant="secondary"
                disabled={busy || locked}
                onClick={() => run('add-local')}
              >
                <Plus size={16} aria-hidden="true" /> Add game
              </Button>
            </div>
          </Row>
          <Row
            field="heroic"
            description="Add games already installed by the Heroic launcher."
          >
            <Button
              variant="secondary"
              disabled={busy || locked}
              onClick={() => run('import-heroic')}
            >
              <FolderOpen size={16} aria-hidden="true" /> Import from Heroic
            </Button>
          </Row>
        </div>
      )}
      {feedback}
      <Modal
        open={scanning}
        onClose={() => {
          if (!locked) setScanning(false)
        }}
        title="Scan for installed games"
      >
        <Scanner onDone={() => setScanning(false)} onBusy={setLocked} />
      </Modal>
    </>
  )
}

export function Advanced() {
  const { settings, updateSettings } = useEmber()
  const { busy, run, feedback } = useNativeAction()
  const navigate = useNavigate()
  return (
    <>
      <div className="pref-group">
        <Row field="logLevel">
          <Select
            field="logLevel"
            value={settings.logLevel ?? 'info'}
            options={{
              error: 'Errors',
              warn: 'Warnings',
              info: 'Info',
              debug: 'Debug'
            }}
            onChange={(logLevel) => updateSettings({ logLevel })}
          />
        </Row>
        <Row field="config">
          <Button
            variant="secondary"
            disabled={busy}
            onClick={() => run('open-config')}
          >
            <FolderOpen size={16} aria-hidden="true" /> Open folder
          </Button>
        </Row>
      </div>
      <div className="pref-group">
        <Row
          field="transfer"
          description="Transfer preferences with a JSON file. Account credentials stay on this device."
        >
          <div className="pref-actions">
            <Button
              variant="secondary"
              disabled={busy}
              onClick={() => run('export')}
            >
              Export
            </Button>
            <Button
              variant="secondary"
              disabled={busy}
              onClick={() => run('import')}
            >
              Import
            </Button>
          </div>
        </Row>
        <Row
          field="cache"
          description="Game artwork will download again as needed."
        >
          <Button
            variant="secondary"
            disabled={busy}
            onClick={() => run('clear-cache')}
          >
            Clear cache
          </Button>
        </Row>
        <Row
          field="onboarding"
          description="Reopen setup without changing your library."
        >
          <Button
            variant="secondary"
            disabled={busy}
            onClick={async () => {
              navigate('/', { replace: true })
              await updateSettings({ onboardingComplete: false })
            }}
          >
            Reset onboarding
          </Button>
        </Row>
      </div>
      {feedback}
    </>
  )
}

export function About() {
  const { appUpdate } = useEmber()
  const { data, failed, reload } = useDeviceInfo()
  const { busy, run, feedback } = useNativeAction()
  const previous = useRef(appUpdate?.phase)
  useEffect(() => {
    if (previous.current === 'installing' && appUpdate?.phase === 'current')
      reload()
    previous.current = appUpdate?.phase
  }, [appUpdate?.phase, reload])
  if (failed)
    return (
      <ErrorState
        title="Could not read version information."
        onRetry={reload}
      />
    )
  if (!data) return <Skeleton variant="row" />
  return (
    <>
      <div className="pref-brand">
        <img src="./ember.svg" alt="" width={44} height={44} /> Ember
      </div>
      <div className="pref-group">
        <Row field="version" description="Base release v2.22.4">
          <span>{data.version}</span>
        </Row>
        <LauncherUpdate />
        <Row field="licence" description="GPL-3.0-only">
          <button
            type="button"
            className="pref-link"
            disabled={busy}
            onClick={() => run('license')}
          >
            COPYING <ExternalLink size={14} aria-hidden="true" />
          </button>
        </Row>
        <Row field="credits" stacked>
          <p className="pref-description">
            Built by the Ember and upstream launcher contributors with
            Legendary, GOGdl and Nile. Interfaces use Archivo, Inter, Lucide and
            Font Awesome.
          </p>
        </Row>
      </div>
      {feedback}
    </>
  )
}
