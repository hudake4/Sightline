import { useId } from 'react'
import { useDialog } from '../lib/a11y'
import { shortcutGroups } from '../lib/shortcuts'
import './sheet-picker.css'
import './shortcuts.css'

/** The one place in the UI that lists the keyboard shortcuts. Opens from the sidebar's Settings menu or with Ctrl+/. */
export function ShortcutsDialog({ tabCount, onClose }: { tabCount: number; onClose: () => void }): React.JSX.Element {
  const dialog = useDialog(onClose)
  const titleId = useId()
  return (
    <div className="modal-backdrop" role="presentation" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div ref={dialog} className="modal shortcuts" role="dialog" aria-modal="true" aria-labelledby={titleId} tabIndex={-1}>
        <h2 id={titleId}>Keyboard shortcuts</h2>
        {shortcutGroups(tabCount).map((g) => (
          <section key={g.title} aria-label={g.title}>
            <h3 className="side-title">{g.title}</h3>
            <dl className="shortcut-list">
              {g.items.map((s) => (
                <div key={s.keys} className="shortcut-row">
                  <dt>
                    <kbd>{s.keys}</kbd>
                  </dt>
                  <dd>{s.does}</dd>
                </div>
              ))}
            </dl>
          </section>
        ))}
        <p className="muted small-text">On a Mac, use Cmd in place of Ctrl.</p>
        <div className="modal-actions">
          <button className="btn primary" onClick={onClose}>
            Close
          </button>
        </div>
      </div>
    </div>
  )
}
