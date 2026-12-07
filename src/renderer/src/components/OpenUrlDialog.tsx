import { useEffect, useId, useRef, useState } from 'react'
import type { ImportEvent } from '../../../shared/import'
import { DOWNLOAD_TIMEOUT_MS, MAX_DOWNLOAD_BYTES, formatBytes } from '../../../shared/importUrl'
import type { OpenResult } from '../../../shared/types'
import { useDialog } from '../lib/a11y'
import { BUSY_NOTICE } from '../lib/importGuard'
import { describeImport, foldImportEvent } from '../lib/importProgress'
import './open-url.css'

interface Props {
  onClose: () => void
  /** The dataset was downloaded and imported. */
  onOpened: (res: OpenResult) => void
  /** Another import is running: this one has to wait (importGuard.ts). */
  blocked?: boolean
  /** Tells the window while a download is running, so it does not start a second import beside it. */
  onWorking?: (working: boolean) => void
}

const cleanError = (e: unknown): string => (e instanceof Error ? e.message : String(e)).replace(/^Error invoking remote method '[^']+': (Error: )?/, '')

/**
 * "Open from URL": one address, checked and downloaded by the main process (openUrl.ts). The dialog stays open while the
 * file downloads, showing progress with a Cancel; a problem is shown here so the address can be fixed and tried again.
 * Escape closes the dialog, or cancels the download while one is running.
 */
export function OpenUrlDialog({ onClose, onOpened, blocked = false, onWorking }: Props): React.JSX.Element {
  const [text, setText] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [note, setNote] = useState<string | null>(null)
  const [working, setWorking] = useState(false)
  const [canceling, setCanceling] = useState(false)
  const [event, setEvent] = useState<ImportEvent | null>(null)
  const latest = useRef<ImportEvent | null>(null)
  const cancelWanted = useRef(false)
  const cancelButton = useRef<HTMLButtonElement>(null)
  const input = useRef<HTMLInputElement>(null)
  const titleId = useId()
  const inputId = useId()
  const hintId = useId()
  const errorId = useId()

  const cancel = (): void => {
    cancelWanted.current = true
    setCanceling(true)
    if (latest.current) window.sightline.cancelImport(latest.current.op)
  }
  const dialog = useDialog<HTMLDivElement>(() => (working ? cancel() : onClose()))

  // Progress of the download and of the import that follows it. A cancel asked for before the first event goes out with it.
  useEffect(() => {
    if (!working) return
    return window.sightline.onImportProgress((e) => {
      latest.current = e
      setEvent((prev) => foldImportEvent(prev, e))
      if (cancelWanted.current) window.sightline.cancelImport(e.op)
    })
  }, [working])

  // The Open button is disabled while working, which would drop keyboard focus: put it on Cancel (and back on the address afterwards).
  useEffect(() => {
    if (working) cancelButton.current?.focus()
    else if (document.activeElement === document.body || dialog.current?.contains(document.activeElement) !== true) input.current?.focus()
  }, [working, dialog])

  const tellWorking = useRef(onWorking)
  tellWorking.current = onWorking
  useEffect(() => {
    tellWorking.current?.(working)
    return () => tellWorking.current?.(false)
  }, [working])

  const submit = async (): Promise<void> => {
    if (working) return
    if (blocked) {
      setError(BUSY_NOTICE)
      return
    }
    if (!text.trim()) {
      setError('Enter a web address, for example https://example.com/data.csv.')
      input.current?.focus()
      return
    }
    setError(null)
    setNote(null)
    setEvent(null)
    latest.current = null
    cancelWanted.current = false
    setCanceling(false)
    setWorking(true)
    try {
      // The main process checks the address (https only, no credentials, type) before it connects to anything.
      const res = await window.sightline.openUrl(text)
      if (res.datasets.length > 0) return onOpened(res)
      if (res.canceled) setNote('Canceled. Nothing was added.')
      else setError(res.errors.join(' ') || 'The file could not be opened.')
    } catch (e) {
      setError(cleanError(e))
    }
    setWorking(false)
  }

  const view = working ? describeImport(event, canceling) : null

  return (
    <div className="modal-backdrop" role="presentation">
      <div ref={dialog} className="modal open-url" role="dialog" aria-modal="true" aria-labelledby={titleId} tabIndex={-1}>
        <h2 id={titleId}>Open from URL</h2>
        <form
          className="url-form"
          noValidate
          onSubmit={(e) => {
            e.preventDefault()
            void submit()
          }}
        >
        <label className="field-label" htmlFor={inputId}>
          Web address of a CSV, TSV, Parquet or JSON file
        </label>
        <input
          ref={input}
          id={inputId}
          className="url-input"
          type="text"
          inputMode="url"
          autoComplete="off"
          autoCapitalize="off"
          spellCheck={false}
          autoFocus
          placeholder="https://example.com/data.csv"
          value={text}
          readOnly={working}
          aria-invalid={error ? true : undefined}
          aria-describedby={`${hintId}${error ? ` ${errorId}` : ''}`}
          onChange={(e) => {
            setText(e.target.value)
            setError(null)
            setNote(null)
          }}
        />
        <p id={hintId} className="muted small-text">
          Only https:// addresses on the public internet work, and the file must be public: Sightline sends no cookies or passwords. Addresses on this
          computer or a private network (localhost, 127.x, 10.x, 172.16-31.x, 192.168.x, 169.254.x, internal names) are refused, also when a name points there. Up to{' '}
          {formatBytes(MAX_DOWNLOAD_BYTES)}; a server that does not answer for {DOWNLOAD_TIMEOUT_MS / 1000} seconds is given up on.
        </p>
        <p className="url-note small-text">
          The address is saved as you type it when you save the workspace. If it contains a secret (a token or key after a <b>?</b>), so will the workspace file.
        </p>

        {error && (
          <div id={errorId} className="url-error" role="alert">
            {error}
          </div>
        )}
        {note && !error && (
          <div className="url-info small-text" role="status">
            {note}
          </div>
        )}
        <div className="sr-only" role="status" aria-live="polite">
          {view ? view.spoken : ''}
        </div>
        {view && (
          <div className="url-progress" role="group" aria-labelledby="url-progress-title">
            <div id="url-progress-title" className="import-title" title={view.title}>
              {view.title}
            </div>
            <div
              className={`import-bar${view.indeterminate ? ' indeterminate' : ''}`}
              role="progressbar"
              aria-labelledby="url-progress-title"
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
          </div>
        )}
        {working && !view && (
          <div className="muted small-text" aria-hidden>
            Checking the address…
          </div>
        )}

        <div className="modal-actions">
          {working ? (
            <button key="cancel" ref={cancelButton} type="button" className="btn" onClick={cancel} disabled={canceling}>
              {canceling ? 'Canceling…' : 'Cancel download'}
            </button>
          ) : (
            <button key="close" type="button" className="btn" onClick={onClose}>
              Close
            </button>
          )}
          <button type="submit" className="btn primary" disabled={working}>
            {working ? 'Opening…' : 'Open'}
          </button>
        </div>
        </form>
      </div>
    </div>
  )
}
