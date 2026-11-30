import { useState } from 'react'
import type { DatasetInfo } from '../../../shared/types'
import { pinMatches, pinSource, type Pin } from '../lib/state'
import { addFilters, mergeFilters, pickFilters, sharedKey, withFilters, type SharedFilters } from '../lib/sharedFilters'
import { describeFilter, FilterBar } from './FilterBar'
import { ChartView } from './ChartView'

interface Props {
  pins: Pin[]
  datasets: DatasetInfo[]
  onRename: (id: string, title: string) => void
  onRemove: (id: string) => void
  onPatch: (id: string, patch: Partial<Pin>) => void
  sharedFilters: SharedFilters
  onSharedFilters: (filters: SharedFilters) => void
  onOpenFiles: () => void
}

export function DashboardView({ pins, datasets, onRename, onRemove, onPatch, sharedFilters, onSharedFilters, onOpenFiles }: Props): React.JSX.Element {
  const [status, setStatus] = useState<string | null>(null)
  const [cross, setCross] = useState(false)

  const exportPdf = async (): Promise<void> => {
    try {
      const path = await window.sightline.exportPdf('Sightline dashboard.pdf')
      if (path) setStatus(`Saved ${path}`)
    } catch (e) {
      setStatus(e instanceof Error ? e.message : String(e))
    }
  }

  if (pins.length === 0) {
    return (
      <div className="empty-state inline">
        <h2>Your dashboard is empty</h2>
        <p>Build a chart in Explore and choose â€œPin to dashboardâ€ to collect it here. Pinned charts are remembered between sessions.</p>
      </div>
    )
  }

  // One shared filter bar per open file (or worksheet) that has pins; filters follow the source, like pins do.
  const files = datasets.filter((d, i) => pins.some((p) => pinMatches(p, d)) && datasets.findIndex((x) => sharedKey(x) === sharedKey(d)) === i)
  const active = files.filter((d) => (sharedFilters[sharedKey(d)] ?? []).length > 0)

  return (
    <div className="dashboard">
      <div className="dash-bar no-print">
        <span className="muted">{pins.length} chart{pins.length === 1 ? '' : 's'}</span>
        <div className="spacer" />
        {status && <span className="muted small-text">{status}</span>}
        <button className="btn small primary" onClick={() => void exportPdf()}>
          Export PDF
        </button>
      </div>
      {files.length > 0 && (
        <div className="shared-filters no-print">
          <div className="shared-head">
            <span className="muted small-text">Dashboard filters apply to every chart from the same file.</span>
            <label className="check small-text">
              <input type="checkbox" checked={cross} onChange={(e) => setCross(e.target.checked)} />
              <span>Click a mark to filter other charts</span>
            </label>
          </div>
          {files.map((ds) => (
            <div className="shared-row" key={sharedKey(ds)}>
              {files.length > 1 && <span className="shared-file">{ds.name}</span>}
              <FilterBar dataset={ds} filters={sharedFilters[sharedKey(ds)] ?? []} onChange={(f) => onSharedFilters(withFilters(sharedFilters, sharedKey(ds), f))} />
            </div>
          ))}
        </div>
      )}
      {active.length > 0 && (
        <p className="print-only small-text shared-print">
          Dashboard filters: {active.map((ds) => `${files.length > 1 ? `${ds.name} â€” ` : ''}${(sharedFilters[sharedKey(ds)] ?? []).map(describeFilter).join(' Â· ')}`).join('; ')}
        </p>
      )}
      <div className="dash-grid">
        {pins.map((pin) => {
          const ds = datasets.find((d) => pinMatches(pin, d))
          const shared = ds ? (sharedFilters[sharedKey(ds)] ?? []) : []
          const inherit = pin.inheritFilters !== false
          const merged = ds ? mergeFilters(shared, pin.spec.filters, ds.columns.map((c) => c.name), inherit) : null
          return (
            <section className="chart-card dash-card" key={pin.id}>
              <header>
                <input className="title-input" value={pin.title} aria-label="Chart title" onChange={(e) => onRename(pin.id, e.target.value)} />
                <button className="btn small ghost no-print" onClick={() => onRemove(pin.id)} aria-label={`Remove ${pin.title}`}>
                  Remove
                </button>
              </header>
              {pin.spec.filters.length > 0 && <p className="muted small-text">Filtered: {pin.spec.filters.map(describeFilter).join(' Â· ')}</p>}
              {merged && merged.inherited.length > 0 && (
                <p className="muted small-text inherited">
                  <span className="marker">Dashboard</span> {merged.inherited.map(describeFilter).join(' Â· ')}
                </p>
              )}
              {merged && merged.overridden.length > 0 && (
                <p className="muted small-text">
                  Dashboard filter on {[...new Set(merged.overridden.map((f) => f.field))].join(', ')} overridden by this chartâ€™s own filter
                </p>
              )}
              {shared.length > 0 && !inherit && <p className="muted small-text">Dashboard filters are off for this chart</p>}
              {(shared.length > 0 || !inherit) && (
                <label className="check small-text no-print">
                  <input type="checkbox" checked={inherit} onChange={(e) => onPatch(pin.id, { inheritFilters: e.target.checked })} />
                  <span>Use dashboard filters</span>
                </label>
              )}
              {ds && merged ? (
                <ChartView
                  spec={{ ...pin.spec, datasetId: ds.id, filters: merged.effective }}
                  dataset={ds}
                  onPick={
                    cross
                      ? (pick) => {
                          const fresh = pickFilters(pin.spec, ds.columns, pick)
                          if (fresh.length > 0) onSharedFilters(withFilters(sharedFilters, sharedKey(ds), addFilters(shared, fresh)))
                        }
                      : undefined
                  }
                />
              ) : (
                <div className="chart-wrap">
                  <div className="chart-msg">
                    <span>
                      Open <b>{pinSource(pin)}</b> to show this chart.
                      <br />
                      <button className="btn small" onClick={onOpenFiles}>
                        Open filesâ€¦
                      </button>
                    </span>
                  </div>
                </div>
              )}
            </section>
          )
        })}
      </div>
    </div>
  )
}
