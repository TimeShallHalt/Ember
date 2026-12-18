import {
  ArrowUpToLine,
  FolderOpen,
  Pause,
  Play,
  RotateCw,
  X
} from 'lucide-react'
import type {
  DownloadAction,
  DownloadTask,
  GameSummary
} from 'common/types/ember'
import { Button, ProgressBar } from 'frontend/components/ember'
import { bytes, downloadLabels, duration, progress } from './model'
import { Thumbnail } from './Shared'
import './downloads.css'

interface ActionsProps {
  task: DownloadTask
  onAction: (action: DownloadAction) => void
  compact?: boolean
}

const actions = {
  pause: { label: 'Pause', icon: Pause },
  resume: { label: 'Resume', icon: Play },
  cancel: { label: 'Cancel', icon: X },
  top: { label: 'Move to top', icon: ArrowUpToLine },
  retry: { label: 'Retry', icon: RotateCw },
  open: { label: 'Open folder', icon: FolderOpen }
}

function availableActions(task: DownloadTask): DownloadAction[] {
  switch (task.state) {
    case 'downloading':
      return ['pause', 'cancel']
    case 'paused':
      return ['resume', 'cancel']
    case 'queued':
      return task.queuePosition > 1
        ? ['pause', 'top', 'cancel']
        : ['pause', 'cancel']
    case 'error':
      return ['retry']
    case 'complete':
      return ['open']
    case 'cancelled':
      return []
    default:
      return ['cancel']
  }
}

export function DownloadActions({ task, onAction, compact }: ActionsProps) {
  const choices = availableActions(task)
  if (!choices.length) return null
  return (
    <div className={compact ? 'queue-quick-actions' : 'download-actions'}>
      {choices.map((action) => {
        const { label, icon: Icon } = actions[action]
        return (
          <Button
            key={action === 'resume' ? 'pause' : action}
            variant={
              compact || action === 'cancel'
                ? 'ghost'
                : action === 'resume'
                  ? 'primary'
                  : 'secondary'
            }
            size={compact ? 'sm' : 'md'}
            onClick={() => onAction(action)}
            aria-label={compact ? label : undefined}
            title={label}
          >
            <Icon size={16} aria-hidden="true" />
            {!compact && label}
          </Button>
        )
      })}
    </div>
  )
}

export interface DownloadRowProps extends ActionsProps {
  selected?: boolean
  game?: GameSummary
  onSelect: () => void
}

export function DownloadRow({
  task,
  game,
  selected,
  onSelect,
  onAction
}: DownloadRowProps) {
  const percent = progress(task)
  const title = game?.title || task.gameId
  const active = task.state === 'downloading'
  const known = task.bytesTotal > 0 || task.state === 'complete'
  const pending = [
    'preparing',
    'verifying',
    'extracting',
    'installing',
    'downloading'
  ].includes(task.state)
  const label = downloadLabels[task.state]
  return (
    <div
      className="queue-entry"
      data-state={task.state}
      data-selected={!!selected}
      role="group"
      aria-label={title}
    >
      <button
        type="button"
        className="queue-open"
        onClick={onSelect}
        aria-current={selected || undefined}
        aria-label={[title, label, known ? percent + '%' : '']
          .filter(Boolean)
          .join(', ')}
      >
        <Thumbnail src={game?.coverUrl} />
        <span className="queue-copy">
          <strong title={title}>{title}</strong>
          <span className="queue-meta">
            <span className="download-state">{label}</span>
            <span className="queue-stats">
              {active && task.speedBps > 0 && bytes(task.speedBps) + '/s'}
              {active && task.etaSeconds !== undefined && (
                <span>{duration(task.etaSeconds)} left</span>
              )}
              {!active &&
                task.state === 'queued' &&
                task.queuePosition > 0 &&
                '#' + task.queuePosition}
              {!active && task.state !== 'queued' && known && percent + '%'}
            </span>
          </span>
          <ProgressBar
            value={!known && pending ? undefined : percent}
            label={title + ' progress'}
          />
        </span>
      </button>
      <DownloadActions task={task} onAction={onAction} compact />
    </div>
  )
}
