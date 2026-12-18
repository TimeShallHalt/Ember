import {
  Children,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode
} from 'react'
import { createPortal } from 'react-dom'
import { CircleAlert, X } from 'lucide-react'
import cn from 'classnames'
import { Button } from './Controls'

export interface ModalProps {
  open: boolean
  onClose: () => void
  children: ReactNode
  title?: ReactNode
  label?: string
  className?: string
}

const tabbable =
  'a[href], button, input, select, textarea, [tabindex], [contenteditable="true"]'

// The native modal makes the background inert. Loop at the dialog edges as
// well, so focus cannot escape to the browser chrome in web previews.
function containFocus(event: KeyboardEvent<HTMLDialogElement>) {
  if (event.defaultPrevented || event.key !== 'Tab') return
  const items = Array.from(
    event.currentTarget.querySelectorAll<HTMLElement>(tabbable)
  ).filter(
    (element) =>
      element.tabIndex >= 0 &&
      !element.matches(':disabled') &&
      element.checkVisibility({ checkVisibilityCSS: true })
  )
  const first = items[0]
  const last = items[items.length - 1]
  if (
    !first ||
    (!event.shiftKey && event.target === last) ||
    (event.shiftKey && event.target === first)
  ) {
    event.preventDefault()
    if (first) (event.shiftKey ? last : first).focus()
  }
}

export function Modal({
  open,
  onClose,
  title,
  label,
  className,
  children
}: ModalProps) {
  const ref = useRef<HTMLDialogElement>(null)
  const heading = useId()
  useLayoutEffect(() => {
    const dialog = ref.current
    if (!open || !dialog) return
    const previous = document.activeElement
    dialog.showModal()
    dialog.querySelector<HTMLElement>('[data-autofocus]')?.focus()
    return () => {
      dialog.close()
      if (previous instanceof HTMLElement && previous.isConnected)
        previous.focus({ preventScroll: true })
    }
  }, [open])

  if (!open) return null
  return createPortal(
    <dialog
      className={cn('e-modal', className)}
      ref={ref}
      aria-modal="true"
      aria-labelledby={title ? heading : undefined}
      aria-label={label}
      onCancel={(event) => {
        event.preventDefault()
        onClose()
      }}
      onKeyDown={(event) => {
        // A portalled dialog still has the card or carousel as its React parent.
        event.stopPropagation()
        containFocus(event)
      }}
      onClick={(event) => {
        event.stopPropagation()
        if (event.target !== event.currentTarget) return
        const rect = event.currentTarget.getBoundingClientRect()
        if (
          event.clientX < rect.left ||
          event.clientY < rect.top ||
          event.clientX > rect.right ||
          event.clientY > rect.bottom
        )
          onClose()
      }}
    >
      {title && (
        <header className="e-modal__head">
          <h2 id={heading}>{title}</h2>
          <Button
            variant="ghost"
            size="sm"
            aria-label="Close"
            onClick={onClose}
          >
            <X size={20} />
          </Button>
        </header>
      )}
      {children}
    </dialog>,
    document.body
  )
}

export function Sheet({ className, ...props }: ModalProps) {
  return <Modal {...props} className={cn('e-sheet', className)} />
}

export interface MenuItem {
  label: string
  onClick: () => void
  icon?: ReactNode
  danger?: boolean
  disabled?: boolean
}

export interface ContextMenuProps {
  x: number
  y: number
  onClose: () => void
  items: MenuItem[]
  label?: string
}

