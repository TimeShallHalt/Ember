import { focusScore, readController } from '../useController'

function pad(button?: number, axes: number[] = [0, 0]) {
  return {
    axes,
    buttons: Array.from({ length: 16 }, (_, index) => ({
      pressed: index === button,
      touched: index === button,
      value: Number(index === button)
    }))
  }
}

describe('controller navigation', () => {
  it.each([
    [0, 'Enter'],
    [1, 'Escape'],
    [2, 'ContextMenu'],
    [3, 'Search'],
    [4, 'Back'],
    [5, 'Forward'],
    [8, 'Sidebar'],
    [9, 'Settings'],
    [12, 'ArrowUp'],
    [13, 'ArrowDown'],
    [14, 'ArrowLeft'],
    [15, 'ArrowRight']
  ] as const)('maps button %d to %s', (index, command) => {
    expect(readController(pad(index))).toBe(command)
  })
  it('ignores drift and chooses the dominant stick axis', () => {
    expect(readController(pad(undefined, []))).toBeUndefined()
    expect(readController(pad(undefined, [0.54, -0.35]))).toBeUndefined()
    expect(readController(pad(undefined, [-0.9, 0.6]))).toBe('ArrowLeft')
    expect(readController(pad(undefined, [0.7, -0.8]))).toBe('ArrowUp')
    expect(readController(pad(undefined, [0.7, 0.9]))).toBe('ArrowDown')
  })
  it('keeps focus in the same row and ignores destinations behind it', () => {
    function rect(x: number, y: number): DOMRect {
      return {
        x,
        y,
        top: y,
        left: x,
        width: 80,
        height: 42,
        bottom: y + 42,
        right: x + 80,
        toJSON: () => ({ x, y })
      }
    }
    const start = rect(100, 100)
    expect(focusScore(start, rect(0, 100), 'ArrowRight')).toBe(Infinity)
    expect(focusScore(start, rect(300, 100), 'ArrowRight')).toBeLessThan(
      focusScore(start, rect(140, 240), 'ArrowRight')
    )
    expect(focusScore(start, rect(100, 60), 'ArrowUp')).toBeLessThan(
      focusScore(start, rect(100, 10), 'ArrowUp')
    )
  })
})
