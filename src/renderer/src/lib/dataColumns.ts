// Which columns of the Data tab are shown, and which are pinned to the left. Pure, so it can be unit-tested without a DOM.

export interface ColumnView {
  /** Pinned column names, in the order they were pinned; they stay at the left while the table scrolls sideways. */
  pinned: string[]
  /** Hidden column names. A column is never both pinned and hidden. */
  hidden: string[]
}

export const NO_VIEW: ColumnView = { pinned: [], hidden: [] }

/** The columns to draw, pinned ones first, and how many of them are pinned. Names the dataset no longer has are ignored. */
export function arrangeColumns<T extends { name: string }>(columns: readonly T[], view: ColumnView): { visible: T[]; pinnedCount: number } {
  const byName = new Map(columns.map((c) => [c.name, c]))
  const pinned = view.pinned.flatMap((n) => (byName.has(n) && !view.hidden.includes(n) ? [byName.get(n) as T] : []))
  const rest = columns.filter((c) => !view.pinned.includes(c.name) && !view.hidden.includes(c.name))
  return { visible: [...pinned, ...rest], pinnedCount: pinned.length }
}

/** Pins a column (it moves to the end of the pinned ones, and is shown if it was hidden) or unpins it. */
export function togglePinned(view: ColumnView, name: string): ColumnView {
  return view.pinned.includes(name)
    ? { ...view, pinned: view.pinned.filter((n) => n !== name) }
    : { pinned: [...view.pinned, name], hidden: view.hidden.filter((n) => n !== name) }
}

/**
 * Hides a column (unpinning it), or shows it again. The last shown column cannot be hidden: a table with no columns says
 * nothing, so the view is returned unchanged. `all` is every column of the dataset.
 */
export function toggleHidden(view: ColumnView, name: string, all: readonly string[]): ColumnView {
  if (view.hidden.includes(name)) return { ...view, hidden: view.hidden.filter((n) => n !== name) }
  const shown = all.filter((n) => !view.hidden.includes(n))
  if (shown.length <= 1 && shown.includes(name)) return view
  return { pinned: view.pinned.filter((n) => n !== name), hidden: [...view.hidden, name] }
}

/** Drops names that are not among `all` any more (a refreshed file, a removed calculated field). Returns the same object when nothing changes. */
export function pruneView(view: ColumnView, all: readonly string[]): ColumnView {
  const keep = (n: string): boolean => all.includes(n)
  if (view.pinned.every(keep) && view.hidden.every(keep)) return view
  return { pinned: view.pinned.filter(keep), hidden: view.hidden.filter(keep) }
}

/**
 * The `left` offset in px of each pinned column, after the row-number column: a pinned column sticks where the ones before
 * it end. `widths` is the width of each visible column in order.
 */
export function pinnedOffsets(widths: readonly number[], pinnedCount: number, start: number): number[] {
  const out: number[] = []
  let at = start
  for (let i = 0; i < pinnedCount; i++) {
    out.push(at)
    at += widths[i] ?? 0
  }
  return out
}
