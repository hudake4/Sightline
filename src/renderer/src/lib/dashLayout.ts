// Dashboard layout logic: ordering, size presets and text blocks. Pure functions over a list of
// items so it can be tested without Electron or React (scripts/test-dash-layout.mts).

// The dashboard is a grid of GRID_COLS columns; a card spans MIN_COLS to GRID_COLS of them: `half` is 6 and `full` is 12.
// Defined with the exports (shared/dashboardSnapshot.ts) so the page and the files cannot disagree.
import { GRID_COLS, MIN_COLS } from '../../../shared/dashboardSnapshot.ts'
export { GRID_COLS, MIN_COLS }

export type CardWidth = 'half' | 'full'
export type CardHeight = 'normal' | 'tall'
export type TextStyle = 'heading' | 'text'

/** The widths offered in a card's options, in columns: a quarter, a third, a half, two thirds, three quarters, the whole row. */
export const WIDTH_PRESETS: { cols: number; label: string }[] = [
  { cols: 3, label: '¼ width' },
  { cols: 4, label: '⅓ width' },
  { cols: 6, label: '½ width' },
  { cols: 8, label: '⅔ width' },
  { cols: 9, label: '¾ width' },
  { cols: 12, label: 'Full width' }
]

/** Stored layout. Every field is optional so older saved pins (which have none) keep today's look. */
export interface CardLayout {
  w?: CardWidth
  /** The width in grid columns (3 to 12), when it is neither half nor full. It wins over `w`; half and full are stored as `w`. */
  cols?: number
  h?: CardHeight
  /** A chart height in px the user dragged the card's bottom edge to. It replaces `h` until a preset is chosen again. */
  px?: number
}

/** A stored column count if it is a whole number from `MIN_COLS` to `GRID_COLS`, else undefined. */
export function cleanCols(raw: unknown): number | undefined {
  return typeof raw === 'number' && Number.isInteger(raw) && raw >= MIN_COLS && raw <= GRID_COLS ? raw : undefined
}

/** The layout fields that give a card `cols` columns: half and full keep their old names, so older versions still read them. */
export function widthPatch(cols: number): CardLayout {
  const n = Math.min(GRID_COLS, Math.max(MIN_COLS, Math.round(cols)))
  return n === GRID_COLS ? { w: 'full', cols: undefined } : n === GRID_COLS / 2 ? { w: 'half', cols: undefined } : { w: undefined, cols: n }
}

/** Bounds of a dragged chart height on screen. */
export const CARD_PX = { min: 200, max: 900 }

/**
 * The tallest a chart is drawn on paper (the PDF, PNG and HTML exports). A page of the PDF holds 186 mm (about 703 px) and a
 * card adds its title and filter notes to the chart, so a card is never split across pages as long as its chart is at most
 * as tall as the Tall preset (520 px) is, whatever it was dragged to on screen.
 */
export const PAPER_CHART_PX = 520

/** The height a dragged chart is drawn at: as dragged on screen, no taller than a page can hold on paper. */
export function drawnHeight(px: number | undefined, paper: boolean): number | undefined {
  return px !== undefined && paper ? Math.min(px, PAPER_CHART_PX) : px
}

/** The dragged chart height of an item, if it has one. */
export function customHeight(item: LayoutItem): number | undefined {
  return cleanPx(item.layout?.px)
}

function cleanPx(raw: unknown): number | undefined {
  if (typeof raw !== 'number' || !Number.isFinite(raw)) return undefined
  return Math.min(CARD_PX.max, Math.max(CARD_PX.min, Math.round(raw)))
}

export interface ResolvedLayout {
  w: CardWidth
  h: CardHeight
}

/** A heading or paragraph between charts. Lives in the same ordered list as pinned charts. */
export interface TextBlock {
  id: string
  kind: 'text'
  style: TextStyle
  text: string
  layout?: CardLayout
}

/** The part of a dashboard item (pinned chart or text block) this module needs. */
export interface LayoutItem {
  id: string
  kind?: string
  layout?: CardLayout
}

export const WIDTHS: CardWidth[] = ['half', 'full']
export const HEIGHTS: CardHeight[] = ['normal', 'tall']

export function isTextBlock(item: LayoutItem): item is TextBlock {
  return item.kind === 'text'
}

/** Effective layout with defaults filled in: charts are half width and normal height, text is full width. */
export function resolveLayout(item: LayoutItem): ResolvedLayout {
  const l = item.layout
  const cols = cleanCols(l?.cols)
  return {
    // A card with its own column count is "full" only when it fills the row; the exports and drop markers use this.
    w: cols !== undefined ? (cols >= GRID_COLS ? 'full' : 'half') : l?.w === 'half' || l?.w === 'full' ? l.w : isTextBlock(item) ? 'full' : 'half',
    h: l?.h === 'tall' || l?.h === 'normal' ? l.h : 'normal'
  }
}

