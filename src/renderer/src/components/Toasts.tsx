import { useEffect, useState } from 'react'
import { toastDuration } from '../lib/toasts'
import { hasOpenDialog } from '../lib/undoKeys'
import { Icon } from './Icon'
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

/**
 * True while a modal dialog or popover is open anywhere in the window. A toast sits under a dialog's backdrop, so its timer
 * is held until the dialog closes: a note that appears meanwhile (an import warning, say) is still there to be read after.
 */
function useDialogOpen(): boolean {
  const [open, setOpen] = useState(() => hasOpenDialog(document))
  useEffect(() => {
    const check = (): void => setOpen(hasOpenDialog(document))
    check()
    const watch = new MutationObserver(check)
    watch.observe(document.body, { childList: true, subtree: true })
    return () => watch.disconnect()
  }, [])
  return open
}

function Toast({ text, onDismiss }: { text: string; onDismiss: () => void }): React.JSX.Element {
  const [held, setHeld] = useState(false)
  const covered = useDialogOpen()
  useEffect(() => {
    if (held || covered) return
    const t = setTimeout(onDismiss, toastDuration(text))
    return () => clearTimeout(t)
    // The timer restarts when the toast is let go of or uncovered, not when the parent re-renders with a new `onDismiss`.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [held, covered, text])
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
        <Icon name="close" size={12} />
      </button>
    </div>
  )
}
