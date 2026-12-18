import { useEffect, useMemo, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { Clock3, HardDrive, Hourglass, Pin, Zap } from 'lucide-react'
import type { DownloadTask, GameSummary } from 'common/types/ember'
import { Button, ProgressRing, ProviderMark } from 'frontend/components/ember'
import { gamePath, useEmber } from 'frontend/shell/useEmber'
import { DownloadActions } from './DownloadRow'
import { bytes, downloadLabels, duration, progress } from './model'

function Elapsed({ task }: { task: DownloadTask }) {
  const [now, setNow] = useState(Date.now)
  const active = [
    'downloading',
    'preparing',
    'verifying',
    'installing',
    'extracting'
  ].includes(task.state)
  const ticking = !!task.startedAt && active
  const stopped = useMemo(
    () =>
      task.startedAt && task.state === 'paused' ? Date.now() : task.finishedAt,
    [task.startedAt, task.state, task.finishedAt]
  )
  const until = stopped ?? (active ? now : undefined)
  useEffect(() => {
    if (!ticking) return
    const timer = window.setInterval(() => setNow(Date.now()), 1000)
    return () => window.clearInterval(timer)
  }, [ticking])
  return (
    <>
      {until && task.startedAt
        ? duration(Math.max(0, (until - task.startedAt) / 1000))
        : '—'}
    </>
  )
}

function DownloadLog({ task }: { task: DownloadTask }) {
  const log = useRef<HTMLPreElement>(null)
  const [pinned, setPinned] = useState(true)
  const lines = task.log?.slice(-100).join('\n')
  useEffect(() => {
    if (pinned && log.current) log.current.scrollTop = log.current.scrollHeight
  }, [pinned, lines])
  return (
    <section className="download-log" aria-label="Download log">
      <header>
        <h3>Download log</h3>
        <Button
          variant="ghost"
          size="sm"
          onClick={() => setPinned((value) => !value)}
          aria-pressed={pinned}
          title="Keep the latest line in view"
        >
          <Pin size={14} fill={pinned ? 'currentColor' : 'none'} /> Pin
        </Button>
      </header>
      <pre
        ref={log}
        tabIndex={0}
        role="log"
        aria-live="off"
        aria-label="Log messages"
      >
        {lines || 'No log entries yet.'}
      </pre>
    </section>
  )
}

export function DownloadDetail({
  game,
  task
}: {
  game?: GameSummary
  task: DownloadTask
}) {
  const { download, providerName } = useEmber()
  const [failed, setFailed] = useState<string>()
  const art = game?.heroUrl || game?.capsuleUrl || game?.coverUrl
  const title = game?.title || task.gameId
  const percent = progress(task)
  const tracked = task.bytesTotal > 0 || task.state === 'complete'
  const active = task.state === 'downloading'
  const state = downloadLabels[task.state]
  return (
    <article
      className="download-detail"
      data-state={task.state}
      aria-labelledby="download-title"
    >
      <header className="download-banner">
        {art && failed !== art && (
          <img
            src={art}
            alt=""
            loading="lazy"
            width={960}
            height={360}
            onError={() => setFailed(art)}
          />
        )}
        <div className="download-identity">
          <span>
            <ProviderMark provider={task.provider} size={16} />
            {providerName(task.provider)}
          </span>
          <h2 id="download-title">
            {game ? <Link to={gamePath(game)}>{title}</Link> : title}
          </h2>
        </div>
      </header>
      <div className="download-body">
        <div className="download-lead">
          <ProgressRing
            value={percent}
            size={120}
            label={title + ' progress'}
            hideLabel={!tracked}
          >
            {tracked ? undefined : '—'}
          </ProgressRing>
          <div className="download-lead-copy">
            <span
              className="download-state"
              role="status"
              aria-live="polite"
              aria-atomic="true"
            >
              {state}
              <span className="download-visually-hidden">
                {tracked && ' ' + percent + '%'}
              </span>
            </span>
            <p>
              {bytes(task.bytesDone)}{' '}
              <span>
                of{' '}
                {task.bytesTotal > 0 ? bytes(task.bytesTotal) : 'unknown size'}
              </span>
            </p>
            <DownloadActions
              task={task}
              onAction={(action) => void download(task.id, action)}
            />
          </div>
        </div>
        {task.state === 'error' && (
          <p role="alert" className="download-error">
            {task.error ||
              'Install failed. Check your connection and try again.'}
          </p>
        )}
        <dl className="download-stats">
          <div>
            <dt>
              <Zap size={15} />
              Speed
            </dt>
            <dd>{active ? bytes(task.speedBps) + '/s' : '—'}</dd>
          </div>
          <div>
            <dt>
              <Clock3 size={15} />
              Elapsed
            </dt>
            <dd>
              <Elapsed task={task} />
            </dd>
          </div>
          <div>
            <dt>
              <Hourglass size={15} />
              Remaining
            </dt>
            <dd>{active ? duration(task.etaSeconds) : '—'}</dd>
          </div>
          <div>
            <dt>
              <HardDrive size={15} />
              Free space
            </dt>
            <dd>{bytes(task.diskFreeBytes)}</dd>
          </div>
        </dl>
        <DownloadLog task={task} />
      </div>
    </article>
  )
}
