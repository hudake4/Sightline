import { useId, useState } from 'react'
import type { SheetChoice, SheetInfo, WorkbookInfo } from '../../../shared/types'
import { useDialog } from '../lib/a11y'
import { BUSY_NOTICE } from '../lib/importGuard'
import './sheet-picker.css'

interface Props {
  workbook: WorkbookInfo
  /** Another import is running: opening these sheets has to wait (importGuard.ts). */
  busy?: boolean
  onImport: (choices: SheetChoice[]) => void
  onCancel: () => void
}

export function SheetPicker({ workbook, busy = false, onImport, onCancel }: Props): React.JSX.Element {
  // Hidden sheets are usually scratch space, so they start unticked; empty sheets cannot be ticked.
  const [selected, setSelected] = useState<Set<string>>(
    () => new Set(workbook.sheets.filter((s) => s.rowCount > 0 && !s.hidden).map((s) => s.name))
  )
  const [headers, setHeaders] = useState<Record<string, number>>({})
  // Cancelling only drops the choice of sheets; nothing has been opened yet, so Escape is safe.
  const dialog = useDialog(onCancel)
  const titleId = useId()
  const busyId = useId()
  const headerOf = (s: SheetInfo): number => headers[s.name] ?? s.headerRow

  const toggle = (name: string): void =>
    setSelected((prev) => {
      const next = new Set(prev)
      if (!next.delete(name)) next.add(name)
      return next
    })

  const confirm = (): void =>
    onImport(
      workbook.sheets
        .filter((s) => selected.has(s.name))
        .map((s) => ({ name: s.name, ...(headers[s.name] !== undefined ? { headerRow: headers[s.name] } : {}) }))
    )

  return (
    <div className="modal-backdrop" role="presentation">
      <div ref={dialog} className="modal sheet-picker" role="dialog" aria-modal="true" aria-labelledby={titleId} tabIndex={-1}>
        <h2 id={titleId}>{workbook.name}</h2>
        <p className="muted">This workbook has {workbook.sheets.length} sheets. Each sheet you pick opens as its own dataset.</p>
        <ul className="sheet-list">
          {workbook.sheets.map((s) => {
            const empty = s.rowCount === 0
            return (
              <li key={s.name} className={empty ? 'empty' : ''}>
                <label className="sheet-head">
                  <input type="checkbox" checked={selected.has(s.name)} disabled={empty} onChange={() => toggle(s.name)} />
                  <b>{s.name}</b>
                  {s.hidden && <span className="tag">hidden</span>}
                  <span className="muted small-text">
                    {empty ? 'empty' : `${s.rowCount.toLocaleString()} rows · ${s.columnCount} columns`}
                  </span>
                </label>
                {!empty && selected.has(s.name) && (
                  <div className="sheet-body">
                    <label className="header-row small-text">
                      Header row
                      <input
                        type="number"
                        min={1}
                        value={headerOf(s)}
                        onChange={(e) => {
                          const n = Math.floor(Number(e.target.value))
                          if (n >= 1) setHeaders((h) => ({ ...h, [s.name]: n }))
                        }}
                      />
                      <span className="muted">Rows above it are skipped. Click a row below to use it.</span>
                    </label>
                    <div className="sheet-preview">
                      <table>
                        <tbody>
                          {s.preview.map((r) => (
                            <tr key={r.row} className={r.row === headerOf(s) ? 'is-header' : r.row < headerOf(s) ? 'is-skipped' : ''} onClick={() => setHeaders((h) => ({ ...h, [s.name]: r.row }))}>
                              <th>{r.row}</th>
                              {r.cells.map((c, i) => (
                                <td key={i}>{c}</td>
                              ))}
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                    {s.warnings.map((w) => (
                      <p key={w} className="sheet-warning small-text">
                        {w}
                      </p>
                    ))}
                  </div>
                )}
              </li>
            )
          })}
        </ul>
        {busy && (
          <p id={busyId} className="sheet-warning small-text" role="status">
            {BUSY_NOTICE}
          </p>
        )}
        <div className="modal-actions">
          <button className="btn" onClick={onCancel}>
            Cancel
          </button>
          <button className="btn primary" disabled={selected.size === 0 || busy} aria-describedby={busy ? busyId : undefined} onClick={confirm}>
            Open {selected.size} sheet{selected.size === 1 ? '' : 's'}
          </button>
        </div>
      </div>
    </div>
  )
}
