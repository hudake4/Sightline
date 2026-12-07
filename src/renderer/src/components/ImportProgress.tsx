import { useEffect, useRef, useState } from 'react'
import type { ImportEvent } from '../../../shared/import'
import { describeImport, foldImportEvent, type ImportView } from '../lib/importProgress'
import './import-progress.css'

/** The panel is held back this long, so a file that opens at once never flashes a progress bar. */
const SHOW_AFTER_MS = 400

export interface ImportState {
  /** What to show, or null while nothing is loading (or it has not taken long enough to be worth showing). */
  view: ImportView | null
  canceling: boolean
  cancel: () => void
}

/**
 * Follows the main process's import-progress events while `busy`. Focus: whatever had it when loading started (the
 * Open data button, which is disabled meanwhile) gets it back when loading ends, unless the user moved on by then.
 */
export function useImportProgress(busy: boolean): ImportState {
  const [event, setEvent] = useState<ImportEvent | null>(null)
  const [canceling, setCanceling] = useState(false)
  const [due, setDue] = useState(false)
  const latest = useRef<ImportEvent | null>(null)
  const opener = useRef<Element | null>(null)
  const wasBusy = useRef(false)
  const shownEver = useRef(false)
  // Read while rendering, before the button that was clicked is disabled and the browser drops focus.
  if (busy && !wasBusy.current) opener.current = document.activeElement
  wasBusy.current = busy

  useEffect(
    () =>
      window.sightline.onImportProgress((e) => {
        latest.current = e
        setEvent((prev) => foldImportEvent(prev, e))
      }),
    []
  )

  useEffect(() => {
    if (!busy) {
      shownEver.current = false
      latest.current = null
      setEvent(null)
      setCanceling(false)
      setDue(false)
      return
    }
    // Loading has ended when `busy` goes back to false; the opener gets focus unless the user is somewhere else already.
    return () => {
      const here = document.activeElement
      if (here && here !== document.body && !(here instanceof HTMLElement && here.closest('.import-progress'))) return
      // Something real had focus when loading started: give it back. Otherwise (a drop, the launch restore) leave focus
      // alone, unless the panel was on screen and its Cancel button had it: that button is gone now, so use Open data.
      const had = opener.current instanceof HTMLElement && opener.current !== document.body && opener.current.isConnected ? opener.current : null
      ;(had ?? (shownEver.current ? document.getElementById('open-data') : null))?.focus()
    }
  }, [busy])

  useEffect(() => {
    if (due) shownEver.current = true
  }, [due])

  const started = event !== null
  useEffect(() => {
    if (!started) return
    const timer = setTimeout(() => setDue(true), SHOW_AFTER_MS)
    return () => clearTimeout(timer)
  }, [started])

  return {
    view: busy && due ? describeImport(event, canceling) : null,
    canceling,
    cancel: () => {
      if (latest.current === null) return
      setCanceling(true)
      window.sightline.cancelImport(latest.current.op)
    }
  }
}

/**
 * Progress of the files being loaded, with Cancel. A progressbar without a value is what assistive technology calls
 * "busy, amount unknown": used while DuckDB cannot say how far along it is. The sr-only status region announces the
 * file and phase, not every tick.
 */
export function ImportProgress({ state }: { state: ImportState }): React.JSX.Element {
  const { view, canceling, cancel } = state
  const cancelButton = useRef<HTMLButtonElement>(null)
  const shown = view !== null
  useEffect(() => {
    // The button that started loading is disabled now, so keyboard focus would be lost: move it to Cancel.
    const here = document.activeElement
    if (shown && (!here || here === document.body || (here instanceof HTMLButtonElement && here.disabled))) cancelButton.current?.focus()
  }, [shown])
  return (
    <>
      <div className="sr-only" role="status" aria-live="polite">
        {view ? view.spoken : ''}
      </div>
      {view && (
        <div className="import-progress" role="group" aria-labelledby="import-title">
          <div id="import-title" className="import-title" title={view.title}>
            {view.title}
          </div>
          <div
            className={`import-bar${view.indeterminate ? ' indeterminate' : ''}`}
            role="progressbar"
            aria-labelledby="import-title"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={view.percent ?? undefined}
            aria-valuetext={view.spoken}
          >
            <div className="import-fill" style={view.percent === null ? undefined : { width: `${view.percent}%` }} />
          </div>
          <div className="import-detail muted small-text" aria-hidden>
            {view.detail}
          </div>
          <button ref={cancelButton} className="btn small" onClick={cancel} disabled={canceling}>
            {canceling ? 'Canceling…' : 'Cancel'}
          </button>
        </div>
      )}
    </>
  )
}
