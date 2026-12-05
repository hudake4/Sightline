import { useCallback, useEffect, useRef, useState } from 'react'
import type { ExportResult } from '../../../shared/types'
import './export.css'

export interface ExportStatus {
  tone: 'ok' | 'warn' | 'error'
  text: string
  /** Things to know about the file: rows left out, cells shortened. */
  notes: string[]
}

const cleanError = (e: unknown): string => (e instanceof Error ? e.message : String(e)).replace(/^Error invoking remote method '[^']+': (Error: )?/, '')

/**
 * Runs exports one at a time and keeps what to tell the user: the save dialog was closed (nothing to say), the file was
 * saved (where, how many rows, anything left out) or it failed.
 */
export function useExport(): { busy: boolean; status: ExportStatus | null; run: (job: () => Promise<ExportResult>) => Promise<void>; dismiss: () => void } {
  const [busy, setBusy] = useState(false)
  const [status, setStatus] = useState<ExportStatus | null>(null)
  const run = useCallback(async (job: () => Promise<ExportResult>) => {
    setBusy(true)
    setStatus(null)
    try {
      const r = await job()
      if (r.status === 'saved') {
        setStatus({ tone: r.notes.length > 0 ? 'warn' : 'ok', text: `Saved ${r.rows.toLocaleString('en-US')} row${r.rows === 1 ? '' : 's'} to ${r.file}`, notes: r.notes })
      } else if (r.status === 'failed') setStatus({ tone: 'error', text: `Export failed: ${r.error}`, notes: [] })
    } catch (e) {
      setStatus({ tone: 'error', text: `Export failed: ${cleanError(e)}`, notes: [] })
    } finally {
      setBusy(false)
    }
  }, [])
  const dismiss = useCallback(() => setStatus(null), [])
  return { busy, status, run, dismiss }
}

export function ExportNotice({ status, onDismiss }: { status: ExportStatus | null; onDismiss: () => void }): React.JSX.Element | null {
  if (!status) return null
  return (
    <div className={`notice export-notice ${status.tone === 'ok' ? 'info' : status.tone === 'warn' ? 'warn' : 'error'}`} role={status.tone === 'error' ? 'alert' : 'status'}>
      <div>
        <div>{status.text}</div>
        {status.notes.map((n) => (
          <div key={n}>{n}</div>
        ))}
      </div>
      <button className="link" onClick={onDismiss}>
        Dismiss
      </button>
    </div>
  )
}

export interface ExportItem {
  label: string
  hint?: string
  disabled?: boolean
  onSelect: () => void
}

/** A button that opens a short list of export choices. */
export function ExportMenu({ items, busy, label = 'Export' }: { items: ExportItem[]; busy: boolean; label?: string }): React.JSX.Element {
  const [open, setOpen] = useState(false)
  const root = useRef<HTMLDivElement>(null)
  const button = useRef<HTMLButtonElement>(null)

  useEffect(() => {
    if (!open) return
    const away = (e: MouseEvent): void => {
      if (root.current && !root.current.contains(e.target as Node)) setOpen(false)
    }
    const key = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') {
        setOpen(false)
        button.current?.focus()
      }
    }
    document.addEventListener('mousedown', away)
    document.addEventListener('keydown', key)
    return () => {
      document.removeEventListener('mousedown', away)
      document.removeEventListener('keydown', key)
    }
  }, [open])

  return (
    <div className="export-menu" ref={root}>
      <button ref={button} className="btn small" aria-haspopup="menu" aria-expanded={open} disabled={busy} onClick={() => setOpen((o) => !o)}>
        {busy ? 'Exporting…' : `${label} ▾`}
      </button>
      {open && (
        <div className="export-list" role="menu">
          {items.map((it) => (
            <button
              key={it.label}
              role="menuitem"
              className="export-item"
              disabled={it.disabled}
              onClick={() => {
                setOpen(false)
                it.onSelect()
              }}
            >
              <span>{it.label}</span>
              {it.hint && <span className="muted small-text">{it.hint}</span>}
            </button>
          ))}
        </div>
      )}
    </div>
  )
}
