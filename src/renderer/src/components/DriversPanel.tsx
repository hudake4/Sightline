import { useEffect, useState } from 'react'
import type { Agg, ChartSpec, DatasetInfo, DriverResult } from '../../../shared/types'
import { AGG_LABEL, compact, percent } from '../lib/format'
import { isSuperseded, useQueryChannel } from '../lib/queryChannel'

interface Props {
  dataset: DatasetInfo
  spec: ChartSpec
  onSplit: (dimension: string) => void
  onDrill: (dimension: string, value: string) => void
}

const DRIVER_AGGS: Agg[] = ['sum', 'avg', 'median', 'min', 'max']

export function DriversPanel({ dataset, spec, onSplit, onDrill }: Props): React.JSX.Element {
  const numeric = dataset.columns.filter((c) => c.kind === 'numeric')
  const [measure, setMeasure] = useState(spec.y ?? numeric[0]?.name ?? '')
  const [agg, setAgg] = useState<Agg>(DRIVER_AGGS.includes(spec.agg) ? spec.agg : 'sum')
  const [results, setResults] = useState<DriverResult[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [open, setOpen] = useState<string | null>(null)
  const channel = useQueryChannel('drivers')

  // Follow the chart's measure when the user changes it there.
  useEffect(() => {
    if (spec.y) setMeasure(spec.y)
  }, [spec.y])
  useEffect(() => {
    if (DRIVER_AGGS.includes(spec.agg)) setAgg(spec.agg)
  }, [spec.agg])
  // A deleted or retyped calculated field can no longer be the measure.
  useEffect(() => {
    if (measure && !numeric.some((c) => c.name === measure)) setMeasure(numeric[0]?.name ?? '')
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dataset.columns])

  const filterKey = JSON.stringify(spec.filters)
  useEffect(() => {
    if (!measure) return
    let cancelled = false
    setResults(null)
    setError(null)
    window.sightline
      .drivers({ datasetId: dataset.id, measure, agg, filters: spec.filters }, channel)
      .then((r) => !cancelled && (setResults(r), setOpen(r[0]?.dimension ?? null)))
      .catch((e: unknown) => !cancelled && !isSuperseded(e) && setError(e instanceof Error ? e.message : String(e)))
    return () => {
      cancelled = true
      window.sightline.cancelQueries(channel)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dataset.id, dataset.columns, measure, agg, filterKey])

  if (numeric.length === 0) {
    return (
      <aside className="drivers" aria-label="What drives it">
        <h3>What drives it?</h3>
        <p className="muted">This dataset has no numeric field to break down.</p>
      </aside>
    )
  }

  const max = Math.max(0.01, ...(results ?? []).map((r) => r.explained))

  return (
    <aside className="drivers" aria-label="What drives it">
      <h3>What drives it?</h3>
      <p className="muted small-text">
        Ranks each category field by how much of the variation in the measure it explains, within the current filters.
      </p>
      <div className="row-2">
        <label className="field-label">
          Measure
          <select value={measure} onChange={(e) => setMeasure(e.target.value)}>
            {numeric.map((c) => (
              <option key={c.name}>{c.name}</option>
            ))}
          </select>
        </label>
        <label className="field-label">
          Aggregate
          <select value={agg} onChange={(e) => setAgg(e.target.value as Agg)}>
            {DRIVER_AGGS.map((a) => (
              <option key={a} value={a}>
                {AGG_LABEL[a]}
              </option>
            ))}
          </select>
        </label>
      </div>
      {error && (
        <div className="notice error" role="alert">
          {error}
        </div>
      )}
      {!results && !error && (
        <div className="muted pad" role="status">
          Analyzing…
        </div>
      )}
      {results && results.length === 0 && <div className="muted pad">No category fields with 2–60 distinct values.</div>}
      <ul className="driver-list">
        {results?.map((r) => {
          const expanded = open === r.dimension
          return (
            <li key={r.dimension}>
              <button className="driver-head" onClick={() => setOpen(expanded ? null : r.dimension)} aria-expanded={expanded}>
                <span className="driver-name">{r.dimension}</span>
                <span className="driver-pct">{percent(r.explained, r.explained < 0.1 ? 1 : 0)}</span>
                <span className="meter" aria-hidden>
                  <span style={{ width: `${(r.explained / max) * 100}%` }} />
                </span>
              </button>
              {expanded && (
                <div className="driver-body">
                  <table className="mini">
                    <tbody>
                      {r.top.map((t) => (
                        <tr key={t.value}>
                          <td>
                            <button className="link" title={`Filter to ${t.value}`} onClick={() => onDrill(r.dimension, t.value)}>
                              {t.value}
                            </button>
                          </td>
                          <td className="num">{compact(t.measure)}</td>
                          <td className="num muted">{t.share !== null ? percent(t.share) : ''}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                  <div className="driver-actions">
                    <button className="btn small" onClick={() => onSplit(r.dimension)}>
                      Split chart by {r.dimension}
                    </button>
                  </div>
                  <p className="muted small-text">
                    {r.distinct} values · {agg === 'sum' ? 'share of total' : 'share of rows'}
                  </p>
                </div>
              )}
            </li>
          )
        })}
      </ul>
    </aside>
  )
}
