import { useCallback, useEffect, useId, useRef, useState } from 'react'
import { ArrowRight, Check, Folder, FolderPlus } from 'lucide-react'
import {
  Button,
  ErrorState,
  ProgressBar,
  Skeleton
} from 'frontend/components/ember'
import { useEmber } from 'frontend/shell/useEmber'
import type { NativeInfo } from 'common/types/ember'
import { Row, Toggle } from './Controls'

export function useDeviceInfo() {
  const { info, isDemo } = useEmber()
  const [data, setData] = useState<NativeInfo>()
  const [failed, setFailed] = useState(false)
  const [revision, setRevision] = useState(0)
  const fetchInfo = useRef(info)
  useEffect(() => {
    fetchInfo.current = info
  }, [info])
  useEffect(() => {
    let mounted = true
    setData(undefined)
    setFailed(false)
    void fetchInfo.current().then(
      (next) => {
        if (mounted) setData(next)
      },
      () => {
        if (mounted) setFailed(true)
      }
    )
    return () => {
      mounted = false
    }
  }, [revision, isDemo])

  const reload = useCallback(() => setRevision((n) => n + 1), [])
  return { data, failed, reload }
}

export function LocalMetadata({
  busy,
  onBusy
}: {
  busy: boolean
  onBusy: (busy: boolean) => void
}) {
  const { settings, updateSettings } = useEmber()
  const enabled = settings.localMetadata ?? true
  const description = useId()

  async function save(localMetadata: boolean) {
    // The switch updates optimistically. Wait for the desktop preference before importing.
    onBusy(true)
    try {
      await updateSettings({ localMetadata })
    } finally {
      onBusy(false)
    }
  }

  return (
    <Row
      field="localMetadata"
      description={
        <span id={description}>
          Ember matches folders and executables locally. For artwork, DRM
          notices, Linux ratings and IGN links, Ember sends only game titles or
          public app IDs to Steam, GOG, ProtonDB and Wikidata. Files and paths
          stay on this device.
          {!enabled && ' Saved matches stay in your library.'}
        </span>
      }
    >
      <Toggle
        field="localMetadata"
        checked={enabled}
        busy={busy}
        describedBy={description}
        onChange={save}
      />
    </Row>
  )
}

interface Props {
  onDone: () => void
  onBusy: (busy: boolean) => void
  onboarding?: boolean
}

export function Scanner({ onDone, onBusy, onboarding }: Props) {
  const { scan, pickFolder } = useEmber()
  const { data, failed, reload } = useDeviceInfo()
  const [custom, setCustom] = useState<string[]>([])
  const [unselected, setUnselected] = useState<string[]>([])
  const [counts, setCounts] = useState<Record<string, number>>()
  const [pending, setPending] = useState<'scan' | 'pick' | 'metadata'>()
  const done = useRef<HTMLButtonElement>(null)
  const [error, setError] = useState('')
  const folders = [...new Set([...(data?.folders ?? []), ...custom])]
  const selected = folders.filter((path) => !unselected.includes(path))

  useEffect(() => {
    if (counts && !pending && document.activeElement === document.body)
      done.current?.focus()
  }, [counts, pending])

  function toggle(path: string, checked: boolean) {
    setCounts(undefined)
    setUnselected((paths) =>
      checked ? paths.filter((p) => p !== path) : [...paths, path]
    )
  }

  async function run(action: 'scan' | 'pick') {
    setPending(action)
    onBusy(true)
    setError('')
    try {
      if (action === 'scan') {
        setCounts(await scan(selected))
      } else {
        const folder = await pickFolder()
        if (folder) {
          setCustom((paths) => [...paths, folder])
          toggle(folder, true)
        }
      }
    } catch {
      setError(
        action === 'scan'
          ? 'Could not scan the selected folders. Check the paths and try again.'
          : 'Could not open the folder picker. Try again.'
      )
    } finally {
      setPending(undefined)
      onBusy(false)
    }
  }

  if (failed)
    return (
      <ErrorState title="Could not find your game folders." onRetry={reload} />
    )
  if (!data)
    return <Skeleton variant="row" aria-label="Looking for game folders" />

  return (
    <div className="pref-scanner" aria-busy={!!pending}>
      {folders.length ? (
        <div
          className="pref-paths"
          role="group"
          aria-label="Game folders"
          aria-live="polite"
        >
          {folders.map((path) => {
            const checked = selected.includes(path)
            const count = counts?.[path]
            return (
              <label key={path}>
                <input
                  type="checkbox"
                  checked={checked}
                  disabled={!!pending}
                  onChange={(e) => toggle(path, e.target.checked)}
                />
                <Folder size={18} aria-hidden="true" />
                <span>{path}</span>
                {pending === 'scan' && checked && <small>Scanning…</small>}
                {count !== undefined && (
                  <small>
                    <Check size={14} aria-hidden="true" />
                    {count} {count === 1 ? 'game' : 'games'}
                  </small>
                )}
              </label>
            )
          })}
        </div>
      ) : (
        <p className="pref-description">
          No folders detected. Add a folder to scan.
        </p>
      )}
      {onboarding && (
        <div className="pref-group">
          <LocalMetadata
            busy={!!pending}
            onBusy={(saving) => {
              setPending(saving ? 'metadata' : undefined)
              onBusy(saving)
            }}
          />
        </div>
      )}
      {pending === 'scan' && <ProgressBar label="Scanning folders" />}
      {error && (
        <div className="pref-error" role="alert">
          {error}
        </div>
      )}
      <div className="pref-actions">
        <Button
          variant="secondary"
          disabled={!!pending || folders.length >= 100}
          onClick={() => run('pick')}
        >
          <FolderPlus size={17} aria-hidden="true" /> Add folder
        </Button>
        {counts ? (
          <Button ref={done} onClick={onDone} disabled={!!pending}>
            {onboarding ? 'Continue' : 'Done'}{' '}
            {onboarding && <ArrowRight size={17} aria-hidden="true" />}
          </Button>
        ) : (
          <Button
            disabled={!selected.length || !!pending}
            onClick={() => run('scan')}
          >
            {pending === 'scan' ? 'Scanning…' : 'Scan'}
          </Button>
        )}
      </div>
    </div>
  )
}
