import { sourceLabel } from '../../../shared/join'
import { isDbSource, isFileSource, isUrlSource } from '../../../shared/workspace'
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
  /** For a web address that could not be downloaded. */
  onRetry: (u: Unresolved) => void
  /** For a table of a database (#64): opens the connection dialog, with the saved details filled in, to enter the password again. */
  onConnect: (u: Unresolved) => void
  onDismiss: (u: Unresolved) => void
}

/** Datasets the workspace refers to that could not be loaded. Skipping them leaves the rest of the workspace usable. */
export function MissingFiles({ items, busy, onLocate, onRetry, onConnect, onDismiss }: MissingProps): React.JSX.Element | null {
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
          // A web address has no file to browse for: it can only be downloaded again.
          const canRetry = u.status !== 'unsupported' && isUrlSource(u.entry.source)
          // A table of a database needs the password again (it is never saved): connect, and the workspace's chart and pins come back.
          const canConnect = u.status !== 'unsupported' && isDbSource(u.entry.source)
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
                {canRetry && (
                  <button className="btn small" onClick={() => onRetry(u)} disabled={busy}>
                    Try again
                  </button>
                )}
                {canConnect && (
                  <button className="btn small" onClick={() => onConnect(u)} disabled={busy}>
                    Connect…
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
