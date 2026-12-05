import { useMemo, useRef, useState } from 'react'
import { codeOf } from '../../../shared/codes'
import type { Agg, CalcField, CalcResult, ChartResult, ChartSpec, ChartType, ColumnInfo, DatasetInfo, Filter, TimeBin } from '../../../shared/types'
import { BUBBLE_OPACITY } from '../lib/chartOption'
import { CALENDAR_MAX_YEARS } from '../../../shared/calendar'
import { AGG_LABEL, chartTitle, kindGlyph } from '../lib/format'
import { CalcFieldDialog } from './CalcFieldDialog'
import { ChartView, type ChartHandle, type ChartPick } from './ChartView'
import { DriversPanel } from './DriversPanel'
import { FilterBar } from './FilterBar'

interface Props {
  dataset: DatasetInfo
  spec: ChartSpec
  setSpec: (spec: ChartSpec) => void
  onPin: (title: string, spec: ChartSpec) => void
  calcs: CalcField[]
  /** Replaces the dataset's calculated fields; resolves to the failure, or null on success. */
  onCalcs: (fields: CalcField[], rename?: [string, string]) => Promise<Extract<CalcResult, { ok: false }> | null>
}

const CHARTS: { type: ChartType; label: string }[] = [
  { type: 'bar', label: 'Bar' },
  { type: 'line', label: 'Line' },
  { type: 'area', label: 'Area' },
  { type: 'scatter', label: 'Scatter' },
  { type: 'bubble', label: 'Bubble' },
  { type: 'histogram', label: 'Histogram' },
  { type: 'density', label: 'Density' },
  { type: 'pie', label: 'Pie' },
  { type: 'heatmap', label: 'Heatmap' },
  { type: 'waterfall', label: 'Waterfall' },
  { type: 'funnel', label: 'Funnel' },
  { type: 'calendar', label: 'Calendar' }
]

const SHELF_LABELS: Record<ChartType, { x: string; y?: string; color?: string; size?: string }> = {
  bar: { x: 'X · category', y: 'Y · measure', color: 'Split by' },
  line: { x: 'X · time or category', y: 'Y · measure', color: 'Split by' },
  area: { x: 'X · time or category', y: 'Y · measure', color: 'Split by' },
  scatter: { x: 'X · numeric', y: 'Y · numeric', color: 'Color by' },
  bubble: { x: 'X · numeric', y: 'Y · numeric', color: 'Color by', size: 'Size · numeric' },
  histogram: { x: 'Field · numeric', color: 'Split by' },
  density: { x: 'Field · numeric', color: 'Split by' },
  pie: { x: 'Slices', y: 'Size · measure' },
  heatmap: { x: 'Columns', y: 'Cell value', color: 'Rows' },
  waterfall: { x: 'Steps · category or time', y: 'Change · measure' },
  funnel: { x: 'Stages', y: 'Size · measure' },
  calendar: { x: 'Days · date', y: 'Day value · measure' }
}

const BINS: TimeBin[] = ['year', 'quarter', 'month', 'week', 'day']

/** Hide fields the chosen chart type cannot use, so switching types never shows an error. */
function fit(spec: ChartSpec, ds: DatasetInfo): ChartSpec {
  const kind = (n?: string): string | undefined => ds.columns.find((c) => c.name === n)?.kind
  const coded = (n?: string): boolean => !!ds.columns.find((c) => c.name === n)?.coded
  const next = { ...spec }
  if (next.chart === 'scatter') {
    if (kind(next.x) !== 'numeric') next.x = undefined
    if (kind(next.y) !== 'numeric') next.y = undefined
  }
  if (next.chart === 'bubble') {
    if (kind(next.x) !== 'numeric') next.x = undefined
    if (kind(next.y) !== 'numeric') next.y = undefined
    if (kind(next.size) !== 'numeric') next.size = undefined
  }
  if (next.chart === 'histogram' || next.chart === 'density') {
    // A code is a category with numbers for names; its distribution is the bar chart of counts.
    if (kind(next.x) !== 'numeric' || coded(next.x)) next.x = undefined
    next.y = undefined
  }
  if (next.chart === 'pie') next.color = undefined
  if (next.chart === 'waterfall' || next.chart === 'funnel') next.color = undefined
  if (next.chart === 'calendar') {
    if (kind(next.x) !== 'temporal') next.x = undefined
    next.color = undefined
  }
  if (kind(next.y) !== 'numeric' && next.agg !== 'count' && next.agg !== 'countd') next.y = undefined
  return next
}

