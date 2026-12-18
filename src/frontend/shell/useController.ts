import { useEffect } from 'react'

type Direction = 'ArrowUp' | 'ArrowDown' | 'ArrowLeft' | 'ArrowRight'
type GamepadCommand =
  | Direction
  | 'Enter'
  | 'Escape'
  | 'ContextMenu'
  | 'Search'
  | 'Sidebar'
  | 'Settings'
  | 'Back'
  | 'Forward'

// Standard Gamepad API mapping. A held button must never confirm twice.
export function readController(
  pad: Pick<Gamepad, 'buttons' | 'axes'>
): GamepadCommand | undefined {
  const pressed = (index: number) => pad.buttons[index]?.pressed
  if (pressed(0)) return 'Enter'
  if (pressed(1)) return 'Escape'
  if (pressed(2)) return 'ContextMenu'
  if (pressed(3)) return 'Search'
  if (pressed(4)) return 'Back'
  if (pressed(5)) return 'Forward'
  if (pressed(8)) return 'Sidebar'
  if (pressed(9)) return 'Settings'
  if (pressed(12)) return 'ArrowUp'
  if (pressed(13)) return 'ArrowDown'
  if (pressed(14)) return 'ArrowLeft'
  if (pressed(15)) return 'ArrowRight'
  const [x = 0, y = 0] = pad.axes
  if (Math.max(Math.abs(x), Math.abs(y)) < 0.55) return
  if (Math.abs(x) > Math.abs(y)) return x < 0 ? 'ArrowLeft' : 'ArrowRight'
  return y < 0 ? 'ArrowUp' : 'ArrowDown'
}

const focusable = 'button, a[href], input, select, textarea, [tabindex]'

// Directional distance is secondary to staying within the same row or column.
// This lets a long way across a shelf beat a short jump to another shelf.
export function focusScore(from: DOMRect, to: DOMRect, direction: Direction) {
  const vertical = direction === 'ArrowUp' || direction === 'ArrowDown'
  const sign = direction === 'ArrowLeft' || direction === 'ArrowUp' ? -1 : 1
  const dx = to.left + to.width / 2 - (from.left + from.width / 2)
  const dy = to.top + to.height / 2 - (from.top + from.height / 2)
  const ahead = sign * (vertical ? dy : dx)
  if (ahead < 1) return Infinity
  const side = Math.abs(vertical ? dx : dy)
  const overlap = vertical
    ? (from.width + to.width) / 2
    : (from.height + to.height) / 2
  return ahead + side * 0.2 + Math.max(0, side - overlap) * 5
}

function stepFocus(target: HTMLElement, direction: Direction) {
  const scope =
    target.closest('[role="menu"], [role="dialog"], dialog[open]') ??
    document.querySelector('dialog[open]') ??
    document.body
  const start = target.getBoundingClientRect()
  let best = Infinity
  let next: HTMLElement | undefined
  for (const item of scope.querySelectorAll<HTMLElement>(focusable)) {
    if (
      item === target ||
      item.tabIndex < 0 ||
      item.matches(':disabled, [aria-disabled="true"], .eb-skip') ||
      item.closest('[inert], [aria-hidden="true"]') ||
      !item.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })
    )
      continue
    const score = focusScore(start, item.getBoundingClientRect(), direction)
    if (score < best) {
      next = item
      best = score
    }
  }
  next?.focus({ preventScroll: true })
  next?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
}

function firstAction() {
  return (
    document.querySelector<HTMLElement>('dialog[open] button:enabled') ??
    document.querySelector<HTMLElement>(
      'main .e-install--lg .e-install__primary:enabled:not([aria-disabled="true"])'
    ) ??
    document.querySelector<HTMLElement>('main .library-grid .e-card__link') ??
    document.querySelector<HTMLElement>(
      'main button:enabled, main a[href], main input:enabled'
    )
  )
}

// Synthetic key events cannot change the selected option in Chromium.
// Preserve vertical navigation while allowing the user to cycle options.
function cycleSelect(select: HTMLSelectElement, delta: number) {
  const options = Array.from(select.options).filter(
    (option) => !option.matches(':disabled')
  )
  if (!options.length) return
  const current = options.findIndex((option) => option.selected)
  const next = options[(current + delta + options.length) % options.length]
  if (!next.selected) {
    select.selectedIndex = next.index
    select.dispatchEvent(new Event('change', { bubbles: true }))
  }
}

