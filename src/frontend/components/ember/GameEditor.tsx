import { useState } from 'react'
import type { GameSummary } from 'common/types/ember'
import type { GameEdits } from 'frontend/shell/engine'
import { useEmber } from 'frontend/shell/useEmber'
import { Button } from './Controls'
import { Modal } from './Overlays'

const images = [
  ['coverUrl', 'Cover (3:4)'],
  ['capsuleUrl', 'Wide cover (16:9)'],
  ['heroUrl', 'Banner'],
  ['logoUrl', 'Logo']
] as const

export function GameEditor({
  game,
  close
}: {
  game: GameSummary
  close: () => void
}) {
  const { edits, editGame } = useEmber()
  const current = edits(game)
  const [error, setError] = useState('')
  return (
    <Modal open onClose={close} title="Edit game info">
      <form
        className="e-collection"
        onSubmit={(event) => {
          event.preventDefault()
          const data = new FormData(event.currentTarget)
          const read = (field: string) => {
            const value = data.get(field)
            return typeof value === 'string' ? value.trim() : ''
          }
          const patch: GameEdits = {}
          if (read('title')) patch.title = read('title')
          if (read('tags'))
            patch.tags = [
              ...new Set(
                read('tags')
                  .split(',')
                  .map((tag) => tag.trim())
                  .filter(Boolean)
              )
            ]
          for (const [key, label] of images) {
            const value = read(key)
            if (!value) continue
            if (!URL.canParse(value) || new URL(value).protocol !== 'https:') {
              setError(label + ' needs an HTTPS image URL.')
              return
            }
            patch[key] = value
          }
          editGame(game, patch)
          close()
        }}
      >
        <p>
          Changes stay on this device. Leave fields blank to use defaults. A
          custom title replaces the original logo.
        </p>
        <label>
          Title
          <input
            name="title"
            data-autofocus
            maxLength={200}
            defaultValue={current?.title}
            placeholder={game.title}
          />
        </label>
        <label>
          Tags (comma-separated)
          <input
            name="tags"
            maxLength={500}
            defaultValue={current?.tags?.join(', ')}
            placeholder={game.tags.join(', ')}
          />
        </label>
        {images.map(([key, label]) => (
          <label key={key}>
            {label}
            <input
              name={key}
              type="url"
              maxLength={4096}
              placeholder="https://…"
              defaultValue={current?.[key]}
            />
          </label>
        ))}
        {error && <span role="alert">{error}</span>}
        <div className="e-modal__actions">
          <Button
            variant="secondary"
            disabled={!current}
            onClick={() => {
              editGame(game, {})
              close()
            }}
          >
            Restore defaults
          </Button>
          <Button variant="secondary" onClick={close}>
            Cancel
          </Button>
          <Button type="submit">Save</Button>
        </div>
      </form>
    </Modal>
  )
}