/** Choosing the calendar picks the first date field for X when the current one is not a date. */
function calendarDate(chart: ChartType, spec: ChartSpec, ds: DatasetInfo): Partial<ChartSpec> {
  if (chart !== 'calendar' || ds.columns.some((c) => c.name === spec.x && c.kind === 'temporal')) return {}
  return { x: ds.columns.find((c) => c.kind === 'temporal')?.name }
}

export function ExploreView({ dataset, spec: rawSpec, setSpec, onPin, calcs, onCalcs }: Props): React.JSX.Element {
  // The stored spec keeps every field the user picked; the effective spec hides the ones this chart type can't use.
  const spec = useMemo(() => fit(rawSpec, dataset), [rawSpec, dataset])
  const [view, setView] = useState<'chart' | 'table'>('chart')
  const [result, setResult] = useState<ChartResult | null>(null)
  const [drivers, setDrivers] = useState(true)
  const [calcEditor, setCalcEditor] = useState<{ field?: CalcField } | null>(null)
  const handle = useRef<ChartHandle | null>(null)

  const update = (patch: Partial<ChartSpec>): void => setSpec({ ...rawSpec, ...patch })
  const xCol = dataset.columns.find((c) => c.name === spec.x)
  const numericAgg = spec.y ? spec.agg : 'count'
  const showAgg = !['scatter', 'bubble', 'histogram', 'density'].includes(spec.chart)
  // A calendar is always daily, so it has no time bin to choose.
  const showBin = xCol?.kind === 'temporal' && showAgg && spec.chart !== 'calendar'
  const labels = SHELF_LABELS[spec.chart]

  const addFilter = (f: Filter): void => update({ filters: [...spec.filters.filter((x) => !(x.field === f.field && x.op === f.op)), f] })

  const onPick = (p: ChartPick): void => {
    if (spec.chart === 'scatter' || spec.chart === 'bubble' || spec.chart === 'density' || p.x === undefined) return
    const fresh: Filter[] = []
    // Charts name a code by its label; filters on the code field carry the code itself.
    const asFilterValue = (col: ColumnInfo | undefined, label: string): string | null => (col?.coded ? codeOf(col.coded.labels, label) : label)
    if (spec.chart === 'histogram' && typeof p.x === 'number' && spec.x) {
      fresh.push({ field: spec.x, op: 'range', min: p.x, max: p.x2 })
    } else if (spec.x && xCol) {
      // A calendar cell is always one day, whatever the time bin says.
      const bin = xCol.kind === 'temporal' ? (spec.chart === 'calendar' ? 'day' : spec.timeBin === 'none' ? 'month' : spec.timeBin) : undefined
      const value = asFilterValue(xCol, String(p.x))
      if (value !== null) fresh.push({ field: spec.x, op: 'in', values: [value], bin })
    }
    if (spec.color && p.series && p.series !== 'Other') {
      const value = asFilterValue(dataset.columns.find((c) => c.name === spec.color), p.series)
      if (value !== null) fresh.push({ field: spec.color, op: 'in', values: [value] })
    }
    update({ filters: [...spec.filters.filter((f) => !fresh.some((n) => n.field === f.field && n.op === f.op)), ...fresh] })
  }

  const savePng = (): void => {
    const url = handle.current?.png()
    if (!url) return
    const a = document.createElement('a')
    a.href = url
    a.download = `${chartTitle(spec).replace(/[^\w\- ]+/g, '')}.png`
    a.click()
  }

  const dims = useMemo(() => dataset.columns.filter((c) => c.kind !== 'numeric'), [dataset])
  const measures = useMemo(() => dataset.columns.filter((c) => c.kind === 'numeric' && !c.coded), [dataset])
  const codes = useMemo(() => dataset.columns.filter((c) => c.coded), [dataset])

  const xAllowed = (c: ColumnInfo): boolean =>
    ['scatter', 'bubble'].includes(spec.chart)
      ? c.kind === 'numeric'
      : ['histogram', 'density'].includes(spec.chart)
        ? c.kind === 'numeric' && !c.coded
        : spec.chart === 'calendar'
          ? c.kind === 'temporal'
          : true
  const yAllowed = (c: ColumnInfo): boolean => c.kind === 'numeric' || spec.agg === 'countd'
  const cAllowed = (c: ColumnInfo): boolean => c.kind !== 'numeric' || !!c.coded

  const editCalc = (name: string): void => setCalcEditor({ field: calcs.find((c) => c.name === name) })
  const saveCalc = async (field: CalcField): Promise<string | null> => {
    const old = calcEditor?.field
    const next = old ? calcs.map((c) => (c.name === old.name ? field : c)) : [...calcs, field]
    const fail = await onCalcs(next, old && old.name !== field.name ? [old.name, field.name] : undefined)
    if (!fail) return null
    return fail.field && fail.field !== field.name ? `"${fail.field}" uses this field and would break: ${fail.error}` : fail.error
  }
  const deleteCalc = async (): Promise<string | null> => {
    const old = calcEditor?.field
    const fail = await onCalcs(calcs.filter((c) => c.name !== old?.name))
    if (!fail) return null
    return fail.field ? `"${fail.field}" uses this field, so it can't be deleted. Change or delete "${fail.field}" first.` : fail.error
  }
  // A calculated field can use imported columns and the calculated fields defined before it.
  const calcAvailable = useMemo(() => {
    const at = calcEditor?.field ? calcs.findIndex((c) => c.name === calcEditor.field?.name) : -1
    const later = new Set(at >= 0 ? calcs.slice(at).map((c) => c.name) : [])
    return dataset.columns.map((c) => c.name).filter((n) => !later.has(n))
  }, [calcEditor, calcs, dataset])

  return (
    <div className={`explore ${drivers ? 'with-drivers' : ''}`}>
      <aside className="fields" aria-label="Fields">
        <button className="btn small new-calc" onClick={() => setCalcEditor({})}>
          + New calculated field
        </button>
        <FieldGroup title="Dimensions" columns={dims} onEdit={editCalc} />
        <FieldGroup title="Measures" columns={measures} onEdit={editCalc} />
        {codes.length > 0 && <FieldGroup title="Text as numbers" columns={codes} onEdit={editCalc} />}
        <p className="muted small-text">Drag a field onto a shelf, or pick it from the shelf’s list.</p>
      </aside>
      {calcEditor && (
        <CalcFieldDialog
          dataset={dataset}
          field={calcEditor.field}
          available={calcAvailable}
          onSave={saveCalc}
          onDelete={calcEditor.field ? deleteCalc : undefined}
          onClose={() => setCalcEditor(null)}
        />
      )}

      <section className="canvas">
        <div className="chart-types" role="tablist" aria-label="Chart type">
          {CHARTS.map((c) => (
            <button key={c.type} role="tab" aria-selected={spec.chart === c.type} className={spec.chart === c.type ? 'active' : ''} onClick={() => update({ chart: c.type, ...calendarDate(c.type, spec, dataset) })}>
              {c.label}
            </button>
          ))}
        </div>

        <div className="shelves">
          <Shelf label={labels.x} value={spec.x} columns={dataset.columns.filter(xAllowed)} onChange={(x) => update({ x })} />
          {labels.y && <Shelf label={labels.y} value={spec.y} columns={dataset.columns.filter(yAllowed)} emptyLabel={spec.chart === 'scatter' || spec.chart === 'bubble' ? 'None' : 'Count of records'} onChange={(y) => update({ y, agg: y ? (spec.agg === 'count' ? 'sum' : spec.agg) : 'count' })} />}
          {labels.color && <Shelf label={labels.color} value={spec.color} columns={dataset.columns.filter(cAllowed)} onChange={(color) => update({ color })} />}
          {labels.size && <Shelf label={labels.size} value={spec.size} columns={measures} onChange={(size) => update({ size })} />}
          {spec.chart === 'bubble' && (
            <label className="field-label compact">
              Bubble opacity · {Math.round((spec.opacity ?? BUBBLE_OPACITY.initial) * 100)}%
              <input
                type="range"
                className="opacity-slider"
                min={BUBBLE_OPACITY.min}
                max={BUBBLE_OPACITY.max}
                step={BUBBLE_OPACITY.step}
                value={spec.opacity ?? BUBBLE_OPACITY.initial}
                onChange={(e) => update({ opacity: Number(e.target.value) })}
              />
            </label>
          )}
          {showAgg && (
            <label className="field-label compact">
              Aggregate
              <select value={numericAgg} disabled={!spec.y} onChange={(e) => update({ agg: e.target.value as Agg })}>
                {(spec.y ? (['sum', 'avg', 'median', 'min', 'max', 'count', 'countd'] as Agg[]) : (['count'] as Agg[])).map((a) => (
                  <option key={a} value={a}>
                    {AGG_LABEL[a]}
                  </option>
                ))}
              </select>
            </label>
          )}
          {showBin && (
            <label className="field-label compact">
              Group dates by
              <select value={spec.timeBin === 'none' ? 'month' : spec.timeBin} onChange={(e) => update({ timeBin: e.target.value as TimeBin })}>
                {BINS.map((b) => (
                  <option key={b} value={b}>
                    {b[0].toUpperCase() + b.slice(1)}
                  </option>
                ))}
              </select>
            </label>
          )}
        </div>

        <FilterBar dataset={dataset} filters={spec.filters} onChange={(filters) => update({ filters })} />

        <div className="chart-card">
          <header>
            <h2>{chartTitle(spec)}</h2>
            <div className="spacer" />
            {result && (
              <span className="muted small-text" aria-live="polite">
                {result.matched.toLocaleString()} of {dataset.rowCount.toLocaleString()} rows
                {result.truncated && (spec.chart === 'scatter' || spec.chart === 'bubble' ? ' · sampled 5,000 points' : spec.chart === 'calendar' ? ` · latest ${CALENDAR_MAX_YEARS} years shown` : spec.chart === 'waterfall' || spec.chart === 'funnel' ? (xCol?.kind === 'text' || xCol?.kind === 'boolean' ? ` · top ${spec.limit} shown, the rest grouped as Other` : ' · first 500 shown') : ` · top ${spec.limit} shown`)}
              </span>
            )}
            <div className="segmented" role="group" aria-label="View">
              <button className={view === 'chart' ? 'active' : ''} onClick={() => setView('chart')}>
                Chart
              </button>
              <button className={view === 'table' ? 'active' : ''} onClick={() => setView('table')}>
                Table
              </button>
            </div>
            <button className="btn small" onClick={savePng} disabled={view !== 'chart'}>
              Save PNG
            </button>
            <button className="btn small" onClick={() => setDrivers((d) => !d)} aria-pressed={drivers}>
              {drivers ? 'Hide' : 'Show'} drivers
            </button>
            <button className="btn small primary" onClick={() => onPin(chartTitle(spec), spec)}>
              Pin to dashboard
            </button>
          </header>
          <ChartView spec={spec} dataset={dataset} view={view} onPick={onPick} onResult={setResult} handle={handle} />
          {spec.chart === 'density' && <p className="hint">Smoothed with a Gaussian kernel; each curve’s area is 1, so groups of different sizes compare by shape.</p>}
          {spec.chart === 'bubble' && <p className="hint">Bubble area grows with {spec.size ?? 'the size field'}.</p>}
          {!['scatter', 'bubble', 'density'].includes(spec.chart) && <p className="hint">Click a {spec.chart === 'heatmap' ? 'cell' : 'mark'} to drill into it as a filter.</p>}
        </div>
      </section>

      {drivers && (
        <DriversPanel
          dataset={dataset}
          spec={spec}
          onSplit={(d) => update({ color: d, ...(spec.chart === 'pie' || spec.chart === 'waterfall' || spec.chart === 'funnel' || spec.chart === 'calendar' ? { chart: 'bar' as const } : {}) })}
          onDrill={(field, value) => addFilter({ field, op: 'in', values: [value] })}
        />
      )}
    </div>
  )
}

