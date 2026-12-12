import { useRef } from 'react'
import { GRID_COLS, MIN_COLS } from '../lib/dashLayout'

// Drag handles for the edges of a chart card. Both report a live value while the pointer is down (`final` false) and
// the settled one when it is released or a key is pressed (`final` true), so callers can preview a drag without
// saving every step of it. Both can be used with the arrow keys alone.

const KEY_STEP = 20
const KEY_STEP_LARGE = 100

interface HeightProps {
  /** What the handle resizes, for screen readers ("Resize the height of Count by Type"). */
  label: string
  min: number
  max: number
  /** The chart's height as the caller knows it; when there is none (the container sets it), it is read from the page. */
  value?: number
  onChange: (height: number, final: boolean) => void
  /** Double-click: back to the automatic height. */
  onReset?: () => void
}

const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, Math.round(v)))

/** The chart area the handle belongs to: a sibling of the handle inside the same card. */
const chartAreaOf = (handle: HTMLElement): HTMLElement | null => handle.parentElement?.querySelector<HTMLElement>('.chart-wrap') ?? null

/** The bar under a chart. Dragging it up or down changes the chart's height. */
export function HeightHandle({ label, min, max, value, onChange, onReset }: HeightProps): React.JSX.Element {
  const drag = useRef<{ startY: number; startHeight: number; last: number; frame: number | null } | null>(null)

  const current = (el: HTMLElement): number => chartAreaOf(el)?.getBoundingClientRect().height ?? value ?? min

  return (
    <div
      className="resize-handle resize-bottom no-print"
      role="separator"
      aria-orientation="horizontal"
      aria-label={label}
      aria-valuemin={min}
      aria-valuemax={max}
      aria-valuenow={value ? Math.round(value) : undefined}
      tabIndex={0}
      title="Drag to change the chart height; double-click to reset"
      onPointerDown={(e) => {
        if (e.button !== 0) return
        e.preventDefault()
        e.currentTarget.setPointerCapture(e.pointerId)
        const startHeight = current(e.currentTarget)
        drag.current = { startY: e.clientY, startHeight, last: startHeight, frame: null }
        e.currentTarget.classList.add('active')
      }}
      onPointerMove={(e) => {
        const d = drag.current
        if (!d) return
        d.last = clamp(d.startHeight + e.clientY - d.startY, min, max)
        // One update per frame: the chart behind the handle redraws at each one.
        if (d.frame === null) {
          d.frame = requestAnimationFrame(() => {
            d.frame = null
            onChange(d.last, false)
          })
        }
      }}
      onPointerUp={(e) => {
        const d = drag.current
        if (!d) return
        drag.current = null
        if (d.frame !== null) cancelAnimationFrame(d.frame)
        e.currentTarget.classList.remove('active')
        if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId)
        if (d.last !== d.startHeight) onChange(d.last, true)
      }}
      onPointerCancel={(e) => {
        const d = drag.current
        drag.current = null
        if (d?.frame != null) cancelAnimationFrame(d.frame)
        e.currentTarget.classList.remove('active')
        // A drag that is cancelled puts the chart back where it was.
        if (d && d.last !== d.startHeight) onChange(d.startHeight, true)
      }}
      onDoubleClick={() => onReset?.()}
      onKeyDown={(e) => {
        const step = e.shiftKey ? KEY_STEP_LARGE : KEY_STEP
        const delta = e.key === 'ArrowDown' ? step : e.key === 'ArrowUp' ? -step : 0
        if (e.key === 'Home' || e.key === 'Escape') {
          e.preventDefault()
          onReset?.()
          return
        }
        if (!delta) return
        e.preventDefault()
        onChange(clamp(current(e.currentTarget) + delta, min, max), true)
      }}
    >
      <span className="grip" aria-hidden="true" />
    </div>
  )
}

interface PixelWidthProps {
  label: string
  min: number
  max: number
  /** The card's width when the user has set one; otherwise it fills the page and is read from it. */
  value?: number
  onChange: (width: number, final: boolean) => void
  /** Double-click: back to filling the page. */
  onReset?: () => void
}

