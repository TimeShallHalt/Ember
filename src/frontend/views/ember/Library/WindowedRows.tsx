import {
  type KeyboardEvent,
  type ReactNode,
  useLayoutEffect,
  useRef,
  useState
} from 'react'
import { rowWindow } from './window'

interface RowsProps<T> {
  items: readonly T[]
  label: string
  className: string
  itemKey: (item: T) => string
  render: (item: T) => ReactNode
  columns?: number
  gap?: number
  rowHeight?: number
  tableRows?: boolean
}

export function WindowedRows<T>({
  items,
  label,
  className,
  itemKey,
  render,
  columns = 1,
  gap = 0,
  tableRows = false,
  rowHeight
}: RowsProps<T>) {
  const ref = useRef<HTMLDivElement>(null)
  const pending = useRef<number>()
  const count = items.length
  const virtual = count > 100
  // Reserve enough initial space to restore a deep history scroll before the first measurement.
  const estimate = rowHeight ?? 500
  const [range, setRange] = useState(() =>
    rowWindow(count, columns, estimate, 0, 4 * estimate)
  )
  const visible =
    range.start >= count || range.end <= range.start
      ? rowWindow(count, columns, 1, 0, 4)
      : range
  const { start, end, before, after } = virtual
    ? visible
    : {
        start: 0,
        end: count,
        before: 0,
        after: 0
      }
  const jump = useRef<(index: number) => void>()

  useLayoutEffect(() => {
    const list = ref.current
    if (!list || !virtual) return
    const viewport =
      list.closest<HTMLElement>('[data-queue-scroll], .ember-main') ??
      document.documentElement
    const target = viewport === document.documentElement ? window : viewport
    let first = -1
    let last = -1
    let offset = 0
    let step = 0
    const update = () => {
      const next = rowWindow(
        count,
        columns,
        step,
        viewport.scrollTop - offset,
        viewport.clientHeight
      )
      if (next.start === first && next.end === last) return
      first = next.start
      last = next.end
      setRange(next)
    }
    // Measure one representative row on resize. Scrolling only reads the scroll position.
    const measure = () => {
      // Browser rectangles include the user-selected CSS zoom. Padding and scrollTop do not.
      const zoom =
        Number.parseFloat(getComputedStyle(document.documentElement).zoom) || 1
      const height =
        rowHeight ??
        (list.firstElementChild?.getBoundingClientRect().height ?? 0) / zoom
      if (!height) return
      const top =
        viewport === document.documentElement
          ? 0
          : viewport.getBoundingClientRect().top
      offset =
        (list.getBoundingClientRect().top - top) / zoom + viewport.scrollTop
      step = height + gap
      first = -1
      update()
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(list)
    observer.observe(viewport)
    target.addEventListener('scroll', update, { passive: true })
    jump.current = (index) => {
      pending.current = index
      viewport.scrollTop = offset + Math.floor(index / columns) * step
      update()
    }
    return () => {
      jump.current = undefined
      observer.disconnect()
      target.removeEventListener('scroll', update)
    }
  }, [count, columns, gap, rowHeight, virtual])

  function focusCell(index: number) {
    const cell = ref.current?.querySelector<HTMLElement>(
      '[data-cell="' + index + '"]'
    )
    const control = cell?.querySelector<HTMLElement>(
      'a[href], button:not(:disabled), [tabindex="0"]'
    )
    if (!cell || !control) return false
    control.focus({ preventScroll: true })
    cell.scrollIntoView({ block: 'nearest', inline: 'nearest' })
    return true
  }

  useLayoutEffect(() => {
    const index = pending.current
    if (index !== undefined && focusCell(index)) pending.current = undefined
  }, [start, end])

  function onKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (
      event.defaultPrevented ||
      event.altKey ||
      event.ctrlKey ||
      event.metaKey
    )
      return
    if (!(event.target instanceof HTMLElement)) return
    const cell = event.target.closest<HTMLElement>('[data-cell]')
    if (
      !cell ||
      event.target.closest('[role="menu"], [role="dialog"], input, select')
    )
      return
    const index = Number(cell.dataset.cell)
    const destination: Record<string, number> = {
      ArrowUp: index - columns,
      ArrowDown: index + columns,
      ...(columns > 1 && { ArrowLeft: index - 1, ArrowRight: index + 1 }),
      Home: 0,
      End: count - 1
    }
    const next = destination[event.key]
    if (next === undefined || next < 0 || next >= count) return
    event.preventDefault()
    if (!focusCell(next)) jump.current?.(next)
  }

  return (
    <div
      ref={ref}
      className={className}
      role={tableRows ? 'rowgroup' : 'list'}
      aria-label={label}
      onKeyDown={onKeyDown}
      style={{
        display: 'grid',
        gridTemplateColumns: 'repeat(' + columns + ', minmax(0, 1fr))',
        gap,
        paddingBlockStart: before,
        paddingBlockEnd: after,
        overflowAnchor: 'none'
      }}
    >
      {items.slice(start, end).map((item, index) => (
        <div
          role={tableRows ? 'presentation' : 'listitem'}
          data-cell={start + index}
          aria-posinset={tableRows ? undefined : start + index + 1}
          aria-setsize={tableRows ? undefined : count}
          key={itemKey(item)}
        >
          {render(item)}
        </div>
      ))}
    </div>
  )
}
