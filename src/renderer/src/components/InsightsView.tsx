import { useEffect, useState } from 'react'
import type { DatasetInfo, Insight, InsightSeverity } from '../../../shared/types'

const SEVERITY: Record<InsightSeverity, { label: string; icon: string }> = {
  warning: { label: 'Needs attention', icon: '▲' },
  notable: { label: 'Notable', icon: '●' },
  info: { label: 'For context', icon: '○' }
}

const CATEGORY: Record<Insight['category'], string> = {
  quality: 'Data quality',
  correlation: 'Relationship',
  outlier: 'Outliers',
  trend: 'Trend',
  distribution: 'Distribution'
}

export function InsightsView({ dataset, onOpen }: { dataset: DatasetInfo; onOpen: (chart: NonNullable<Insight['chart']>) => void }): React.JSX.Element {
  const [items, setItems] = useState<Insight[] | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let cancelled = false
    setItems(null)
    setError(null)
    window.sightline
      .insights(dataset.id)
      .then((r) => !cancelled && setItems(r))
      .catch((e: unknown) => !cancelled && setError(e instanceof Error ? e.message : String(e)))
    return () => {
      cancelled = true
    }
  }, [dataset.id])

  if (error) return <div className="notice error">{error}</div>
  if (!items) return <div className="muted pad">Looking for patterns in {dataset.name}…</div>
  if (items.length === 0) return <div className="muted pad">Nothing stands out: no quality problems, strong relationships or trends were found.</div>

  return (
    <div className="insights">
      <p className="muted">
        {items.length} finding{items.length === 1 ? '' : 's'} from automatic checks on missing data, duplicates, outliers, correlations and trends over time. These are leads to investigate, not conclusions.
      </p>
      <ul>
        {items.map((i) => (
          <li key={i.id} className={`insight ${i.severity}`}>
            <span className="sev" title={SEVERITY[i.severity].label}>
              <span aria-hidden>{SEVERITY[i.severity].icon}</span> {SEVERITY[i.severity].label}
            </span>
            <div className="body">
              <div className="cat">{CATEGORY[i.category]}</div>
              <h3>{i.title}</h3>
              <p>{i.detail}</p>
            </div>
            {i.chart && (
              <button className="btn small" onClick={() => onOpen(i.chart!)}>
                Open chart
              </button>
            )}
          </li>
        ))}
      </ul>
    </div>
  )
}
