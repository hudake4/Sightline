interface Props {
  canUndo: boolean
  canRedo: boolean
  /** What the next undo or redo does, for example "Change chart type". */
  undoLabel?: string
  redoLabel?: string
  /** An import, refresh or workspace open is running: undo is paused (the loader writes back state it read earlier). */
  busy: boolean
  onUndo: () => void
  onRedo: () => void
}

const BUSY = 'Undo is unavailable while data is loading'

function Icon({ children }: { children: React.ReactNode }): React.JSX.Element {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      {children}
    </svg>
  )
}

/**
 * Undo and redo buttons, next to (not inside) the tab list. They use aria-disabled rather than disabled so that keyboard focus
 * is not lost when the last step is undone and the button greys out (same reasoning as the sidebar's Refresh button).
 */
export function HistoryButtons({ canUndo, canRedo, undoLabel, redoLabel, busy, onUndo, onRedo }: Props): React.JSX.Element {
  const undoOff = !canUndo || busy
  const redoOff = !canRedo || busy
  return (
    <div className="history-buttons" role="toolbar" aria-label="Undo history">
      <button
        type="button"
        className="btn small ghost history-btn"
        id="undo-button"
        aria-label={canUndo && undoLabel ? `Undo ${undoLabel}` : 'Undo'}
        title={busy ? BUSY : canUndo ? `Undo${undoLabel ? ` ${undoLabel}` : ''} (Ctrl+Z)` : 'Nothing to undo'}
        aria-disabled={undoOff}
        onClick={() => {
          if (!undoOff) onUndo()
        }}
      >
        <Icon>
          <path d="M9 14 4 9l5-5" />
          <path d="M4 9h10.5a5.5 5.5 0 0 1 0 11H11" />
        </Icon>
      </button>
      <button
        type="button"
        className="btn small ghost history-btn"
        id="redo-button"
        aria-label={canRedo && redoLabel ? `Redo ${redoLabel}` : 'Redo'}
        title={busy ? 'Redo is unavailable while data is loading' : canRedo ? `Redo${redoLabel ? ` ${redoLabel}` : ''} (Ctrl+Shift+Z)` : 'Nothing to redo'}
        aria-disabled={redoOff}
        onClick={() => {
          if (!redoOff) onRedo()
        }}
      >
        <Icon>
          <path d="m15 14 5-5-5-5" />
          <path d="M20 9H9.5a5.5 5.5 0 0 0 0 11H13" />
        </Icon>
      </button>
    </div>
  )
}
