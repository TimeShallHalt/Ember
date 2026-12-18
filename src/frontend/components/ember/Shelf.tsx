import {
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode
} from 'react'
import { ChevronLeft, ChevronRight } from 'lucide-react'
import cn from 'classnames'
import { Button } from './Controls'

export interface ShelfProps {
  title: string
  children: ReactNode
  action?: ReactNode
  className?: string
}

function focusItem(target: Element | undefined) {
  if (!(target instanceof HTMLElement)) return false
  const selector = 'a[href], button:enabled, [tabindex="0"]'
  const el = target.matches(selector)
    ? target
    : target.querySelector<HTMLElement>(selector)
  if (!el) return false
  el.focus({ preventScroll: true })
  target.scrollIntoView({ inline: 'nearest', block: 'nearest' })
  return true
}

function moveFocus(event: KeyboardEvent<HTMLDivElement>) {
  if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey)
    return
  const track = event.currentTarget
  const items = Array.from(track.children)
  const index = items.findIndex((item) => item.contains(event.target as Node))
  if (index < 0) return
  let dest: Element | undefined
  switch (event.key) {
    case 'ArrowLeft':
      dest = items[index - 1]
      break
    case 'ArrowRight':
      dest = items[index + 1]
      break
    case 'Home':
      dest = items[0]
      break
    case 'End':
      dest = items[items.length - 1]
      break
    case 'ArrowUp':
    case 'ArrowDown': {
      const tracks = Array.from(document.querySelectorAll('.e-shelf__track'))
      const next =
        tracks[tracks.indexOf(track) + (event.key === 'ArrowUp' ? -1 : 1)]
      if (!next) return
      // Preserve the horizontal position between shelves of different widths.
      const current = items[index].getBoundingClientRect()
      const x = current.left + current.width / 2
      let distance = Infinity
      for (const item of next.children) {
        const rect = item.getBoundingClientRect()
        const gap = Math.abs(rect.left + rect.width / 2 - x)
        if (gap < distance) {
          distance = gap
          dest = item
        }
      }
      break
    }
  }
  if (focusItem(dest)) event.preventDefault()
}

export function Shelf({ title, action, children, className }: ShelfProps) {
  const ref = useRef<HTMLDivElement>(null)
  const [previous, setPrevious] = useState(false)
  const [next, setNext] = useState(false)
  useLayoutEffect(() => {
    const track = ref.current
    if (!track) return
    const measure = () => {
      setPrevious(track.scrollLeft > 1)
      setNext(track.scrollLeft + track.clientWidth < track.scrollWidth - 1)
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(track)
    if (track.firstElementChild) observer.observe(track.firstElementChild)
    track.addEventListener('scroll', measure, { passive: true })
    return () => {
      observer.disconnect()
      track.removeEventListener('scroll', measure)
    }
  }, [children])

  function scroll(direction: number) {
    const track = ref.current
    if (track) track.scrollBy({ left: direction * track.clientWidth * 0.85 })
  }

  return (
    <section aria-label={title} className={cn('e-shelf', className)}>
      <header className="e-shelf__head">
        <h2>{title}</h2>
        {action}
      </header>
      <div className="e-shelf__body">
        <div ref={ref} className="e-shelf__track" onKeyDown={moveFocus}>
          {children}
        </div>
        {previous && (
          <Button
            className="e-shelf__back"
            variant="secondary"
            aria-label={`Previous in ${title}`}
            onClick={() => scroll(-1)}
          >
            <ChevronLeft />
          </Button>
        )}
        {next && (
          <Button
            className="e-shelf__next"
            variant="secondary"
            aria-label={`Next in ${title}`}
            onClick={() => scroll(1)}
          >
            <ChevronRight />
          </Button>
        )}
      </div>
    </section>
  )
}
