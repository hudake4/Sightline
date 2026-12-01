import { useCallback, useEffect, useState } from 'react'
import type { ChartSpec, DatasetInfo, Insight, OpenResult, SheetChoice, WorkbookInfo } from '../../shared/types'
import { DashboardView } from './components/DashboardView'
import { DataView } from './components/DataView'
import { ExploreView } from './components/ExploreView'
import { InsightsView } from './components/InsightsView'
import { ProfileView } from './components/ProfileView'
import { SheetPicker } from './components/SheetPicker'
import { defaultSpec, loadPins, savePins, type Pin, type Tab } from './lib/state'
import { loadSharedFilters, saveSharedFilters } from './lib/sharedFilterStorage'

const TABS: { id: Tab; label: string }[] = [
  { id: 'data', label: 'Data' },
  { id: 'profile', label: 'Profile' },
  { id: 'explore', label: 'Explore' },
  { id: 'insights', label: 'Insights' },
  { id: 'dashboard', label: 'Dashboard' }
]

// StrictMode runs effects twice in dev; launch files must only open once.
let launched = false

export function App(): React.JSX.Element {
  const [datasets, setDatasets] = useState<DatasetInfo[]>([])
  const [activeId, setActiveId] = useState<string | null>(null)
  const [tab, setTab] = useState<Tab>('explore')
  const [specs, setSpecs] = useState<Record<string, ChartSpec>>({})
  const [pins, setPins] = useState<Pin[]>(loadPins)
  const [sharedFilters, setSharedFilters] = useState(loadSharedFilters)
  const [errors, setErrors] = useState<string[]>([])
  const [notes, setNotes] = useState<string[]>([])
  /** Multi-sheet workbooks waiting for the user to choose sheets; the first one is shown. */
  const [workbooks, setWorkbooks] = useState<WorkbookInfo[]>([])
  const [busy, setBusy] = useState(false)
  const [dragging, setDragging] = useState(false)

  const active = datasets.find((d) => d.id === activeId) ?? null

  useEffect(() => savePins(pins), [pins])
  useEffect(() => saveSharedFilters(sharedFilters), [sharedFilters])

  const receive = useCallback((res: OpenResult) => {
    setErrors(res.errors)
    setNotes(res.datasets.flatMap((d) => (d.warnings ?? []).map((w) => `${d.name}: ${w}`)))
    if (res.workbooks?.length) setWorkbooks((prev) => [...prev, ...res.workbooks!])
    if (res.datasets.length === 0) return
    setDatasets((prev) => [...prev, ...res.datasets])
    setSpecs((prev) => ({ ...prev, ...Object.fromEntries(res.datasets.map((d) => [d.id, defaultSpec(d)])) }))
    setActiveId(res.datasets[res.datasets.length - 1].id)
    setTab('profile')
  }, [])

  const openDialog = useCallback(async () => {
    setBusy(true)
    try {
      receive(await window.sightline.openDialog())
    } finally {
      setBusy(false)
    }
  }, [receive])

  const openPaths = useCallback(
    async (paths: string[]) => {
      if (paths.length === 0) return
      setBusy(true)
      try {
        receive(await window.sightline.openPaths(paths))
      } finally {
        setBusy(false)
      }
    },
    [receive]
  )

  const importSheets = async (book: WorkbookInfo, choices: SheetChoice[]): Promise<void> => {
    setWorkbooks((w) => w.slice(1))
    setBusy(true)
    try {
      receive(await window.sightline.openSheets(book.path, choices))
    } finally {
      setBusy(false)
    }
  }

  useEffect(() => {
    if (launched) return
    launched = true
    void window.sightline.launchPaths().then(openPaths)
  }, [openPaths])

  const close = async (id: string): Promise<void> => {
    await window.sightline.closeDataset(id)
    const rest = datasets.filter((d) => d.id !== id)
    setDatasets(rest)
    if (activeId === id) setActiveId(rest[rest.length - 1]?.id ?? null)
  }

  const setSpec = (spec: ChartSpec): void => setSpecs((s) => ({ ...s, [spec.datasetId]: spec }))

  const pin = (title: string, full: ChartSpec): void => {
    if (!active) return
    const { datasetId: _ignored, ...spec } = full
    setPins((p) => [...p, { id: crypto.randomUUID(), title, path: active.path, sheet: active.sheet, spec }])
    setTab('dashboard')
  }

  const openInsight = (chart: NonNullable<Insight['chart']>): void => {
    if (!active) return
    setSpec({ ...defaultSpec(active), ...chart, datasetId: active.id, filters: [] })
    setTab('explore')
  }

  return (
    <div
      className="app"
      onDragOver={(e) => {
        if (e.dataTransfer.types.includes('Files')) {
          e.preventDefault()
          setDragging(true)
        }
      }}
      onDragLeave={(e) => {
        if (e.currentTarget === e.target) setDragging(false)
      }}
      onDrop={(e) => {
        if (!e.dataTransfer.types.includes('Files')) return
        e.preventDefault()
        setDragging(false)
        void openPaths([...e.dataTransfer.files].map((f) => window.sightline.pathForFile(f)).filter(Boolean))
      }}
    >
      <aside className="sidebar no-print">
        <div className="brand">
          <svg width="22" height="22" viewBox="0 0 24 24" aria-hidden>
            <circle cx="12" cy="12" r="9" fill="none" stroke="currentColor" strokeWidth="2" />
            <circle cx="12" cy="12" r="3.5" fill="currentColor" />
          </svg>
          Sightline
        </div>
        <button className="btn primary block" onClick={() => void openDialog()} disabled={busy}>
          {busy ? 'Loading…' : 'Open data…'}
        </button>
        <h3 className="side-title">Datasets</h3>
        <ul className="dataset-list">
          {datasets.map((d) => (
            <li key={d.id} className={d.id === activeId ? 'active' : ''}>
              <button className="ds-main" onClick={() => setActiveId(d.id)} title={d.path}>
                <span className="ds-name">{d.name}</span>
                <span className="muted small-text">
                  {d.rowCount.toLocaleString()} rows · {d.columns.length} cols
                </span>
              </button>
              <button className="ds-close" aria-label={`Close ${d.name}`} onClick={() => void close(d.id)}>
                ×
              </button>
            </li>
          ))}
          {datasets.length === 0 && <li className="muted small-text pad">No data loaded</li>}
        </ul>
        <div className="side-foot muted small-text">CSV, TSV, Excel, Parquet, JSON</div>
      </aside>

      <main>
        <nav className="tabs no-print" role="tablist">
          {TABS.map((t) => (
            <button key={t.id} role="tab" aria-selected={tab === t.id} className={tab === t.id ? 'active' : ''} onClick={() => setTab(t.id)} disabled={!active && t.id !== 'dashboard'}>
              {t.label}
              {t.id === 'dashboard' && pins.length > 0 && <span className="badge">{pins.length}</span>}
            </button>
          ))}
          {active && <span className="tab-title">{active.name}</span>}
        </nav>

        {errors.length > 0 && (
          <div className="notice error" role="alert">
            {errors.map((e) => (
              <div key={e}>{e}</div>
            ))}
            <button className="link" onClick={() => setErrors([])}>
              Dismiss
            </button>
          </div>
        )}

        {notes.length > 0 && (
          <div className="notice warn" role="status">
            {notes.map((n) => (
              <div key={n}>{n}</div>
            ))}
            <button className="link" onClick={() => setNotes([])}>
              Dismiss
            </button>
          </div>
        )}

        <div className="content">
          {tab === 'dashboard' ? (
            <DashboardView
              pins={pins}
              datasets={datasets}
              onRename={(id, title) => setPins((p) => p.map((x) => (x.id === id ? { ...x, title } : x)))}
              onRemove={(id) => setPins((p) => p.filter((x) => x.id !== id))}
              onPatch={(id, patch) => setPins((p) => p.map((x) => (x.id === id ? { ...x, ...patch } : x)))}
              sharedFilters={sharedFilters}
              onSharedFilters={setSharedFilters}
              onOpenFiles={() => void openDialog()}
            />
          ) : !active ? (
            <Welcome onOpen={() => void openDialog()} />
          ) : tab === 'data' ? (
            <DataView dataset={active} />
          ) : tab === 'profile' ? (
            <ProfileView
              dataset={active}
              onExplore={(c) => {
                setSpec({
                  ...defaultSpec(active),
                  ...(c.kind === 'numeric' ? { chart: 'histogram', x: c.name, y: undefined } : { chart: 'bar', x: c.name, y: undefined, agg: 'count' }),
                  datasetId: active.id
                })
                setTab('explore')
              }}
            />
          ) : tab === 'explore' && specs[active.id] ? (
            <ExploreView dataset={active} spec={specs[active.id]} setSpec={setSpec} onPin={pin} />
          ) : (
            <InsightsView dataset={active} onOpen={openInsight} />
          )}
        </div>
      </main>

      {workbooks.length > 0 && (
        <SheetPicker
          key={workbooks[0].path}
          workbook={workbooks[0]}
          onImport={(choices) => void importSheets(workbooks[0], choices)}
          onCancel={() => setWorkbooks((w) => w.slice(1))}
        />
      )}

      {dragging && (
        <div className="drop-overlay">
          <div>Drop files to open</div>
        </div>
      )}
    </div>
  )
}

function Welcome({ onOpen }: { onOpen: () => void }): React.JSX.Element {
  return (
    <div className="empty-state">
      <h1>See what’s in your data</h1>
      <p>
        Open a spreadsheet or data file to profile it, build charts by dragging fields, and let Sightline point out
        outliers, relationships and what drives your numbers.
      </p>
      <button className="btn primary" onClick={onOpen}>
        Open data…
      </button>
      <p className="muted small-text">or drag a file anywhere onto this window</p>
    </div>
  )
}