export function ContextMenu({
  x,
  y,
  items,
  label = 'Actions',
  onClose
}: ContextMenuProps) {
  const ref = useRef<HTMLDivElement>(null)
  const previous = useRef<Element | null>(null)
  useLayoutEffect(() => {
    const menu = ref.current
    if (!menu) return
    previous.current = document.activeElement
    const { width, height } = menu.getBoundingClientRect()
    const zoom = Number(getComputedStyle(document.documentElement).zoom) || 1
    menu.style.left =
      Math.max(8, Math.min(x, window.innerWidth - width - 8)) / zoom + 'px'
    menu.style.top =
      Math.max(8, Math.min(y, window.innerHeight - height - 8)) / zoom + 'px'
    const first = menu.querySelector<HTMLButtonElement>('button:enabled')
    ;(first ?? menu).focus({ preventScroll: true })
  }, [x, y])

  useEffect(() => {
    function onOutside(event: Event) {
      if (event.target instanceof Node && ref.current?.contains(event.target))
        return
      onClose()
    }
    document.addEventListener('pointerdown', onOutside, true)
    // A card can still be scrolling into view when its menu opens. Dismiss
    // on fresh user input rather than that pending scroll event.
    document.addEventListener('wheel', onOutside, {
      capture: true,
      passive: true
    })
    window.addEventListener('resize', onClose)
    return () => {
      document.removeEventListener('pointerdown', onOutside, true)
      document.removeEventListener('wheel', onOutside, true)
      window.removeEventListener('resize', onClose)
    }
  }, [onClose])

  function dismiss() {
    if (previous.current instanceof HTMLElement)
      previous.current.focus({ preventScroll: true })
    onClose()
  }

  function handleKey(event: KeyboardEvent<HTMLDivElement>) {
    event.stopPropagation()
    if (event.key === 'Escape' || event.key === 'Tab') {
      if (event.key === 'Escape') event.preventDefault()
      dismiss()
      return
    }
    const buttons = Array.from(
      event.currentTarget.querySelectorAll<HTMLButtonElement>('button:enabled')
    )
    const index = buttons.findIndex((item) => item === document.activeElement)
    const len = buttons.length
    const keys: Record<string, number> = {
      ArrowUp: (index + len - 1) % len,
      ArrowDown: (index + 1) % len,
      Home: 0,
      End: len - 1
    }
    const next = buttons[keys[event.key]]
    if (!next) return
    event.preventDefault()
    next.focus()
  }

  return createPortal(
    <div
      ref={ref}
      role="menu"
      className="e-menu"
      tabIndex={-1}
      aria-label={label}
      onKeyDown={handleKey}
      onContextMenu={(event) => {
        event.preventDefault()
        event.stopPropagation()
      }}
    >
      {items.slice(0, 8).map(({ label, onClick, icon, danger, disabled }) => (
        <button
          key={label}
          type="button"
          role="menuitem"
          tabIndex={-1}
          disabled={disabled}
          className={cn({ 'e-menu__danger': danger })}
          onClick={(event) => {
            event.stopPropagation()
            dismiss()
            onClick()
          }}
        >
          {icon}
          {label}
        </button>
      ))}
    </div>,
    document.body
  )
}

export interface ToastProps {
  message: string
  onClose: () => void
  error?: boolean
  action?: ReactNode
}

export function Toast({ message, onClose, error, action }: ToastProps) {
  const [hovered, setHovered] = useState(false)
  const [focused, setFocused] = useState(false)
  const closeRef = useRef(onClose)
  useEffect(() => {
    closeRef.current = onClose
  }, [onClose])
  useEffect(() => {
    if (hovered || focused) return
    const timer = window.setTimeout(() => closeRef.current(), 4000)
    return () => window.clearTimeout(timer)
  }, [hovered, focused, message])
  return (
    <div
      className={cn('e-toast', { 'e-toast--error': error })}
      role={error ? 'alert' : 'status'}
      aria-live={error ? 'assertive' : 'polite'}
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      onFocus={() => setFocused(true)}
      onBlur={() => setFocused(false)}
    >
      {error && <CircleAlert aria-hidden="true" size={18} />}
      <span>{message}</span>
      {action}
      <Button
        variant="ghost"
        size="sm"
        aria-label="Dismiss notification"
        onClick={onClose}
      >
        <X size={16} />
      </Button>
    </div>
  )
}

export function ToastStack({ children }: { children: ReactNode }) {
  return (
    <div className="e-toast-stack">{Children.toArray(children).slice(-3)}</div>
  )
}
