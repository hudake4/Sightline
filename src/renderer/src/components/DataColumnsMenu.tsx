import { useEffect, useId, useRef, useState } from 'react'
import type { ColumnInfo } from '../../../shared/types'
import { toggleHidden, togglePinned, type ColumnView } from '../lib/dataColumns'
import { kindGlyph } from '../lib/format'
import { Icon } from './Icon'

interface Props {
  columns: ColumnInfo[]
  view: ColumnView
  onChange: (view: ColumnView) => void
}

/**
 * The Data tab's "Columns" menu: tick a column to show or hide it, and pin the ones that should stay at the left while the
 * table scrolls sideways. A disclosure (a button that opens a group of controls), not an ARIA menu, so every control is an
 * ordinary checkbox or button and Tab moves through them. Escape or a click outside closes it.
 */
export function DataColumnsMenu({ columns, view, onChange }: Props): React.JSX.Element {
  const [open, setOpen] = useState(false)
  const [find, setFind] = useState('')
  const box = useRef<HTMLDivElement>(null)
  const button = useRef<HTMLButtonElement>(null)
  const panelId = useId()
  const all = columns.map((c) => c.name)
  const shown = all.length - view.hidden.length
  const pinned = view.pinned.length

  useEffect(() => {
    if (!open) return
    const outside = (e: MouseEvent): void => {
      if (box.current && !box.current.contains(e.target as Node)) setOpen(false)
    }
    document.addEventListener('mousedown', outside)
    return () => document.removeEventListener('mousedown', outside)
  }, [open])

  const needle = find.trim().toLowerCase()
  const listed = needle ? columns.filter((c) => c.name.toLowerCase().includes(needle)) : columns

  return (
    <div
      className="cols-wrap"
      ref={box}
      onKeyDown={(e) => {
        if (e.key === 'Escape' && open) {
          e.preventDefault()
          e.stopPropagation()
          setOpen(false)
          button.current?.focus()
        }
      }}
    >
      <button ref={button} className="btn small" aria-expanded={open} aria-controls={open ? panelId : undefined} onClick={() => setOpen(!open)}>
        <Icon name="columns" size={14} /> Columns
        {view.hidden.length > 0 && <span className="muted small-text"> · {view.hidden.length} hidden</span>}
        {pinned > 0 && <span className="muted small-text"> · {pinned} pinned</span>}
      </button>
      {open && (
        <div className="popover cols-menu" id={panelId} role="group" aria-label="Show, hide and pin columns">
          <div className="cols-head">
            <span className="small-text muted">
              {shown} of {all.length} shown
            </span>
            <button className="btn small ghost" disabled={view.hidden.length === 0 && pinned === 0} onClick={() => onChange({ pinned: [], hidden: [] })}>
              Reset
            </button>
          </div>
          {all.length > 10 && (
            <input type="search" className="search" aria-label="Find a column" placeholder="Find a column" value={find} onChange={(e) => setFind(e.target.value)} autoComplete="off" />
          )}
          <ul className="cols-list">
            {listed.map((c) => {
              const hidden = view.hidden.includes(c.name)
              const isPinned = view.pinned.includes(c.name)
              return (
                <li key={c.name}>
                  <label className="cols-show">
                    <input type="checkbox" checked={!hidden} disabled={!hidden && shown <= 1} onChange={() => onChange(toggleHidden(view, c.name, all))} />
                    <span className="glyph" aria-hidden>
                      {kindGlyph(c.kind)}
                    </span>
                    <span className="cols-name" title={c.name}>
                      {c.name}
                    </span>
                  </label>
                  <button
                    className={`cols-pin${isPinned ? ' on' : ''}`}
                    aria-pressed={isPinned}
                    aria-label={`Pin ${c.name} to the left`}
                    title={isPinned ? 'Unpin' : 'Pin to the left'}
                    onClick={() => onChange(togglePinned(view, c.name))}
                  >
                    <Icon name="pin" size={14} />
                  </button>
                </li>
              )
            })}
            {listed.length === 0 && <li className="muted small-text">No column matches “{find.trim()}”.</li>}
          </ul>
        </div>
      )}
    </div>
  )
}
