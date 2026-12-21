import { GameEditor } from './GameEditor'
import { useState, type MouseEvent } from 'react'
import { useNavigate } from 'react-router-dom'
import {
  Bookmark,
  Copy,
  Download,
  Ellipsis,
  FolderOpen,
  Heart,
  ListPlus,
  Pause,
  Pencil,
  Play,
  RefreshCw,
  RotateCw,
  Settings,
  ShoppingBag,
  Trash2
} from 'lucide-react'
import type { GameSummary } from 'common/types/ember'
import { isLibraryGame } from 'frontend/shell/engine'
import { gamePath, useEmber } from 'frontend/shell/useEmber'
import { Button, type ButtonSize } from './Controls'
import { ContextMenu, Modal, type MenuItem } from './Overlays'

type MenuState =
  | 'edit'
  | null
  | { x: number; y: number }
  | 'uninstall'
  | 'collections'

function CollectionDialog({
  game,
  close
}: {
  game: GameSummary
  close: () => void
}) {
  const app = useEmber()
  const [name, setName] = useState('')
  const [selection, setSelection] = useState(app.collections[0] ?? '')
  const existing = app.entry(game)?.collections ?? []
  const isMember = existing.includes(selection)
  const duplicate = [
    'installed',
    'favourites',
    '.',
    '..',
    ...app.collections
  ].some((item) => item.toLocaleLowerCase() === name.trim().toLocaleLowerCase())
  return (
    <Modal open onClose={close} title="Add to collection">
      <form
        className="e-collection"
        onSubmit={(event) => {
          event.preventDefault()
          const target = selection || name.trim()
          if (!target || (!selection && duplicate)) return
          if (!selection) app.createCollection(target)
          app.setCollection(game, target, !isMember)
          close()
        }}
      >
        <p>{game.title}</p>
        {app.collections.length > 0 && (
          <label>
            Collection
            <select
              value={selection}
              onChange={(event) => setSelection(event.target.value)}
            >
              {app.collections.map((item) => (
                <option value={item} key={item}>
                  {item}
                  {existing.includes(item) ? ' · Added' : ''}
                </option>
              ))}
              <option value="">New collection</option>
            </select>
          </label>
        )}
        {!selection && (
          <label>
            New collection name
            <input
              autoComplete="off"
              data-autofocus
              maxLength={80}
              required
              value={name}
              onChange={(event) => setName(event.target.value)}
            />
            {duplicate && (
              <span role="alert">
                Choose a different name for this collection.
              </span>
            )}
          </label>
        )}
        <div className="e-modal__actions">
          <Button variant="secondary" onClick={close}>
            Cancel
          </Button>
          <Button
            type="submit"
            disabled={!selection && (!name.trim() || duplicate)}
          >
            {isMember ? 'Remove' : selection ? 'Add' : 'Create and add'}
          </Button>
        </div>
      </form>
    </Modal>
  )
}

