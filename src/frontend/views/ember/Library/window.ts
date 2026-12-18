/** A fixed row includes its trailing gap. Keep two extra rows on both sides. */
export function rowWindow(
  count: number,
  columns: number,
  rowHeight: number,
  offset: number,
  height: number
) {
  const rows = Math.ceil(count / columns)
  const first = Math.max(
    0,
    Math.min(rows - 1, Math.floor(offset / rowHeight) - 2)
  )
  const end = Math.min(
    rows,
    Math.max(first + 1, Math.ceil((offset + height) / rowHeight) + 2)
  )
  return {
    start: first * columns,
    end: Math.min(count, end * columns),
    before: first * rowHeight,
    after: (rows - end) * rowHeight
  }
}

export function gridColumns(
  width: number,
  size: 'compact' | 'standard' | 'large'
) {
  const base =
    width >= 1680
      ? 6
      : width >= 1440
        ? 5
        : width >= 1280
          ? 4
          : width >= 1024
            ? 3
            : 2
  return Math.max(
    2,
    base + (size === 'compact' ? 1 : size === 'large' ? -1 : 0)
  )
}
