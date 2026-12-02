import { useEffect, useState } from 'react'
import type { DatasetInfo, PreviewRow } from '../../../shared/types'
import { full, kindGlyph } from '../lib/format'

export function DataView({ dataset }: { dataset: DatasetInfo }): React.JSX.Element {
  const [rows, setRows] = useState<PreviewRow[] | null>(null)

  useEffect(() => {
    let cancelled = false
    setRows(null)
    void window.sightline.preview(dataset.id, 200).then((r) => !cancelled && setRows(r))
    return () => {
      cancelled = true
    }
  }, [dataset.id])

  if (!rows) return <div className="muted pad">Loading rows…</div>
  // The numeric codes of text columns are chart helpers, not part of the data.
  const columns = dataset.columns.filter((c) => !c.coded)

  return (
    <div className="data-view">
      <p className="muted small-text">
        Showing the first {rows.length.toLocaleString()} of {dataset.rowCount.toLocaleString()} rows.
      </p>
      <div className="table-scroll">
        <table className="grid">
          <thead>
            <tr>
              <th className="rownum">#</th>
              {columns.map((c) => (
                <th key={c.name} className={c.kind === 'numeric' ? 'num' : ''}>
                  <span className="glyph" aria-hidden>
                    {kindGlyph(c.kind)}
                  </span>{' '}
                  {c.name}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((r, i) => (
              <tr key={i}>
                <td className="rownum">{i + 1}</td>
                {columns.map((c) => {
                  const v = r[c.name]
                  return (
                    <td key={c.name} className={c.kind === 'numeric' ? 'num' : ''}>
                      {v === null ? <span className="null">null</span> : c.kind === 'numeric' ? full(Number(v)) : String(v)}
                    </td>
                  )
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  )
}
