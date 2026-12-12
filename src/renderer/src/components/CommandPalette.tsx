import { useEffect, useId, useMemo, useRef, useState } from 'react'
import { useDialog } from '../lib/a11y'
import { filterCommands, stepIndex, type Command } from '../lib/commands'
import './palette.css'

export interface PaletteCommand extends Command {
  run: () => void
}

interface Props {
  /** What the palette is for, shown as its label and placeholder ("Command palette", "Jump to a field or shelf"). */
  label: string
  placeholder: string
  commands: PaletteCommand[]
  /** Shown instead of the list when there is nothing to choose from at all (no field to jump to, say). */
  empty?: string
  onClose: () => void
}

/**
 * A searchable list of actions (Ctrl+K), or of places to jump to (Ctrl+J). Type to narrow it, Up and Down to move, Enter to
 * run the highlighted one, Escape to close. It is a modal dialog, so the other window shortcuts stay quiet while it is open.
 * A command runs after the palette has closed and given focus back, so a command may move focus itself.
 */
export function CommandPalette({ label, placeholder, commands, empty, onClose }: Props): React.JSX.Element {
  const dialog = useDialog<HTMLDivElement>(onClose)
  const [query, setQuery] = useState('')
  const [at, setAt] = useState(0)
  const ids = useId()
  const list = useRef<HTMLUListElement>(null)
  const shown = useMemo(() => filterCommands(commands, query), [commands, query])
  const current = Math.min(at, Math.max(0, shown.length - 1))

  // The highlighted option stays in view when the list scrolls.
  useEffect(() => {
    list.current?.querySelector('[aria-selected=true]')?.scrollIntoView({ block: 'nearest' })
  }, [current, shown])

  const run = (c: PaletteCommand | undefined): void => {
    if (!c) return
    onClose()
    setTimeout(c.run, 0)
  }

  return (
    <div className="modal-backdrop palette-backdrop" role="presentation" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div ref={dialog} className="modal palette" role="dialog" aria-modal="true" aria-label={label} tabIndex={-1}>
        <input
          className="palette-input"
          role="combobox"
          aria-expanded
          aria-controls={`${ids}-list`}
          aria-activedescendant={shown[current] ? `${ids}-${shown[current].id}` : undefined}
          aria-autocomplete="list"
          aria-label={label}
          placeholder={placeholder}
          autoFocus
          spellCheck={false}
          autoComplete="off"
          value={query}
          onChange={(e) => {
            setQuery(e.target.value)
            setAt(0)
          }}
          onKeyDown={(e) => {
            if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
              e.preventDefault()
              setAt(stepIndex(current, e.key === 'ArrowDown' ? 1 : -1, shown.length))
            } else if (e.key === 'Home' && e.ctrlKey) {
              e.preventDefault()
              setAt(0)
            } else if (e.key === 'Enter') {
              e.preventDefault()
              run(shown[current])
            } else if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && ['k', 'j'].includes(e.key.toLowerCase())) {
              // The key that opened the palette also closes it. The window's own handler must not see this press: it would
              // find no dialog open any more and open the palette again.
              e.preventDefault()
              e.stopPropagation()
              onClose()
            }
          }}
        />
        <ul className="palette-list" id={`${ids}-list`} role="listbox" aria-label={`${label}: results`} ref={list}>
          {shown.map((c, i) => (
            <li
              key={c.id}
              id={`${ids}-${c.id}`}
              role="option"
              aria-selected={i === current}
              className={i === current ? 'active' : undefined}
              // mouseDown, not click: the input keeps focus, so the palette is never left without it.
              onMouseDown={(e) => {
                e.preventDefault()
                run(c)
              }}
              onMouseMove={() => i !== current && setAt(i)}
            >
              {c.group && <span className="palette-group">{c.group}</span>}
              <span className="palette-title">{c.title}</span>
              {c.keys && <kbd>{c.keys}</kbd>}
            </li>
          ))}
        </ul>
        {shown.length === 0 && (
          <p className="palette-empty muted" role="status">
            {commands.length === 0 ? (empty ?? 'Nothing to choose from.') : `Nothing matches “${query.trim()}”.`}
          </p>
        )}
        <p className="palette-foot muted small-text" aria-hidden>
          <kbd>↑</kbd> <kbd>↓</kbd> to move · <kbd>Enter</kbd> to choose · <kbd>Esc</kbd> to close
        </p>
      </div>
    </div>
  )
}