/** How many of the 12 grid columns the card spans. */
export function colsOf(item: LayoutItem): number {
  return cleanCols(item.layout?.cols) ?? (resolveLayout(item).w === 'full' ? GRID_COLS : GRID_COLS / 2)
}

export function indexOfItem(items: readonly LayoutItem[], id: string): number {
  return items.findIndex((i) => i.id === id)
}

/** Move an item by a number of positions, clamped to the ends. Returns the same array when nothing changes. */
export function moveBy<T extends LayoutItem>(items: T[], id: string, delta: number): T[] {
  const from = indexOfItem(items, id)
  if (from < 0) return items
  const to = Math.max(0, Math.min(items.length - 1, from + delta))
  if (to === from) return items
  const next = items.slice()
  const [item] = next.splice(from, 1)
  next.splice(to, 0, item)
  return next
}

/** Drop `id` just before or after `targetId` (drag and drop). Returns the same array when nothing changes. */
export function moveNextTo<T extends LayoutItem>(items: T[], id: string, targetId: string, place: 'before' | 'after'): T[] {
  if (id === targetId) return items
  const from = indexOfItem(items, id)
  if (from < 0 || indexOfItem(items, targetId) < 0) return items
  const rest = items.filter((i) => i.id !== id)
  const at = indexOfItem(rest, targetId) + (place === 'after' ? 1 : 0)
  if (at === from) return items
  rest.splice(at, 0, items[from])
  return rest
}

/** Merge a layout change into one item. Only the fields given are written. */
export function setLayout<T extends LayoutItem>(items: T[], id: string, patch: CardLayout): T[] {
  return items.map((i) => (i.id === id ? { ...i, layout: { ...i.layout, ...patch } } : i))
}

export function removeItem<T extends LayoutItem>(items: T[], id: string): T[] {
  return items.filter((i) => i.id !== id)
}

/** Insert an item after `afterId`, or at the end when that id is missing or not given. */
export function insertAfter<T extends LayoutItem>(items: T[], item: T, afterId?: string): T[] {
  const at = afterId ? indexOfItem(items, afterId) : -1
  const next = items.slice()
  next.splice(at < 0 ? next.length : at + 1, 0, item)
  return next
}

export function newTextBlock(id: string, style: TextStyle): TextBlock {
  return { id, kind: 'text', style, text: '' }
}

export function updateText<T extends LayoutItem>(items: T[], id: string, text: string): T[] {
  return items.map((i) => (i.id === id && isTextBlock(i) ? { ...i, text } : i))
}

export function setTextStyle<T extends LayoutItem>(items: T[], id: string, style: TextStyle): T[] {
  return items.map((i) => (i.id === id && isTextBlock(i) ? { ...i, style } : i))
}

/** Keep only the valid width / height values of a stored layout (a dragged height is clamped); undefined when none are left. */
export function cleanLayout(raw: unknown): CardLayout | undefined {
  if (!raw || typeof raw !== 'object') return undefined
  const { w, cols, h, px } = raw as Record<string, unknown>
  const out: CardLayout = {}
  if (w === 'half' || w === 'full') out.w = w
  const width = cleanCols(cols)
  if (width !== undefined) out.cols = width
  if (h === 'normal' || h === 'tall') out.h = h
  const height = cleanPx(px)
  if (height !== undefined) out.px = height
  return out.w || out.cols || out.h || out.px ? out : undefined
}

/**
 * Validate a stored dashboard list. Pinned charts pass through untouched apart from their layout
 * (old pins without one are not changed); text blocks are rebuilt; anything malformed is dropped.
 */
export function sanitizeItems<T extends LayoutItem>(raw: unknown): T[] {
  if (!Array.isArray(raw)) return []
  const seen = new Set<string>()
  const out: T[] = []
  for (const r of raw) {
    if (!r || typeof r !== 'object') continue
    const o = r as Record<string, unknown>
    if (typeof o.id !== 'string' || !o.id || seen.has(o.id)) continue
    if (o.kind === 'text') {
      const block: TextBlock = { id: o.id, kind: 'text', style: o.style === 'heading' ? 'heading' : 'text', text: typeof o.text === 'string' ? o.text : '' }
      const layout = cleanLayout(o.layout)
      if (layout) block.layout = layout
      seen.add(o.id)
      out.push(block as unknown as T)
    } else if (typeof o.path === 'string' && o.spec && typeof o.spec === 'object') {
      const { layout: stored, ...rest } = o
      const layout = cleanLayout(stored)
      seen.add(o.id)
      out.push((layout ? { ...rest, layout } : rest) as unknown as T)
    }
  }
  return out
}

/** CSS classes for an item's card: width and height presets (`w-full` when the card fills the row; its column count is set separately). */
export function layoutClass(item: LayoutItem): string {
  const l = resolveLayout(item)
  return `w-${l.w} h-${l.h}`
}
