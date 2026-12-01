import { useState } from 'react'
import type { DatasetInfo } from '../../../shared/types'
import { pinMatches, pinSource, type Pin } from '../lib/state'
import { describeFilter } from './FilterBar'
import { ChartView } from './ChartView'

interface Props {
  pins: Pin[]
  datasets: DatasetInfo[]
  onRename: (id: string, title: string) => void
  onRemove: (id: string) => void
  onOpenFiles: () => void
}

export function DashboardView({ pins, datasets, onRename, onRemove, onOpenFiles }: Props): React.JSX.Element {
  const [status, setStatus] = useState<string | null>(null)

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
        <p>Build a chart in Explore and choose “Pin to dashboard” to collect it here. Pinned charts are remembered between sessions.</p>
      </div>
    )
  }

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
      <div className="dash-grid">
        {pins.map((pin) => {
          const ds = datasets.find((d) => pinMatches(pin, d))
          return (
            <section className="chart-card dash-card" key={pin.id}>
              <header>
                <input className="title-input" value={pin.title} aria-label="Chart title" onChange={(e) => onRename(pin.id, e.target.value)} />
                <button className="btn small ghost no-print" onClick={() => onRemove(pin.id)} aria-label={`Remove ${pin.title}`}>
                  Remove
                </button>
              </header>
              {pin.spec.filters.length > 0 && <p className="muted small-text">Filtered: {pin.spec.filters.map(describeFilter).join(' · ')}</p>}
              {ds ? (
                <ChartView spec={{ ...pin.spec, datasetId: ds.id }} dataset={ds} />
              ) : (
                <div className="chart-wrap">
                  <div className="chart-msg">
                    <span>
                      Open <b>{pinSource(pin)}</b> to show this chart.
                      <br />
                      <button className="btn small" onClick={onOpenFiles}>
                        Open files…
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
