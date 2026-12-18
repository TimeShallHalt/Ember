import type { HTMLAttributes, ReactNode } from 'react'
import { CircleAlert, Gamepad2, RotateCw } from 'lucide-react'
import cn from 'classnames'
import { Button } from './Controls'

export interface ProgressBarProps {
  value?: number
  label?: string
  className?: string
}

export interface ProgressRingProps extends ProgressBarProps {
  value: number
  size?: number
  hideLabel?: boolean
  children?: ReactNode
}

function percent(value: number) {
  return Number.isFinite(value) ? Math.max(0, Math.min(value, 100)) : 0
}

/** Both progress indicators take percentages. Omit the bar's value for an unknown total. */
export function ProgressBar({
  value,
  label = 'Progress',
  className
}: ProgressBarProps) {
  const progress = value === undefined ? undefined : percent(value)
  return (
    <span
      role="progressbar"
      className={cn('e-bar', className)}
      aria-label={label}
      aria-valuenow={progress}
    >
      <span
        style={progress === undefined ? undefined : { width: `${progress}%` }}
      />
    </span>
  )
}

export function ProgressRing({
  value,
  label = 'Progress',
  size = 120,
  hideLabel = size < 60,
  children,
  className
}: ProgressRingProps) {
  const progress = percent(value)
  return (
    <span
      role="progressbar"
      className={cn('e-ring', className)}
      aria-valuenow={progress}
      aria-label={label}
      style={{ width: size, height: size, fontSize: size / 4 }}
    >
      <svg
        aria-hidden="true"
        width={size}
        height={size}
        viewBox="0 0 120 120"
        fill="none"
        strokeWidth={size < 60 ? 11 : 8}
      >
        <circle cx="60" cy="60" r="53" stroke="var(--border-subtle)" />
        <circle
          cx="60"
          cy="60"
          r="53"
          pathLength="100"
          stroke="currentColor"
          strokeLinecap="round"
          transform="rotate(-90 60 60)"
          strokeDasharray="100"
          strokeDashoffset={100 - progress}
          opacity={progress > 0 ? 1 : 0}
        />
      </svg>
      <span>{children ?? (!hideLabel && `${Math.floor(progress)}%`)}</span>
    </span>
  )
}

export interface SkeletonProps extends HTMLAttributes<HTMLSpanElement> {
  variant?: 'card' | 'row' | 'hero' | 'text'
}

export function Skeleton({
  variant = 'text',
  className,
  ...props
}: SkeletonProps) {
  return (
    <span
      aria-hidden="true"
      {...props}
      className={cn('e-skeleton', `e-skeleton--${variant}`, className)}
    />
  )
}

export interface EmptyStateProps {
  title: ReactNode
  body?: ReactNode
  icon?: ReactNode
  action?: ReactNode
  className?: string
}

export function EmptyState({
  title,
  body,
  icon = <Gamepad2 size={36} />,
  action,
  className
}: EmptyStateProps) {
  return (
    <section className={cn('e-empty', className)}>
      {icon && (
        <div aria-hidden="true" className="e-empty__icon">
          {icon}
        </div>
      )}
      <h2>{title}</h2>
      {body && <div className="e-empty__body">{body}</div>}
      {action && <div className="e-empty__action">{action}</div>}
    </section>
  )
}

export interface ErrorStateProps extends Partial<EmptyStateProps> {
  onRetry?: () => void
}

export function ErrorState({
  onRetry,
  title = 'This store is unreachable right now.',
  icon = <CircleAlert size={36} />,
  action = onRetry && (
    <Button variant="secondary" onClick={onRetry}>
      <RotateCw size={16} /> Retry
    </Button>
  ),
  className,
  ...props
}: ErrorStateProps) {
  return (
    <EmptyState
      {...props}
      className={cn('e-empty--error', className)}
      icon={icon}
      title={<span role="alert">{title}</span>}
      action={action}
    />
  )
}
