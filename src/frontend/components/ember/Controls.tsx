import {
  forwardRef,
  isValidElement,
  type ButtonHTMLAttributes,
  type KeyboardEvent,
  type ReactNode
} from 'react'
import cn from 'classnames'

export type ButtonSize = 'sm' | 'md' | 'lg'

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: 'primary' | 'secondary' | 'ghost' | 'danger'
  size?: ButtonSize
}

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(
  function Button(
    { variant = 'primary', size = 'md', type = 'button', className, ...props },
    ref
  ) {
    return (
      <button
        {...props}
        ref={ref}
        type={type}
        className={cn(
          'e-button',
          `e-button--${variant}`,
          `e-button--${size}`,
          {
            'e-button--icon':
              props['aria-label'] && isValidElement(props.children)
          },
          className
        )}
      />
    )
  }
)

export interface FilterChipProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  active: boolean
  count?: number
}

export function FilterChip({
  active,
  count,
  children,
  className,
  ...props
}: FilterChipProps) {
  return (
    <button
      type="button"
      {...props}
      className={cn('e-chip', className)}
      aria-pressed={active}
    >
      {children}
      {count !== undefined && (
        <span className="e-chip__count">{count.toLocaleString()}</span>
      )}
    </button>
  )
}

export interface Choice<T extends string> {
  value: T
  label: ReactNode
  icon?: ReactNode
  disabled?: boolean
  controls?: string
}

interface ChoiceGroup<T extends string> {
  value: T
  label: string
  onChange: (value: T) => void
  className?: string
}

export interface TabsProps<T extends string> extends ChoiceGroup<T> {
  items: readonly Choice<T>[]
}

export interface SegmentedControlProps<
  T extends string
> extends ChoiceGroup<T> {
  options: readonly Choice<T>[]
}

function Choices<T extends string>({
  items,
  value,
  label,
  onChange,
  className,
  tabs
}: TabsProps<T> & { tabs: boolean }) {
  const current =
    items.find((item) => item.value === value && !item.disabled) ??
    items.find((item) => !item.disabled)

  function move(event: KeyboardEvent<HTMLDivElement>) {
    if (
      event.defaultPrevented ||
      event.altKey ||
      event.ctrlKey ||
      event.metaKey
    )
      return
    const controls = Array.from(
      event.currentTarget.querySelectorAll<HTMLButtonElement>('button:enabled')
    )
    const index = controls.findIndex((item) => item === document.activeElement)
    if (index < 0) return
    const n = controls.length
    const keys: Record<string, number> = {
      ArrowLeft: (index + n - 1) % n,
      ArrowRight: (index + 1) % n,
      Home: 0,
      End: n - 1
    }
    const next = controls[keys[event.key]]
    if (!next) return
    event.preventDefault()
    next.focus()
    next.click()
  }

  return (
    <div
      role={tabs ? 'tablist' : 'radiogroup'}
      aria-orientation="horizontal"
      className={cn(tabs ? 'e-tabs' : 'e-segments', className)}
      aria-label={label}
      onKeyDown={move}
    >
      {items.map((item) => (
        <button
          key={item.value}
          type="button"
          role={tabs ? 'tab' : 'radio'}
          aria-selected={tabs ? item === current : undefined}
          aria-checked={!tabs ? item === current : undefined}
          aria-controls={item.controls}
          disabled={item.disabled}
          tabIndex={item === current ? 0 : -1}
          onClick={() => onChange(item.value)}
        >
          {item.icon}
          <span>{item.label}</span>
        </button>
      ))}
    </div>
  )
}

export function Tabs<T extends string>(props: TabsProps<T>) {
  return <Choices {...props} tabs />
}

export function SegmentedControl<T extends string>({
  options,
  ...props
}: SegmentedControlProps<T>) {
  return <Choices {...props} items={options} tabs={false} />
}
