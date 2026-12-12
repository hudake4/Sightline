import { useEffect, useState } from 'react'
import { toastDuration } from '../lib/toasts'
import './toasts.css'

interface Props {
  /** The notes to show, oldest first. A note leaves when its time is up or it is dismissed, and `onDismiss` is called with its text. */
  notes: string[]
  onDismiss: (text: string) => void
}

/**
 * Short-lived notes (a refresh summary, "Saved", a warning from an import) as toasts in the corner. Each one times out after
 * about the time it takes to read; hovering or focusing it holds it, and it can always be dismissed with its button.
 * Errors that need action stay as banners (see App.tsx): they are never put here.
 */
export function Toasts({ notes, onDismiss }: Props): React.JSX.Element | null {
  if (notes.length === 0) return null
  return (
    <div className="toasts no-print" role="status" aria-live="polite" aria-label="Notifications">
      {notes.map((n) => (
        <Toast key={n} text={n} onDismiss={() => onDismiss(n)} />
      ))}
      {notes.length > 1 && (
        <button className="btn small toasts-clear" onClick={() => notes.forEach(onDismiss)}>
          Dismiss all
        </button>
      )}
    </div>
  )
}

function Toast({ text, onDismiss }: { text: string; onDismiss: () => void }): React.JSX.Element {
  const [held, setHeld] = useState(false)
  useEffect(() => {
    if (held) return
    const t = setTimeout(onDismiss, toastDuration(text))
    return () => clearTimeout(t)
    // The timer restarts when the toast is let go of, not when the parent re-renders with a new `onDismiss`.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [held, text])
  return (
    // `notice warn` stay on it: the capture scripts under scripts/ read notes from `.notice.warn div`.
    <div
      className="toast notice warn"
      onMouseEnter={() => setHeld(true)}
      onMouseLeave={() => setHeld(false)}
      onFocus={() => setHeld(true)}
      onBlur={() => setHeld(false)}
    >
      <div className="toast-text">{text}</div>
      <button className="toast-close" aria-label="Dismiss notification" title="Dismiss" onClick={onDismiss}>
        <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden>
          <path d="m3 3 6 6M9 3 3 9" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
        </svg>
      </button>
    </div>
  )
}
