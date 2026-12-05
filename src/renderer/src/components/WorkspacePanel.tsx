import { sourceLabel } from '../../../shared/join'
import { isFileSource } from '../../../shared/workspace'
import { refOf, type Unresolved } from '../lib/workspaceState'

interface BarProps {
  /** Workspace file name, or null while the workspace has never been saved. */
  name: string | null
  dirty: boolean
  busy: boolean
  onOpen: () => void
  onSave: () => void
  onSaveAs: () => void
}

export function WorkspaceBar({ name, dirty, busy, onOpen, onSave, onSaveAs }: BarProps): React.JSX.Element {
  return (
    <div className="ws-bar">
      <div className="ws-name" title={name ?? 'Not saved yet'}>
        <span>{name ?? 'Untitled workspace'}</span>
        {dirty && <span className="ws-dirty" role="img" title="Unsaved changes" aria-label="Unsaved changes" />}
      </div>
      <div className="ws-buttons">
        <button className="btn small" onClick={onOpen} disabled={busy} title="Open a saved workspace (Ctrl+Shift+O)">
          Open
        </button>
        <button className="btn small" onClick={onSave} disabled={busy} title="Save workspace (Ctrl+S)">
          Save
        </button>
        <button className="btn small ghost" onClick={onSaveAs} disabled={busy} title="Save a copy (Ctrl+Shift+S)">
          Save as…
        </button>
      </div>
    </div>
  )
}

interface MissingProps {
  items: Unresolved[]
  busy: boolean
  onLocate: (u: Unresolved) => void
  onDismiss: (u: Unresolved) => void
}

/** Datasets the workspace refers to that could not be loaded. Skipping them leaves the rest of the workspace usable. */
export function MissingFiles({ items, busy, onLocate, onDismiss }: MissingProps): React.JSX.Element | null {
  const shown = items.filter((u) => !u.skipped)
  if (shown.length === 0) return null
  return (
    <>
      <h3 className="side-title">Not loaded</h3>
      <ul className="missing-list">
        {shown.map((u) => {
          const ref = refOf(u.entry)
          const label = sourceLabel(ref) || ref
          // A join is rebuilt from the files it reads (open them, then use Re-create join); there is nothing to browse for.
          const canLocate = u.status !== 'unsupported' && isFileSource(u.entry.source)
          return (
            <li key={u.entry.id}>
              <div className="ds-name" title={ref}>
                {label}
              </div>
              <div className="muted small-text">{u.message ?? 'File not found'}</div>
              <div className="ws-buttons">
                {canLocate && (
                  <button className="btn small" onClick={() => onLocate(u)} disabled={busy}>
                    Locate…
                  </button>
                )}
                <button className="btn small ghost" onClick={() => onDismiss(u)} title="Leave it out for now; it stays in the workspace">
                  Skip
                </button>
              </div>
            </li>
          )
        })}
      </ul>
    </>
  )
}