function FieldGroup({ title, columns, onEdit }: { title: string; columns: ColumnInfo[]; onEdit: (name: string) => void }): React.JSX.Element {
  return (
    <div className="field-group">
      <h3>{title}</h3>
      {columns.length === 0 && <div className="muted small-text">None</div>}
      {columns.map((c) => (
        <div
          key={c.name}
          className={`field-item ${c.kind}`}
          draggable
          onDragStart={(e) => {
            e.dataTransfer.setData('text/plain', c.name)
            e.dataTransfer.effectAllowed = 'copy'
          }}
          title={c.coded ? `${c.name} · ${c.coded.labels.map((l, i) => `${i + 1} = ${l}`).join(', ')}` : `${c.name} · ${c.type}${c.calculated ? ' · calculated' : ''}`}
        >
          <span className="glyph" aria-hidden>
            {kindGlyph(c.kind)}
          </span>
          <span className="name">{c.name}</span>
          {c.calculated && (
            <button className="calc-edit" aria-label={`Edit calculated field ${c.name}`} title="Edit calculated field" onClick={() => onEdit(c.name)}>
              ƒx
            </button>
          )}
        </div>
      ))}
    </div>
  )
}

function Shelf({ label, value, columns, emptyLabel = 'None', onChange }: { label: string; value?: string; columns: ColumnInfo[]; emptyLabel?: string; onChange: (v?: string) => void }): React.JSX.Element {
  const [over, setOver] = useState(false)
  return (
    <label
      className={`shelf ${over ? 'over' : ''}`}
      onDragOver={(e) => {
        e.preventDefault()
        setOver(true)
      }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => {
        e.preventDefault()
        setOver(false)
        const name = e.dataTransfer.getData('text/plain')
        if (columns.some((c) => c.name === name)) onChange(name)
      }}
    >
      <span className="shelf-label">{label}</span>
      <select value={value ?? ''} onChange={(e) => onChange(e.target.value || undefined)}>
        <option value="">{emptyLabel}</option>
        {columns.map((c) => (
          <option key={c.name} value={c.name}>
            {c.name}
          </option>
        ))}
      </select>
    </label>
  )
}

