import { useEffect, useMemo, useState } from 'react'
import type { DatasetInfo, Insight, InsightCategory, InsightReport, InsightSeverity } from '../../../shared/types'

const SEVERITY: Record<InsightSeverity, { label: string; icon: string }> = {
  warning: { label: 'Needs attention', icon: '▲' },
  notable: { label: 'Notable', icon: '●' },
  info: { label: 'For context', icon: '○' }
}

const CATEGORY: Record<InsightCategory, string> = {
  quality: 'Data quality',
  correlation: 'Relationship',
  outlier: 'Outliers',
  trend: 'Trend',
  distribution: 'Distribution',
  segment: 'Group difference'
}

const SEVERITIES: InsightSeverity[] = ['warning', 'notable', 'info']

export function InsightsView({ dataset, onOpen }: { dataset: DatasetInfo; onOpen: (chart: NonNullable<Insight['chart']>) => void }): React.JSX.Element {
  const [report, setReport] = useState<InsightReport | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [severity, setSeverity] = useState<InsightSeverity | 'all'>('all')
  const [category, setCategory] = useState<InsightCategory | 'all'>('all')
  const [expanded, setExpanded] = useState<Record<string, boolean>>({})

  useEffect(() => {
    let cancelled = false
    setReport(null)
    setError(null)
    setSeverity('all')
    setCategory('all')
    setExpanded({})
    window.sightline
      .insights(dataset.id)
      .then((r) => !cancelled && setReport(r))
      .catch((e: unknown) => !cancelled && setError(e instanceof Error ? e.message : String(e)))
    return () => {
      cancelled = true
    }
  }, [dataset.id])

  const categories = useMemo(() => [...new Set((report?.insights ?? []).map((i) => i.category))], [report])
  const shown = useMemo(
    () => (report?.insights ?? []).filter((i) => (severity === 'all' || i.severity === severity) && (category === 'all' || i.category === category)),
    [report, severity, category]
  )

  if (error) return <div className="notice error" role="alert">{error}</div>
  if (!report) return <div className="muted pad" role="status">Looking for patterns in {dataset.name}…</div>

  const notes = report.notes.length > 0 && (
    <details className="insight-notes">
      <summary>About this analysis ({report.notes.length} note{report.notes.length === 1 ? '' : 's'})</summary>
      <ul>
        {report.notes.map((n, k) => (
          <li key={k}>{n}</li>
        ))}
      </ul>
    </details>
  )

  if (report.insights.length === 0) {
    return (
      <div className="insights">
        <p className="muted">
          Nothing stands out in {report.rows.toLocaleString('en-US')} rows: no quality problems, strong relationships, group differences or trends were found.
        </p>
        {notes}
      </div>
    )
  }

  const count = (s: InsightSeverity): number => report.insights.filter((i) => i.severity === s).length
  const isOpen = (i: Insight): boolean => expanded[i.id] ?? i.severity !== 'info'
  const setAll = (open: boolean): void => setExpanded(Object.fromEntries(shown.map((i) => [i.id, open])))

  return (
    <div className="insights">
      <p className="muted">
        {report.insights.length} finding{report.insights.length === 1 ? '' : 's'} from {report.rows.toLocaleString('en-US')} rows and {report.columns} fields: data quality, outliers, relationships, group differences and trends over time. These are leads to investigate, not conclusions.
      </p>

      <div className="insight-filters">
        <div className="segmented" role="group" aria-label="Filter by importance">
          <button className={severity === 'all' ? 'active' : ''} aria-pressed={severity === 'all'} onClick={() => setSeverity('all')}>
            All {report.insights.length}
          </button>
          {SEVERITIES.filter((s) => count(s) > 0).map((s) => (
            <button key={s} className={severity === s ? 'active' : ''} aria-pressed={severity === s} onClick={() => setSeverity(s)} title={SEVERITY[s].label}>
              <span aria-hidden>{SEVERITY[s].icon}</span> {SEVERITY[s].label} {count(s)}
            </button>
          ))}
        </div>
        {categories.length > 1 && (
          <select value={category} onChange={(e) => setCategory(e.target.value as InsightCategory | 'all')} aria-label="Filter by type">
            <option value="all">All types</option>
            {categories.map((c) => (
              <option key={c} value={c}>
                {CATEGORY[c]}
              </option>
            ))}
          </select>
        )}
        <span className="spacer" />
        <button className="btn small ghost" onClick={() => setAll(true)}>
          Expand all
        </button>
        <button className="btn small ghost" onClick={() => setAll(false)}>
          Collapse all
        </button>
      </div>

      {shown.length === 0 && <p className="muted">No findings match these filters.</p>}
      <ul>
        {shown.map((i) => {
          const open = isOpen(i)
          const hasMore = Boolean(i.facts?.length || i.examples?.length || i.advice)
          return (
            <li key={i.id} className={`insight ${i.severity}`}>
              <span className="sev" title={SEVERITY[i.severity].label}>
                <span aria-hidden>{SEVERITY[i.severity].icon}</span> {SEVERITY[i.severity].label}
              </span>
              <div className="body">
                <div className="cat">
                  {CATEGORY[i.category]}
                  {i.columns?.map((c) => (
                    <span key={c} className="tag">
                      {c}
                    </span>
                  ))}
                </div>
                <h3>{i.title}</h3>
                <p>{i.detail}</p>
                {open && (
                  <>
                    {i.facts && i.facts.length > 0 && (
                      <dl className="facts">
                        {i.facts.map((f) => (
                          <div key={f.label}>
                            <dt>{f.label}</dt>
                            <dd>{f.value}</dd>
                          </div>
                        ))}
                      </dl>
                    )}
                    {i.examples && i.examples.length > 0 && (
                      <div className="examples">
                        <span className="label">Examples</span>
                        <ul>
                          {i.examples.map((e, k) => (
                            <li key={k}>{e}</li>
                          ))}
                        </ul>
                      </div>
                    )}
                    {i.advice && (
                      <p className="advice">
                        <strong>What to do</strong> {i.advice}
                      </p>
                    )}
                  </>
                )}
                {hasMore && (
                  <button className="btn small ghost toggle" aria-expanded={open} onClick={() => setExpanded((x) => ({ ...x, [i.id]: !open }))}>
                    {open ? 'Hide details' : 'Show details'}
                  </button>
                )}
              </div>
              {i.chart && (
                <button className="btn small" onClick={() => onOpen(i.chart!)}>
                  Open chart
                </button>
              )}
            </li>
          )
        })}
      </ul>
      {notes}
      <p className="muted small">Analysed in {report.ms < 1000 ? `${report.ms} ms` : `${(report.ms / 1000).toFixed(1)} s`}.</p>
    </div>
  )
}
