import { useEffect, useMemo, useRef, useState } from 'react'
import { useLocation, useNavigate, useParams } from 'react-router-dom'
import {
  ArrowLeft,
  ChevronLeft,
  ChevronRight,
  Download,
  Gauge,
  Pause,
  Play
} from 'lucide-react'
import type { DownloadTask } from 'common/types/ember'
import {
  Button,
  EmptyState,
  ErrorState,
  Skeleton
} from 'frontend/components/ember'
import { gameKey, useEmber } from 'frontend/shell/useEmber'
import { WindowedRows } from './WindowedRows'
import { Picker, useViewportWidth } from './Shared'
import { DownloadRow } from './DownloadRow'
import { DownloadDetail } from './DownloadDetail'

function DownloadControls() {
  const { settings, updateSettings, downloads, download, isDemo } = useEmber()
  const [busy, setBusy] = useState(false)
  // Pause waiting jobs first so a busy store cannot start its next game in the middle of Pause all.
  const active = [
    ...downloads.filter((task) => task.state === 'queued'),
    ...downloads.filter((task) => task.state === 'downloading')
  ]
  const paused = downloads.filter((task) => task.state === 'paused')
  const concurrent = settings.concurrentDownloads
  const change = (value: number) =>
    updateSettings({ concurrentDownloads: Math.min(6, Math.max(1, value)) })
  async function all(tasks: DownloadTask[], action: 'pause' | 'resume') {
    setBusy(true)
    try {
      for (const task of tasks) await download(task.id, action)
    } finally {
      setBusy(false)
    }
  }
  return (
    <div className="library-tools">
      <Button
        variant="secondary"
        disabled={busy || !active.length}
        onClick={() => all(active, 'pause')}
      >
        <Pause size={16} /> Pause all
      </Button>
      <Button
        variant="secondary"
        disabled={busy || !paused.length}
        onClick={() => all(paused, 'resume')}
      >
        <Play size={16} /> Resume all
      </Button>
      <Picker
        label="Speed limit"
        disabled={!isDemo}
        icon={<Gauge size={17} />}
        value={String(settings.speedLimitBps || 0)}
        onChange={(value) =>
          void updateSettings({ speedLimitBps: Number(value) || undefined })
        }
      >
        <option value="0">Unlimited</option>
        {[1, 5, 10, 25].map((rate) => (
          <option key={rate} value={rate * 1e6}>
            {rate} MB/s
          </option>
        ))}
      </Picker>
      <div
        className="download-stepper"
        role="group"
        aria-label="Concurrent downloads"
      >
        <button
          type="button"
          disabled={concurrent <= 1}
          aria-label="Decrease concurrent downloads"
          onClick={() => change(concurrent - 1)}
        >
          <ChevronLeft size={16} />
        </button>
        <span aria-live="polite">{concurrent} at once</span>
        <button
          type="button"
          disabled={concurrent >= 6}
          aria-label="Increase concurrent downloads"
          onClick={() => change(concurrent + 1)}
        >
          <ChevronRight size={16} />
        </button>
      </div>
    </div>
  )
}

function Loading({ wide }: { wide: boolean }) {
  return (
    <div
      className="download-layout"
      aria-label="Loading downloads"
      aria-busy="true"
    >
      <div className="queue-loading">
        {Array.from({ length: 5 }, (_, index) => (
          <Skeleton key={index} variant="row" />
        ))}
      </div>
      {wide && <Skeleton variant="hero" />}
    </div>
  )
}

export function Downloads() {
  const { games, downloads, download, refresh, status, isDemo } = useEmber()
  const { taskId } = useParams()
  const navigate = useNavigate()
  const fromQueue = (useLocation().state as { fromQueue?: boolean } | null)
    ?.fromQueue
  const previous = useRef<string>()
  const wide = useViewportWidth() >= 1280
  const byId = useMemo(
    () => new Map(games.map((game) => [gameKey(game), game])),
    [games]
  )
  const gameFor = (task: DownloadTask) =>
    byId.get(gameKey({ provider: task.provider, id: task.gameId }))
  const selected =
    downloads.find((task) => task.id === taskId) ??
    (wide ? downloads[0] : undefined)
  const activeId = selected?.id
  useEffect(() => {
    if (wide) {
      previous.current = undefined
      return
    }
    if (activeId) {
      previous.current = activeId
      return
    }
    // When returning from the narrow detail route, put focus back on its queue row.
    if (!previous.current) return
    const index = downloads.findIndex((task) => task.id === previous.current)
    const frame = window.requestAnimationFrame(() => {
      const selector = '.queue-list [data-cell="' + index + '"] .queue-open'
      document.querySelector<HTMLButtonElement>(selector)?.focus()
      previous.current = undefined
    })
    return () => window.cancelAnimationFrame(frame)
  }, [wide, activeId, downloads])
  const ready = status !== 'loading' && status !== 'error'
  const showDetail = ready && status !== 'empty' && selected
  return (
    <section className="downloads-page" aria-labelledby="downloads-title">
      <header className="library-header">
        {showDetail && !wide && (
          <Button
            variant="secondary"
            aria-label="Back to queue"
            autoFocus={fromQueue}
            onClick={() =>
              fromQueue
                ? navigate(-1)
                : navigate('/downloads', { replace: true })
            }
          >
            <ArrowLeft size={18} />
          </Button>
        )}
        <h1 id="downloads-title">Downloads</h1>
        {ready && <DownloadControls />}
        {ready && !isDemo && (
          <p className="downloads-limits">
            Each store runs one download at a time. Connected stores manage
            their own bandwidth.
          </p>
        )}
      </header>
      {status === 'loading' ? (
        <Loading wide={wide} />
      ) : status === 'error' ? (
        <ErrorState
          title="Couldn’t load your downloads."
          onRetry={() => void refresh()}
        />
      ) : !downloads.length || status === 'empty' ? (
        <EmptyState
          title="Nothing downloading right now."
          icon={<Download size={36} />}
          action={<Button onClick={() => navigate('/')}>Browse store</Button>}
        />
      ) : (
        <div className="download-layout">
          {(wide || !selected) && (
            <section className="download-queue" aria-label="Download queue">
              <header>
                <h2>Queue</h2>
                <span className="library-count">
                  {downloads.length.toLocaleString()}
                </span>
              </header>
              <div data-queue-scroll={wide ? '' : undefined}>
                <WindowedRows
                  key={wide ? 'wide' : 'narrow'}
                  items={downloads}
                  label="Downloads"
                  className="queue-list"
                  itemKey={(task) => task.id}
                  rowHeight={88}
                  render={(task) => (
                    <DownloadRow
                      game={gameFor(task)}
                      task={task}
                      selected={task.id === selected?.id}
                      onSelect={() =>
                        navigate('/downloads/' + encodeURIComponent(task.id), {
                          replace: wide,
                          state: { fromQueue: !wide }
                        })
                      }
                      onAction={(action) => void download(task.id, action)}
                    />
                  )}
                />
              </div>
            </section>
          )}
          {selected && (
            <DownloadDetail
              key={selected.id}
              task={selected}
              game={gameFor(selected)}
            />
          )}
        </div>
      )}
    </section>
  )
}