function sendCommand(command: GamepadCommand) {
  const target =
    document.activeElement instanceof HTMLElement
      ? document.activeElement
      : document.body
  if (command === 'Sidebar') {
    if (document.querySelector('dialog[open], [role="menu"]')) return
    const next = target.closest('.eb-sidebar')
      ? firstAction()
      : (document.querySelector<HTMLElement>(
          '.eb-sidebar a[aria-current="page"]'
        ) ?? document.querySelector<HTMLElement>('.eb-sidebar a'))
    next?.focus()
    return
  }
  if (command === 'ContextMenu') {
    const { left, bottom } = target.getBoundingClientRect()
    target.dispatchEvent(
      new MouseEvent('contextmenu', {
        bubbles: true,
        cancelable: true,
        clientX: left,
        clientY: bottom
      })
    )
    return
  }

  const shortcuts: Partial<Record<GamepadCommand, KeyboardEventInit>> = {
    Search: { key: 'k', ctrlKey: true },
    Settings: { key: ',', ctrlKey: true },
    Back: { key: 'ArrowLeft', altKey: true },
    Forward: { key: 'ArrowRight', altKey: true }
  }
  const dialog = target.closest<HTMLDialogElement>('dialog[open]')
  const popover = target.closest(
    '[role="menu"], [role="dialog"], [data-popover]'
  )
  const event = new KeyboardEvent('keydown', {
    key: command,
    bubbles: true,
    cancelable: true,
    ...shortcuts[command]
  })
  // Give native React handlers (tabs, shelves, lists, palette) first refusal.
  if (!target.dispatchEvent(event) || shortcuts[command]) return
  if (command === 'Escape') {
    if (dialog) {
      dialog.dispatchEvent(new Event('cancel', { cancelable: true }))
    } else if (!popover) sendCommand('Back')
    return
  }
  if (target === document.body || target.matches('main')) {
    const first =
      firstAction() ??
      document.querySelector<HTMLElement>('[aria-current="page"]') ??
      document.querySelector<HTMLElement>('button:enabled')
    first?.focus()
    return
  }
  if (
    target instanceof HTMLSelectElement &&
    ['ArrowLeft', 'ArrowRight'].includes(command)
  ) {
    cycleSelect(target, command === 'ArrowLeft' ? -1 : 1)
    return
  }
  if (command === 'Enter') {
    if (target instanceof HTMLInputElement && target.form)
      target.form.requestSubmit()
    else target.click()
  } else if (command.startsWith('Arrow'))
    stepFocus(target, command as Direction)
}

export function useController() {
  useEffect(() => {
    if (!navigator.getGamepads) return
    let frame: number | undefined
    let last: GamepadCommand | undefined
    let repeatAt = 0
    function poll(now: number) {
      const pads = navigator
        .getGamepads()
        .filter((pad): pad is Gamepad =>
          Boolean(pad && pad.connected && pad.mapping === 'standard')
        )
      if (!pads.length || !document.hasFocus()) {
        frame = undefined
        last = undefined
        return
      }
      const command = pads.map(readController).find(Boolean)
      if (
        command &&
        (last !== command || (command.startsWith('Arrow') && now >= repeatAt))
      ) {
        document.documentElement.dataset.controllerNav = 'true'
        sendCommand(command)
        repeatAt = now + (last === command ? 125 : 350)
      }
      last = command
      frame = requestAnimationFrame(poll)
    }
    function start() {
      if (frame === undefined) frame = requestAnimationFrame(poll)
    }
    function reset() {
      delete document.documentElement.dataset.controllerNav
    }
    window.addEventListener('pointerdown', reset, true)
    window.addEventListener('focus', start)
    window.addEventListener('gamepadconnected', start)
    start()
    return () => {
      reset()
      window.removeEventListener('pointerdown', reset, true)
      window.removeEventListener('focus', start)
      window.removeEventListener('gamepadconnected', start)
      if (frame !== undefined) cancelAnimationFrame(frame)
    }
  }, [])
}
