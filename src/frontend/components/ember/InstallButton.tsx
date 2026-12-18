import { useRef, useState, type ReactNode } from 'react'
import {
  Bookmark,
  Check,
  Download,
  LoaderCircle,
  Pause,
  Play,
  RefreshCw,
  RotateCw,
  ShoppingBag,
  X
} from 'lucide-react'
import cn from 'classnames'
import type { DownloadTask, GameSummary } from 'common/types/ember'
import { useEmber, type InstallState } from 'frontend/shell/useEmber'
import { Button, type ButtonProps, type ButtonSize } from './Controls'
import { GameMenu } from './GameMenu'
import { formatPrice } from './Metadata'

export interface InstallButtonProps {
  game: GameSummary
  size?: ButtonSize
  className?: string
}

interface ActionView {
  label: string
  icon?: ReactNode
  variant?: ButtonProps['variant']
  disabled?: boolean
  busy?: boolean
  progress?: number
  verb?: string
}

/** Status and permitted transitions come from the app. Views never start a
 * second download or timer to drive the progress of a particular button. */
function present(
  state: InstallState,
  game: GameSummary,
  task?: DownloadTask
): ActionView {
  switch (state) {
    case 'unavailable':
      return { label: 'Unavailable', variant: 'secondary', disabled: true }
    case 'not-owned':
      return {
        icon: <ShoppingBag />,
        label: !game.price?.available
          ? 'View in store'
          : game.price.finalCents === 0
            ? 'Get for free'
            : 'Buy ' + formatPrice(game.price)
      }
    case 'owned':
      return { label: 'Install', icon: <Download /> }
    case 'installed':
      return { label: 'Play', icon: <Play fill="currentColor" /> }
    case 'update-available':
      return { label: 'Update', icon: <RefreshCw /> }
    case 'queued':
      return {
        label: task?.queuePosition
          ? `Queued · #${task.queuePosition}`
          : 'Queued',
        variant: 'secondary',
        disabled: true
      }
    case 'preparing':
    case 'verifying':
    case 'installing':
      return {
        label: {
          preparing: 'Preparing',
          verifying: 'Verifying',
          installing: 'Installing'
        }[state],
        variant: 'secondary',
        icon: <LoaderCircle className="e-install__spinner" />,
        disabled: true,
        busy: true
      }
    case 'downloading':
    case 'updating': {
      const progress =
        task && task.bytesTotal > 0
          ? Math.max(0, Math.min(100, (task.bytesDone / task.bytesTotal) * 100))
          : 0
      const speed = ((task?.speedBps ?? 0) / 1e6).toFixed(1)
      return {
        label: `${Math.round(progress)}% · ${speed} MB/s`,
        icon: <Pause fill="currentColor" />,
        variant: 'secondary',
        progress,
        verb: 'Pause'
      }
    }
    case 'running':
      return {
        label: 'Playing',
        icon: <span className="e-install__running" />,
        variant: 'secondary',
        verb: 'Show game'
      }
    case 'paused':
      return { label: 'Resume', icon: <Play fill="currentColor" /> }
    case 'error':
      return { label: 'Retry', icon: <RotateCw />, variant: 'danger' }
  }
}

function InstallError({ message }: { message: string }) {
  const [expanded, setExpanded] = useState(false)
  return (
    <button
      type="button"
      className="e-install__error"
      aria-expanded={expanded}
      onClick={() => setExpanded((value) => !value)}
    >
      <span role="alert">{message}</span>
    </button>
  )
}

export function InstallButton({
  game,
  size = 'md',
  className
}: InstallButtonProps) {
  const app = useEmber()
  const primary = useRef<HTMLButtonElement>(null)
  const state = app.installState(game)
  const task = app.task(game)
  const view = present(state, game, task)
  const large = size === 'lg'
  const saved = state === 'not-owned' && app.wishlisted(game)
  const canCancel =
    task &&
    [
      'queued',
      'preparing',
      'downloading',
      'updating',
      'paused',
      'verifying',
      'installing'
    ].includes(state)
  const error =
    state === 'error'
      ? task?.error || 'Install failed. Check your connection and try again.'
      : undefined
  return (
    <span
      className={cn('e-install', `e-install--${size}`, className)}
      data-state={state}
    >
      <Button
        ref={primary}
        className="e-install__primary"
        size={size}
        variant={view.variant}
        disabled={state === 'unavailable'}
        aria-disabled={view.disabled}
        aria-busy={view.busy}
        aria-label={view.verb ? `${view.verb} · ${view.label}` : undefined}
        title={error ?? view.verb}
        onClick={() => {
          // Native disabled would drop focus during the queued and busy phases.
          if (!view.disabled) void app.primary(game)
        }}
      >
        {view.progress !== undefined && (
          <span
            className="e-install__fill"
            style={{ width: `${view.progress}%` }}
          />
        )}
        {view.icon}
        <span
          className="e-install__text"
          aria-live={large ? 'polite' : undefined}
        >
          {view.label}
        </span>
      </Button>
      {large &&
        (state === 'not-owned' ? (
          <Button
            variant="ghost"
            size={size}
            aria-pressed={saved}
            onClick={() => app.toggleWishlist(game)}
          >
            {saved ? <Check /> : <Bookmark />}
            {saved ? 'On wishlist' : 'Add to wishlist'}
          </Button>
        ) : canCancel ? (
          <Button
            variant="secondary"
            size="md"
            aria-label="Cancel download"
            onClick={() => {
              primary.current?.focus({ preventScroll: true })
              void app.download(task.id, 'cancel')
            }}
          >
            <X />
          </Button>
        ) : (
          (game.owned || game.installed) && (
            <>
              {state === 'update-available' &&
                app.can(game.provider, 'launch') && (
                  <Button
                    size={size}
                    variant="secondary"
                    onClick={() => app.action(game, 'play')}
                  >
                    <Play fill="currentColor" />
                    Play
                  </Button>
                )}
              <GameMenu game={game} size={size} />
            </>
          )
        ))}
      {large && error && <InstallError message={error} />}
    </span>
  )
}