function GameActions({
  game,
  menu,
  setMenu
}: {
  game: GameSummary
  menu: Exclude<MenuState, null>
  setMenu: (menu: MenuState) => void
}) {
  const app = useEmber()
  const navigate = useNavigate()
  const close = () => setMenu(null)
  const local = game.provider === 'local'
  if (menu === 'edit') return <GameEditor game={game} close={close} />
  if (menu === 'collections')
    return <CollectionDialog game={game} close={close} />
  if (menu === 'uninstall')
    return (
      <Modal
        open
        onClose={close}
        title={
          local
            ? `Remove ${game.title} from your library?`
            : `Uninstall ${game.title}?`
        }
      >
        <p>
          {local
            ? 'Your game files will stay on this device.'
            : 'This will remove the installed game files from this device.'}
        </p>
        <div className="e-modal__actions">
          <Button variant="secondary" onClick={close}>
            Cancel
          </Button>
          <Button
            variant="danger"
            onClick={() => {
              close()
              void app.action(game, 'uninstall')
            }}
          >
            {local ? 'Remove' : 'Uninstall'}
          </Button>
        </div>
      </Modal>
    )

  const items: MenuItem[] = []
  const state = app.installState(game)
  const primary = () => app.primary(game)
  const active = [
    'preparing',
    'queued',
    'downloading',
    'updating',
    'verifying',
    'installing',
    'paused'
  ].includes(state)
  if (state === 'installed' || state === 'update-available') {
    if (app.can(game.provider, 'launch'))
      items.push({
        label: 'Play',
        icon: <Play />,
        onClick: () => app.action(game, 'play')
      })
    if (state === 'update-available')
      items.push({ label: 'Update', icon: <RefreshCw />, onClick: primary })
  } else if (state === 'running')
    items.push({ label: 'Show game', icon: <Play />, onClick: primary })
  else if (state === 'owned')
    items.push({ label: 'Install', icon: <Download />, onClick: primary })
  else if (state === 'not-owned')
    items.push({ label: 'Buy', icon: <ShoppingBag />, onClick: primary })
  else if (state === 'downloading' || state === 'updating')
    items.push({ label: 'Pause', icon: <Pause />, onClick: primary })
  else if (state === 'paused')
    items.push({ label: 'Resume', icon: <Play />, onClick: primary })
  else if (state === 'error')
    items.push({ label: 'Retry', icon: <RotateCw />, onClick: primary })

  if (isLibraryGame(game)) {
    items.push({
      label: app.entry(game)?.favorite
        ? 'Remove from favourites'
        : 'Add to favourites',
      icon: <Heart />,
      onClick: () => app.toggleFavorite(game)
    })
    items.push({
      label: 'Edit game info',
      icon: <Pencil />,
      onClick: () => setMenu('edit')
    })
    items.push({
      label: 'Add to collection',
      icon: <ListPlus />,
      onClick: () => setMenu('collections')
    })
  } else if (state === 'not-owned') {
    items.push({
      label: app.wishlisted(game) ? 'Remove from wishlist' : 'Add to wishlist',
      icon: <Bookmark />,
      onClick: () => app.toggleWishlist(game)
    })
  }
  if (game.installed) {
    items.push({
      label: 'Show in folder',
      icon: <FolderOpen />,
      onClick: () => app.action(game, 'show-folder')
    })
    items.push({
      label: 'Game settings',
      icon: <Settings />,
      onClick: () => navigate(gamePath(game) + '?tab=settings')
    })
  }
  items.push({
    label: 'Copy title',
    icon: <Copy />,
    onClick: async () => {
      try {
        await navigator.clipboard.writeText(game.title)
      } catch {
        app.toast("Couldn't copy the title.", true)
      }
    }
  })
  if (
    game.installed &&
    app.can(game.provider, 'uninstall') &&
    !active &&
    state !== 'running'
  ) {
    items.push({
      label: local ? 'Remove from library' : 'Uninstall',
      icon: <Trash2 />,
      danger: true,
      onClick: () => setMenu('uninstall')
    })
  }
  return (
    <ContextMenu
      {...menu}
      label={`${game.title} actions`}
      onClose={close}
      items={items}
    />
  )
}

export function useGameMenu(game: GameSummary) {
  const [state, setMenu] = useState<MenuState>(null)
  function openMenu(event: MouseEvent<HTMLElement>) {
    event.preventDefault()
    event.stopPropagation()
    const target = event.currentTarget
    const bounds = target.getBoundingClientRect()
    const cursor =
      event.type === 'contextmenu' &&
      (event.clientX !== 0 || event.clientY !== 0)
    const trigger = target.matches('button, a[href], [tabindex]')
      ? target
      : target.querySelector<HTMLElement>('a[href], button:enabled, [tabindex]')
    trigger?.focus({ preventScroll: true })
    setMenu(
      cursor
        ? { x: event.clientX, y: event.clientY }
        : { x: bounds.left, y: bounds.bottom + 4 }
    )
  }
  const menu = state && (
    <GameActions game={game} menu={state} setMenu={setMenu} />
  )
  return { menu, openMenu, isOpen: state !== null }
}

export interface GameMenuProps {
  game: GameSummary
  size?: ButtonSize
}

export function GameMenu({ game, size = 'lg' }: GameMenuProps) {
  const { menu, openMenu, isOpen } = useGameMenu(game)
  return (
    <>
      <Button
        variant="secondary"
        size={size}
        aria-label={`More actions for ${game.title}`}
        aria-haspopup="menu"
        aria-expanded={isOpen}
        onClick={openMenu}
      >
        <Ellipsis size={20} />
      </Button>
      {menu}
    </>
  )
}
