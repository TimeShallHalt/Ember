import { useEffect, useRef, useState } from 'react'
import { ChevronLeft, ChevronRight, ImageOff, Play, X } from 'lucide-react'
import type { GameDetail } from 'common/types/ember'
import { Modal } from 'frontend/components/ember'
import './MediaGallery.css'

type Media = GameDetail['gallery'][number]
interface GalleryProps {
  title: string
  items: Media[]
}

function Still({
  item,
  alt,
  thumbnail
}: {
  item: Media
  alt: string
  thumbnail?: boolean
}) {
  const [failed, setFailed] = useState(false)
  if (failed) {
    return (
      <span
        className="emb-gallery__missing"
        role="img"
        aria-label="Media unavailable"
      >
        <ImageOff aria-hidden />
      </span>
    )
  }
  if (item.kind === 'video') {
    return (
      <video
        src={item.url}
        aria-label={alt || undefined}
        aria-hidden={thumbnail}
        muted={thumbnail}
        controls={!thumbnail}
        preload="metadata"
        width={1280}
        height={720}
        tabIndex={thumbnail ? -1 : 0}
        onError={() => setFailed(true)}
      />
    )
  }
  return (
    <img
      loading="lazy"
      src={item.url}
      width={1280}
      height={720}
      alt={alt}
      onError={() => setFailed(true)}
    />
  )
}

function Thumb({
  item,
  index,
  current,
  onSelect
}: {
  item: Media
  index: number
  current?: boolean
  onSelect: () => void
}) {
  const ref = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    if (current)
      ref.current?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  }, [current])
  return (
    <button
      className="emb-gallery__thumb"
      type="button"
      ref={ref}
      aria-label={`Open ${item.kind === 'video' ? 'video' : 'screenshot'} ${index + 1}`}
      aria-current={current}
      onClick={onSelect}
    >
      <Still item={item} alt="" thumbnail />
      {item.kind === 'video' && (
        <span className="emb-gallery__play">
          <Play size={18} fill="currentColor" aria-hidden />
        </span>
      )}
    </button>
  )
}

export function MediaGallery({ title, items }: GalleryProps) {
  const strip = useRef<HTMLDivElement>(null)
  const [selected, setSelected] = useState<number | null>(null)
  const [edges, setEdges] = useState({ first: true, last: true })
  const item = selected === null ? undefined : items[selected]

  useEffect(() => {
    const row = strip.current
    if (!row) return
    const update = () =>
      setEdges({
        first: row.scrollLeft <= 1,
        last: row.scrollLeft + row.clientWidth >= row.scrollWidth - 1
      })
    const observer = new ResizeObserver(update)
    observer.observe(row)
    row.addEventListener('scroll', update)
    return () => {
      observer.disconnect()
      row.removeEventListener('scroll', update)
    }
  }, [items.length])

  useEffect(() => {
    if (selected === null || !items.length) return
    const positions = new Set(
      [-2, -1, 1, 2].map(
        (offset) => (selected + offset + items.length) % items.length
      )
    )
    positions.delete(selected)
    for (const position of positions) {
      const next = items[position]
      if (next.kind === 'image') new Image().src = next.url
    }
  }, [items, selected])

  if (!items.length) return null

  const advance = (offset: number) =>
    setSelected(
      (current) => ((current ?? 0) + offset + items.length) % items.length
    )
  const page = (offset: number) => {
    const row = strip.current
    if (row) row.scrollBy({ left: offset * row.clientWidth * 0.85 })
  }

  return (
    <section className="emb-gallery" aria-label={`${title} media`}>
      <div
        className="emb-gallery__strip"
        ref={strip}
        onKeyDown={(event) => {
          if (event.altKey || event.metaKey || event.ctrlKey) return
          if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return
          const target = event.target
          if (!(target instanceof HTMLButtonElement)) return
          event.preventDefault()
          const next =
            event.key === 'ArrowLeft'
              ? target.previousElementSibling
              : target.nextElementSibling
          if (next instanceof HTMLButtonElement) next.focus()
        }}
      >
        {items.map((media, index) => (
          <Thumb
            item={media}
            index={index}
            key={media.url + index}
            onSelect={() => setSelected(index)}
          />
        ))}
      </div>
      {!edges.first && (
        <button
          type="button"
          className="emb-gallery__arrow is-prev"
          aria-label="Previous thumbnails"
          onClick={() => page(-1)}
        >
          <ChevronLeft aria-hidden />
        </button>
      )}
      {!edges.last && (
        <button
          type="button"
          className="emb-gallery__arrow is-next"
          aria-label="Next thumbnails"
          onClick={() => page(1)}
        >
          <ChevronRight aria-hidden />
        </button>
      )}
      <Modal
        className="emb-lightbox"
        open={!!item}
        label={`${title} media viewer`}
        onClose={() => setSelected(null)}
      >
        <div
          className="emb-lightbox__body"
          onKeyDown={(event) => {
            if (event.target instanceof HTMLVideoElement) return
            if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
              event.preventDefault()
              event.stopPropagation()
              advance(event.key === 'ArrowLeft' ? -1 : 1)
            }
          }}
        >
          <header>
            <span aria-live="polite" aria-atomic="true">
              {(selected ?? 0) + 1} / {items.length}
            </span>
            <button
              type="button"
              aria-label="Close media viewer"
              onClick={() => setSelected(null)}
            >
              <X aria-hidden />
            </button>
          </header>
          {item && (
            <>
              <div className="emb-lightbox__stage">
                <button
                  type="button"
                  aria-label="Previous media"
                  disabled={items.length < 2}
                  onClick={() => advance(-1)}
                >
                  <ChevronLeft aria-hidden />
                </button>
                <Still
                  item={item}
                  key={item.url}
                  alt={`${title} · ${item.kind} ${(selected ?? 0) + 1}`}
                />
                <button
                  type="button"
                  aria-label="Next media"
                  disabled={items.length < 2}
                  onClick={() => advance(1)}
                >
                  <ChevronRight aria-hidden />
                </button>
              </div>
              <div className="emb-gallery__strip">
                {items.map((media, index) => (
                  <Thumb
                    item={media}
                    index={index}
                    key={media.url + index}
                    current={index === selected}
                    onSelect={() => setSelected(index)}
                  />
                ))}
              </div>
            </>
          )}
        </div>
      </Modal>
    </section>
  )
}