/** The strip along the right edge of the Explore chart card. Any width can be dragged to; wider than the page scrolls. */
export function PixelWidthHandle({ label, min, max, value, onChange, onReset }: PixelWidthProps): React.JSX.Element {
  const drag = useRef<{ startX: number; startWidth: number; last: number; frame: number | null } | null>(null)
  const current = (el: HTMLElement): number => el.closest<HTMLElement>('.chart-card')?.getBoundingClientRect().width ?? value ?? min

  return (
    <div
      className="resize-handle resize-right no-print"
      role="separator"
      aria-orientation="vertical"
      aria-label={label}
      aria-valuemin={min}
      aria-valuemax={max}
      aria-valuenow={value ? Math.round(value) : undefined}
      tabIndex={0}
      title="Drag to change the chart width; double-click to reset"
      onPointerDown={(e) => {
        if (e.button !== 0) return
        e.preventDefault()
        e.currentTarget.setPointerCapture(e.pointerId)
        const startWidth = current(e.currentTarget)
        drag.current = { startX: e.clientX, startWidth, last: startWidth, frame: null }
        e.currentTarget.classList.add('active')
      }}
      onPointerMove={(e) => {
        const d = drag.current
        if (!d) return
        d.last = clamp(d.startWidth + e.clientX - d.startX, min, max)
        if (d.frame === null) {
          d.frame = requestAnimationFrame(() => {
            d.frame = null
            onChange(d.last, false)
          })
        }
      }}
      onPointerUp={(e) => {
        const d = drag.current
        if (!d) return
        drag.current = null
        if (d.frame !== null) cancelAnimationFrame(d.frame)
        e.currentTarget.classList.remove('active')
        if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId)
        if (d.last !== d.startWidth) onChange(d.last, true)
      }}
      onPointerCancel={(e) => {
        const d = drag.current
        drag.current = null
        if (d?.frame != null) cancelAnimationFrame(d.frame)
        e.currentTarget.classList.remove('active')
        if (d && d.last !== d.startWidth) onChange(d.startWidth, true)
      }}
      onDoubleClick={() => onReset?.()}
      onKeyDown={(e) => {
        if (e.key === 'Home' || e.key === 'Escape') {
          e.preventDefault()
          onReset?.()
          return
        }
        const step = e.shiftKey ? KEY_STEP_LARGE : KEY_STEP
        const delta = e.key === 'ArrowRight' ? step : e.key === 'ArrowLeft' ? -step : 0
        if (!delta) return
        e.preventDefault()
        onChange(clamp(current(e.currentTarget) + delta, min, max), true)
      }}
    >
      <span className="grip" aria-hidden="true" />
    </div>
  )
}

interface ColumnsProps {
  label: string
  /** How many of the grid's columns the card spans now. */
  cols: number
  onChange: (cols: number, final: boolean) => void
}

/** The gap between dashboard cards, in px (`.dash-grid` in styles.css). */
const GRID_GAP = 14

/**
 * The strip along a dashboard card's right edge. The grid has 12 columns and the card's width snaps to whole columns (3 to
 * 12) as the edge is dragged. With the keyboard, Left and Right change it by one column and Shift by three.
 */
export function ColumnsHandle({ label, cols, onChange }: ColumnsProps): React.JSX.Element {
  const drag = useRef<{ startX: number; startWidth: number; unit: number; cols: number; started: number } | null>(null)

  return (
    <div
      className="resize-handle resize-right no-print"
      role="separator"
      aria-orientation="vertical"
      aria-label={label}
      aria-valuemin={MIN_COLS}
      aria-valuemax={GRID_COLS}
      aria-valuenow={cols}
      aria-valuetext={`${cols} of ${GRID_COLS} columns`}
      tabIndex={0}
      title="Drag to change the card width in grid columns; double-click for half width"
      onPointerDown={(e) => {
        if (e.button !== 0) return
        const card = e.currentTarget.closest<HTMLElement>('.dash-item')
        const grid = card?.parentElement
        if (!card || !grid) return
        e.preventDefault()
        e.currentTarget.setPointerCapture(e.pointerId)
        const unit = (grid.getBoundingClientRect().width + GRID_GAP) / GRID_COLS
        drag.current = { startX: e.clientX, startWidth: card.getBoundingClientRect().width, unit, cols, started: cols }
        e.currentTarget.classList.add('active')
      }}
      onPointerMove={(e) => {
        const d = drag.current
        if (!d) return
        const next = clamp((d.startWidth + e.clientX - d.startX + GRID_GAP) / d.unit, MIN_COLS, GRID_COLS)
        if (next === d.cols) return
        d.cols = next
        onChange(next, false)
      }}
      onPointerUp={(e) => {
        const d = drag.current
        if (!d) return
        drag.current = null
        e.currentTarget.classList.remove('active')
        if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId)
        if (d.cols !== d.started) onChange(d.cols, true)
      }}
      onPointerCancel={(e) => {
        const d = drag.current
        drag.current = null
        e.currentTarget.classList.remove('active')
        if (d && d.cols !== d.started) onChange(d.started, true)
      }}
      onDoubleClick={() => cols !== GRID_COLS / 2 && onChange(GRID_COLS / 2, true)}
      onKeyDown={(e) => {
        const step = e.shiftKey ? 3 : 1
        const delta = e.key === 'ArrowRight' ? step : e.key === 'ArrowLeft' ? -step : 0
        if (!delta) return
        e.preventDefault()
        const next = clamp(cols + delta, MIN_COLS, GRID_COLS)
        if (next !== cols) onChange(next, true)
      }}
    >
      <span className="grip" aria-hidden="true" />
    </div>
  )
}
