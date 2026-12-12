import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { BAR_SORT_LABEL, BAR_SORTS, fitSort, sortApplies } from '../../../shared/barSort.ts'
import { codeOf } from '../../../shared/codes'
import type { Agg, BarSort, CalcField, CalcResult, ChartResult, ChartSpec, ChartType, ColumnInfo, DatasetInfo, ExportFormat, Filter, LegacyChartType, TimeBin } from '../../../shared/types'
import { CHART_DEFS, chartDef, EXTENDED_CHART_TYPES, hasColorWell, isExtendedChart, type WellDef } from '../../../shared/charts/index.ts'
import { fitWells, wellColumns, wellFields, withWell } from '../../../shared/charts/wells.ts'
import { mapDefaults } from '../../../shared/charts/map.ts'
import { rovingKeyDown } from '../lib/a11y'
import { BUBBLE_OPACITY } from '../lib/chartOption'
import { CALENDAR_MAX_YEARS } from '../../../shared/calendar'
import { AGG_LABEL, chartTitle, kindGlyph } from '../lib/format'
import { fitOverlays } from '../../../shared/overlays.ts'
import { groupCharts } from '../lib/chartGroups'
import { SHOW_FIELDS_EVENT, takeFieldListRequest } from '../lib/jump'
import { COMPACT_WINDOW, driversOpenByDefault, fieldsHiddenByDefault, NARROW_WINDOW, PREF, readFlag, saveFlag } from '../lib/layoutPrefs'
import { CalcFieldDialog } from './CalcFieldDialog'
import { ChartIcon } from './ChartIcon'
import { Icon } from './Icon'
import { MapControls } from './MapControls'
import { hasOverlayControls, OverlayControls } from './OverlayControls'
import { dictionariesFor, hasForecastRows, resultTableData, withForecastRows } from '../lib/resultTable'
import { ChartView, type ChartHandle, type ChartPick } from './ChartView'
import { DriversPanel } from './DriversPanel'
import { ErrorBoundary } from './ErrorBoundary'
import { ExportMenu, ExportNotice, useExport } from './ExportMenu'
import { FilterBar } from './FilterBar'
import { RemovedNote } from './RemovedNote'
import { HeightHandle, PixelWidthHandle } from './ResizeHandle'

interface Props {
  dataset: DatasetInfo
  spec: ChartSpec
  /** Fields and filters the chart lost because a refresh found them gone from the file (#50); shown until the chart is edited. */
  removed?: string[]
  setSpec: (spec: ChartSpec) => void
  onPin: (title: string, spec: ChartSpec) => void
  calcs: CalcField[]
  /** Replaces the dataset's calculated fields; resolves to the failure, or null on success. */
  onCalcs: (fields: CalcField[], rename?: [string, string]) => Promise<Extract<CalcResult, { ok: false }> | null>
}

const LEGACY_CHARTS: { type: LegacyChartType; label: string }[] = [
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

/** The chart-type picker: the legacy types, then the extended ones that are ready. */
const CHARTS: { type: ChartType; label: string; planned?: boolean }[] = [
  ...LEGACY_CHARTS,
  ...EXTENDED_CHART_TYPES.map((t) => CHART_DEFS[t])
    .filter((d) => d.status === 'ready')
    .map((d) => ({ type: d.type, label: d.label }))
]

const CHART_SECTIONS = groupCharts(CHARTS)

const SHELF_LABELS: Record<LegacyChartType, { x: string; y?: string; color?: string; size?: string }> = {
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
  // Extended chart types are fitted from their well definitions.
  const def = chartDef(spec.chart)
  if (def) return fitOverlays(fitSort(fitWells(spec, def, ds.columns), undefined), undefined)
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
  // Only a bar chart of categories can be sorted; any other chart or X field drops the choice. Likewise a trend line
  // needs numbers or dates on X, and reference lines need a chart with a value axis.
  const xColumn = ds.columns.find((c) => c.name === next.x)
  return fitOverlays(fitSort(next, xColumn), xColumn)
}

/** Choosing the calendar picks the first date field for X when the current one is not a date. */
function calendarDate(chart: ChartType, spec: ChartSpec, ds: DatasetInfo): Partial<ChartSpec> {
  if (chart !== 'calendar' || ds.columns.some((c) => c.name === spec.x && c.kind === 'temporal')) return {}
  return { x: ds.columns.find((c) => c.kind === 'temporal')?.name }
}

const HEIGHT_KEY = 'sightline.exploreChartHeight'
const WIDTH_KEY = 'sightline.exploreChartWidth'
const CHART_HEIGHT = { min: 240, max: 2000 }
const CHART_WIDTH = { min: 400, max: 3000 }

function readSize(key: string, range: { min: number; max: number }): number | undefined {
  try {
    const n = Number(localStorage.getItem(key))
    return Number.isFinite(n) && n >= range.min && n <= range.max ? Math.round(n) : undefined
  } catch {
    return undefined
  }
}

function saveSize(key: string, size: number | undefined): void {
  try {
    if (size === undefined) localStorage.removeItem(key)
    else localStorage.setItem(key, String(size))
  } catch {
    // The size is a convenience; without storage it simply is not remembered.
  }
}

export function ExploreView({ dataset, spec: rawSpec, removed, setSpec, onPin, calcs, onCalcs }: Props): React.JSX.Element {
  // The stored spec keeps every field the user picked; the effective spec hides the ones this chart type can't use.
  const spec = useMemo(() => fit(rawSpec, dataset), [rawSpec, dataset])
  const [view, setView] = useState<'chart' | 'table'>('chart')
  const [result, setResult] = useState<ChartResult | null>(null)
  // The Drivers panel starts closed on a narrow window (the chart needs the room) unless the person chose either way before;
  // the field list can be folded away to give the chart the width too.
  const [drivers, setDrivers] = useState(() => driversOpenByDefault(window.innerWidth, readFlag(PREF.driversOpen)))
  const toggleDrivers = (): void => {
    setDrivers(!drivers)
    saveFlag(PREF.driversOpen, !drivers)
  }
  // Resizing the window across the threshold follows the same default, until the person has chosen the panel's state themselves.
  useEffect(() => {
    const wide = window.matchMedia(`(min-width: ${NARROW_WINDOW}px)`)
    const follow = (): void => {
      if (readFlag(PREF.driversOpen) === undefined) setDrivers(wide.matches)
    }
    wide.addEventListener('change', follow)
    return () => wide.removeEventListener('change', follow)
  }, [])
  // The field list starts folded away on a narrow window too, until the person has chosen either way.
  const [fieldsHidden, setFieldsHidden] = useState(() => fieldsHiddenByDefault(window.innerWidth, readFlag(PREF.fieldsHidden)))
  const toggleFields = (hidden: boolean): void => {
    setFieldsHidden(hidden)
    saveFlag(PREF.fieldsHidden, hidden)
  }
  useEffect(() => {
    const roomy = window.matchMedia(`(min-width: ${COMPACT_WINDOW}px)`)
    const follow = (): void => {
      if (readFlag(PREF.fieldsHidden) === undefined) setFieldsHidden(!roomy.matches)
    }
    // Ctrl+J to a field unfolds the list for as long as this visit lasts (it is not a choice to keep it open).
    const unfold = (): void => {
      if (takeFieldListRequest()) setFieldsHidden(false)
    }
    unfold() // a jump from another tab asked for the list before this view was showing
    roomy.addEventListener('change', follow)
    window.addEventListener(SHOW_FIELDS_EVENT, unfold)
    return () => {
      roomy.removeEventListener('change', follow)
      window.removeEventListener(SHOW_FIELDS_EVENT, unfold)
    }
  }, [])
  // What the last keyboard "add to a shelf" did, for screen readers (the shelf changes somewhere else on the page).
  const [added, setAdded] = useState({ text: '', n: 0 })
  const [calcEditor, setCalcEditor] = useState<{ field?: CalcField } | null>(null)
  // The field being dragged from the list, so the shelves that can take it light up.
  const [dragging, setDragging] = useState<string | null>(null)
  const handle = useRef<ChartHandle | null>(null)
  // The height the chart was dragged to, remembered between visits to this page; undefined is the automatic height.
  const [chartHeight, setChartHeight] = useState<number | undefined>(() => readSize(HEIGHT_KEY, CHART_HEIGHT))
  const resizeChart = (height: number | undefined, final: boolean): void => {
    setChartHeight(height)
    if (final) saveSize(HEIGHT_KEY, height)
  }
  // Likewise the width; undefined fills the page, and a chart wider than the page scrolls sideways.
  const [chartWidth, setChartWidth] = useState<number | undefined>(() => readSize(WIDTH_KEY, CHART_WIDTH))
  const widenChart = (width: number | undefined, final: boolean): void => {
    setChartWidth(width)
    if (final) saveSize(WIDTH_KEY, width)
  }

  const update = (patch: Partial<ChartSpec>): void => setSpec({ ...rawSpec, ...patch })
  // The chart-type toolbar is one Tab stop; arrow keys move within it. A type missing from the picker falls back to the first.
  const pickerStop = CHARTS.some((c) => c.type === spec.chart) ? spec.chart : CHARTS[0].type
  const def = chartDef(spec.chart)
  const xCol = dataset.columns.find((c) => c.name === spec.x)
  // The aggregate applies once there is a measure: the Y shelf, or any measure well of an extended chart.
  const hasMeasure = def ? def.wells.some((w) => w.accepts === 'measure' && wellFields(spec, w.id).length > 0) : !!spec.y
  const numericAgg = hasMeasure ? spec.agg : 'count'
  const showAgg = def ? !!def.agg : !['scatter', 'bubble', 'histogram', 'density'].includes(spec.chart)
  // A calendar is always daily, so it has no time bin to choose.
  const showBin = xCol?.kind === 'temporal' && (def ? !!def.timeBin : showAgg && spec.chart !== 'calendar')
  // Bars of categories can be put in order of value or name; the query picks the top-N by the same order.
  const showSort = !def && sortApplies(spec.chart, spec.x, xCol)
  const cutWord = spec.sort === 'value-asc' ? 'lowest' : spec.sort === 'alpha' ? 'first' : 'top'
  const labels = isExtendedChart(spec.chart) ? null : SHELF_LABELS[spec.chart]
  // Choosing a measure switches Count to Sum, and clearing it goes back to Count (as on the legacy Y shelf).
  const setY = (y?: string): void => update({ y, agg: y ? (spec.agg === 'count' ? 'sum' : spec.agg) : 'count' })
  const setWell = (well: WellDef, fields: string[]): void => {
    if (well.id === 'y') return setY(fields[0])
    // The first measure in a measure well switches Count to Sum, like the Y shelf.
    const agg = well.accepts === 'measure' && fields.length > 0 && spec.agg === 'count' ? { agg: 'sum' as const } : {}
    // A map reads a region field before latitude / longitude, so placing coordinates (a calculated field whose name does
    // not say 'latitude' never triggers the defaults) must not leave a region field carried over from another chart.
    const coordinates = spec.chart === 'map' && (well.id === 'lat' || well.id === 'lon') && fields.length > 0 ? { x: undefined } : {}
    setSpec({ ...withWell(rawSpec, well.id, fields), ...agg, ...coordinates })
  }

  const addFilter = (f: Filter): void => update({ filters: [...spec.filters.filter((x) => !(x.field === f.field && x.op === f.op)), f] })

  const onPick = (p: ChartPick): void => {
    // A chart that worked out its own filters (extended types) replaces filters on the same fields.
    if (p.filters) {
      const fresh = p.filters
      update({ filters: [...spec.filters.filter((f) => !fresh.some((n) => n.field === f.field && n.op === f.op)), ...fresh] })
      return
    }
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

  // Exports: the chart's Table view, or the dataset's rows that pass the chart's filters (see main/exportData.ts).
  const exporter = useExport()
  const fileName = chartTitle(spec)
  const exportResult = (format: ExportFormat, withForecast = false): void => {
    if (!result) return
    // The forecast is an estimate, so it is in a file only when this entry of the menu asked for it.
    const table = resultTableData(spec, result, dictionariesFor(spec, dataset))
    void exporter.run(() => window.sightline.exportTable(withForecast ? withForecastRows(table, spec, result) : table, format, withForecast ? `${fileName} (with forecast)` : fileName))
  }
  const forecastExport = hasForecastRows(spec, result)
  const exportRows = (format: ExportFormat): void =>
    void exporter.run(() => window.sightline.exportDataset(dataset.id, spec.filters, format, `${dataset.name.replace(/\.[^.\\/ ]+(?= \/ |$)/, '')}${spec.filters.length > 0 ? ' (filtered)' : ''}`))
  const rowsHint = `${(result?.matched ?? dataset.rowCount).toLocaleString()} of ${dataset.rowCount.toLocaleString()} rows${spec.filters.length > 0 ? ', chart filters applied' : ''}`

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

  /** Puts a field on the first shelf that takes it and has room (Enter on a field in the list): building a chart without dragging. */
  const addToShelf = (name: string): void => {
    const col = dataset.columns.find((c) => c.name === name)
    const said = (text: string): void => setAdded((a) => ({ text, n: a.n + 1 }))
    if (!col) return
    if (def) {
      for (const w of def.wells) {
        const current = wellFields(spec, w.id)
        if (current.length >= w.max || current.includes(name) || !wellColumns(w, dataset.columns).some((c) => c.name === name)) continue
        setWell(w, w.max === 1 ? [name] : [...current, name])
        return said(`${name} added to ${w.label}`)
      }
    } else if (labels) {
      const shelves: { label: string; free: boolean; takes: boolean; put: () => void }[] = [
        { label: labels.x, free: !spec.x, takes: xAllowed(col), put: () => update({ x: name }) },
        ...(labels.y ? [{ label: labels.y, free: !spec.y, takes: yAllowed(col), put: () => setY(name) }] : []),
        ...(labels.color ? [{ label: labels.color, free: !spec.color, takes: cAllowed(col), put: () => update({ color: name }) }] : []),
        ...(labels.size ? [{ label: labels.size, free: !spec.size, takes: col.kind === 'numeric' && !col.coded, put: () => update({ size: name }) }] : [])
      ]
      const shelf = shelves.find((s) => s.free && s.takes)
      if (shelf) {
        shelf.put()
        return said(`${name} added to ${shelf.label}`)
      }
    }
    said(`No free shelf takes ${name}. Choose a shelf with Ctrl+J to replace its field.`)
  }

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
    <div className={`explore${drivers ? ' with-drivers' : ''}${fieldsHidden ? ' fields-hidden' : ''}`}>
      <aside className="fields" aria-label="Fields">
        {fieldsHidden ? (
          <button className="panel-toggle" aria-label="Show the field list" aria-expanded={false} title="Show the field list" onClick={() => toggleFields(false)}>
            <Icon name="chevron-right" size={14} />
          </button>
        ) : (
          <>
            <div className="fields-head">
              <button className="btn small new-calc" onClick={() => setCalcEditor({})}>
                + New calculated field
              </button>
              <button className="panel-toggle" aria-label="Hide the field list" aria-expanded={true} title="Hide the field list" onClick={() => toggleFields(true)}>
                <Icon name="chevron-left" size={14} />
              </button>
            </div>
            <FieldGroup title="Dimensions" columns={dims} onEdit={editCalc} onDragging={setDragging} onAdd={addToShelf} />
            <FieldGroup title="Measures" columns={measures} onEdit={editCalc} onDragging={setDragging} onAdd={addToShelf} />
            {codes.length > 0 && <FieldGroup title="Text as numbers" columns={codes} onEdit={editCalc} onDragging={setDragging} onAdd={addToShelf} />}
            <p className="muted small-text" id="field-hint">
              Drag a field onto a shelf, or pick it from the shelf’s list. From the keyboard, press Enter on a field to put it on the first free shelf, or Ctrl+J to jump to a field or shelf.
            </p>
          </>
        )}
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
        <div className="chart-types" role="toolbar" aria-label="Chart type" onKeyDown={(e) => rovingKeyDown(e, 'button')}>
          {CHART_SECTIONS.map((g) => (
            <div className="chart-group" role="group" aria-label={g.label} key={g.label}>
              <span className="chart-group-label" aria-hidden>
                {g.label}
              </span>
              <div className="chart-group-items">
                {g.items.map((c) => (
                  <button
                    key={c.type}
                    aria-pressed={spec.chart === c.type}
                    tabIndex={c.type === pickerStop ? 0 : -1}
                    className={[spec.chart === c.type ? 'active' : '', c.planned ? 'planned' : ''].filter(Boolean).join(' ')}
                    title={c.planned ? `${c.label}: preview, field wells only, the chart is not built yet` : c.label}
                    onClick={() => update({ chart: c.type, ...calendarDate(c.type, spec, dataset), ...mapDefaults(c.type, rawSpec, dataset.columns) })}
                  >
                    <ChartIcon type={c.type} />
                    {/* On a narrow canvas only the chosen chart keeps its name on screen (styles.css); the others still have it for screen readers and as a tooltip. */}
                    <span className="chart-label">{c.label}</span>
                  </button>
                ))}
              </div>
            </div>
          ))}
        </div>

        <div className="shelves">
          {def &&
            def.wells.map((w) =>
              w.max === 1 ? (
                <Shelf dragging={dragging} key={w.id} label={w.label} value={wellFields(spec, w.id)[0]} columns={wellColumns(w, dataset.columns)} emptyLabel={w.emptyLabel} onChange={(f) => setWell(w, f ? [f] : [])} />
              ) : (
                <MultiShelf dragging={dragging} key={w.id} well={w} value={wellFields(spec, w.id)} columns={wellColumns(w, dataset.columns)} onChange={(fields) => setWell(w, fields)} />
              )
            )}
          {labels && <Shelf dragging={dragging} label={labels.x} value={spec.x} columns={dataset.columns.filter(xAllowed)} onChange={(x) => update({ x })} />}
          {labels?.y && <Shelf dragging={dragging} label={labels.y} value={spec.y} columns={dataset.columns.filter(yAllowed)} emptyLabel={spec.chart === 'scatter' || spec.chart === 'bubble' ? 'None' : 'Count of records'} onChange={setY} />}
          {labels?.color && <Shelf dragging={dragging} label={labels.color} value={spec.color} columns={dataset.columns.filter(cAllowed)} onChange={(color) => update({ color })} />}
          {labels?.size && <Shelf dragging={dragging} label={labels.size} value={spec.size} columns={measures} onChange={(size) => update({ size })} />}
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
          {!def && hasOverlayControls(spec, xCol) && <OverlayControls spec={spec} xCol={xCol} onChange={(patch) => update(patch)} />}
          {spec.chart === 'map' && <MapControls spec={spec} onChange={(options) => update({ options })} />}
          {showAgg && (
            <label className="field-label compact">
              Aggregate
              <select value={numericAgg} disabled={!hasMeasure} onChange={(e) => update({ agg: e.target.value as Agg })}>
                {(hasMeasure ? (['sum', 'avg', 'median', 'min', 'max', 'count', 'countd'] as Agg[]) : (['count'] as Agg[])).map((a) => (
                  <option key={a} value={a}>
                    {AGG_LABEL[a]}
                  </option>
                ))}
              </select>
            </label>
          )}
          {showSort && (
            <label className="field-label compact">
              Sort categories
              <select value={spec.sort ?? 'value-desc'} onChange={(e) => update({ sort: e.target.value === 'value-desc' ? undefined : (e.target.value as BarSort) })}>
                {BAR_SORTS.map((s) => (
                  <option key={s} value={s}>
                    {BAR_SORT_LABEL[s]}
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

        <div className={chartWidth ? 'chart-scroll sized' : 'chart-scroll'}>
        <div className="chart-card" style={chartWidth ? { width: chartWidth, flex: 'none' } : undefined}>
          <header>
            <h2>{chartTitle(spec)}</h2>
            <div className="spacer" />
            {result && (
              <span className="muted small-text" aria-live="polite">
                {result.matched.toLocaleString()} of {dataset.rowCount.toLocaleString()} rows
                {result.truncated && (def ? (def.truncatedNote ?? ' · some data not shown') : spec.chart === 'scatter' || spec.chart === 'bubble' ? ' · sampled 5,000 points' : spec.chart === 'calendar' ? ` · latest ${CALENDAR_MAX_YEARS} years shown` : spec.chart === 'waterfall' || spec.chart === 'funnel' ? (xCol?.kind === 'text' || xCol?.kind === 'boolean' ? ` · top ${spec.limit} shown, the rest grouped as Other` : ' · first 500 shown') : ` · ${cutWord} ${spec.limit} shown`)}
              </span>
            )}
            <div className="segmented" role="group" aria-label="View">
              <button className={view === 'chart' ? 'active' : ''} aria-pressed={view === 'chart'} onClick={() => setView('chart')}>
                Chart
              </button>
              <button className={view === 'table' ? 'active' : ''} aria-pressed={view === 'table'} onClick={() => setView('table')}>
                Table
              </button>
            </div>
            <button className="btn small" onClick={savePng} disabled={view !== 'chart'}>
              Save PNG
            </button>
            <ExportMenu
              busy={exporter.busy}
              items={[
                { label: 'Chart result as CSV', hint: 'The rows of the Table view', disabled: !result, onSelect: () => exportResult('csv') },
                { label: 'Chart result as Excel', hint: 'The rows of the Table view', disabled: !result, onSelect: () => exportResult('xlsx') },
                ...(forecastExport
                  ? [
                      { label: 'Chart result with forecast as CSV', hint: 'Adds the estimated periods, marked Forecast', onSelect: () => exportResult('csv', true) },
                      { label: 'Chart result with forecast as Excel', hint: 'Adds the estimated periods, marked Forecast', onSelect: () => exportResult('xlsx', true) }
                    ]
                  : []),
                { label: 'Data rows as CSV', hint: rowsHint, onSelect: () => exportRows('csv') },
                { label: 'Data rows as Excel', hint: rowsHint, onSelect: () => exportRows('xlsx') }
              ]}
            />
            <button className="btn small" onClick={toggleDrivers} aria-pressed={drivers}>
              {drivers ? 'Hide' : 'Show'} drivers
            </button>
            <button className="btn small primary" onClick={() => onPin(chartTitle(spec), spec)}>
              Pin to dashboard
            </button>
          </header>
          <ExportNotice status={exporter.status} onDismiss={exporter.dismiss} />
          {removed && removed.length > 0 && <RemovedNote names={removed} what="This chart" />}
          <ErrorBoundary compact title="This chart couldn’t be drawn" resetKey={[JSON.stringify(spec), dataset.id, dataset.columns, view]}>
            <ChartView spec={spec} dataset={dataset} view={view} onPick={onPick} onResult={setResult} handle={handle} height={chartHeight} onClearFilters={() => update({ filters: [] })} />
          </ErrorBoundary>
          <HeightHandle
            label="Resize the chart height"
            min={CHART_HEIGHT.min}
            max={CHART_HEIGHT.max}
            value={chartHeight}
            onChange={resizeChart}
            onReset={() => resizeChart(undefined, true)}
          />
          <PixelWidthHandle
            label="Resize the chart width"
            min={CHART_WIDTH.min}
            max={CHART_WIDTH.max}
            value={chartWidth}
            onChange={widenChart}
            onReset={() => widenChart(undefined, true)}
          />
          {spec.chart === 'density' && <p className="hint">Smoothed with a Gaussian kernel; each curve’s area is 1, so groups of different sizes compare by shape.</p>}
          {spec.chart === 'bubble' && <p className="hint">Bubble area grows with {spec.size ?? 'the size field'}.</p>}
          {def?.hint && def.status === 'ready' && <p className="hint">{def.hint}</p>}
          {(def ? def.drill && def.status === 'ready' : !['scatter', 'bubble', 'density'].includes(spec.chart)) && <p className="hint">Click a {spec.chart === 'heatmap' ? 'cell' : 'mark'} to drill into it as a filter.</p>}
        </div>
        </div>
      </section>
      <div className="sr-only" role="status" aria-live="polite">
        {added.text}
        {added.n % 2 === 1 ? '​' : ''}
      </div>

      {drivers && (
        <DriversPanel
          dataset={dataset}
          spec={spec}
          // A region map has no color well in effect (only its points split by color), so splitting it means a bar chart.
          onSplit={(d) => update({ color: d, ...(hasColorWell(spec.chart) && !(spec.chart === 'map' && spec.x) ? {} : { chart: 'bar' as const }) })}
          onDrill={(field, value) => addFilter({ field, op: 'in', values: [value] })}
        />
      )}
    </div>
  )
}

function FieldGroup({ title, columns, onEdit, onDragging, onAdd }: { title: string; columns: ColumnInfo[]; onEdit: (name: string) => void; onDragging: (name: string | null) => void; onAdd: (name: string) => void }): React.JSX.Element {
  const headingId = useId()
  return (
    <div className="field-group">
      <h3 id={headingId}>{title}</h3>
      {columns.length === 0 && <div className="muted small-text">None</div>}
      {/* One Tab stop per group: arrow keys move between its fields, Enter puts the field on the first free shelf. */}
      <div role="list" aria-labelledby={headingId} onKeyDown={(e) => rovingKeyDown(e, '[data-field]')}>
        {columns.map((c, i) => (
          <div
            key={c.name}
            role="listitem"
            data-field={c.name}
            tabIndex={i === 0 ? 0 : -1}
            aria-describedby="field-hint"
            onKeyDown={(e) => {
              if ((e.key === 'Enter' || e.key === ' ') && e.target === e.currentTarget) {
                e.preventDefault()
                onAdd(c.name)
              }
            }}
            className={`field-item ${c.kind}`}
            draggable
            onDragStart={(e) => {
              e.dataTransfer.setData('text/plain', c.name)
              e.dataTransfer.effectAllowed = 'copy'
              onDragging(c.name)
            }}
            onDragEnd={() => onDragging(null)}
            title={c.coded ? `${c.name} · ${c.coded.labels.map((l, i) => `${i + 1} = ${l}`).join(', ')}` : `${c.name} · ${c.type}${c.calculated ? ' · calculated' : ''}`}
          >
            <span className="glyph" aria-hidden>
              {kindGlyph(c.kind)}
            </span>
            <span className="name">{c.name}</span>
            {c.calculated && (
              <button className="calc-edit" aria-label={`Edit calculated field ${c.name}`} title="Edit calculated field" onClick={() => onEdit(c.name)}>
                <Icon name="fx" size={14} />
              </button>
            )}
          </div>
        ))}
      </div>
    </div>
  )
}

/**
 * A well that holds several fields, in order: chips for the chosen fields (move earlier, remove) and a list to add one.
 * Fields can also be dragged onto it from the field list.
 */
function MultiShelf({ well, value, columns, dragging, onChange }: { well: WellDef; value: string[]; columns: ColumnInfo[]; dragging: string | null; onChange: (fields: string[]) => void }): React.JSX.Element {
  const [over, setOver] = useState(false)
  const full = value.length >= well.max
  const add = (name: string): void => {
    if (!full && !value.includes(name) && columns.some((c) => c.name === name)) onChange([...value, name])
  }
  const chips = useRef<HTMLDivElement>(null)
  // A chip that was moved or removed is re-rendered or gone, which drops keyboard focus; put it somewhere sensible.
  const refocus = useRef<{ field: string; control: 'earlier' | 'remove' } | null>(null)
  useLayoutEffect(() => {
    const want = refocus.current
    if (!want || !chips.current) return
    refocus.current = null
    const chip = [...chips.current.querySelectorAll<HTMLElement>('[data-field]')].find((el) => el.dataset.field === want.field)
    const target = chip?.querySelector<HTMLElement>(`[data-control="${want.control}"]`) ?? chip?.querySelector<HTMLElement>('[data-control="remove"]') ?? chips.current.querySelector<HTMLElement>('select:not(:disabled)')
    target?.focus()
  }, [value])
  const earlier = (i: number): void => {
    refocus.current = { field: value[i], control: 'earlier' }
    onChange(value.map((f, j) => (j === i - 1 ? value[i] : j === i ? value[i - 1] : f)))
  }
  const remove = (f: string): void => {
    // Focus the neighbouring chip's remove button, or the add list when none is left.
    const next = value[value.indexOf(f) + 1] ?? value[value.indexOf(f) - 1]
    refocus.current = next ? { field: next, control: 'remove' } : null
    onChange(value.filter((x) => x !== f))
    if (!next) requestAnimationFrame(() => chips.current?.querySelector<HTMLElement>('select:not(:disabled)')?.focus())
  }
  const missing = well.min - value.length
  return (
    <div
      className={`shelf multi ${value.length > 0 ? 'filled' : 'empty'} ${over ? 'over' : ''} ${dropState(dragging, columns, !full, value)}`}
      role="group"
      aria-label={well.label}
      onDragOver={(e) => {
        e.preventDefault()
        setOver(true)
      }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => {
        e.preventDefault()
        setOver(false)
        add(e.dataTransfer.getData('text/plain'))
      }}
    >
      <span className="shelf-label">
        {well.label}
        {missing > 0 && <span className="well-need"> · {missing} more needed</span>}
      </span>
      <div className="well-chips" ref={chips}>
        {value.map((f, i) => (
          <span className="well-chip" key={f} data-field={f}>
            <span className="name">{f}</span>
            {i > 0 && (
              <button type="button" data-control="earlier" aria-label={`Move ${f} earlier`} title="Move earlier" onClick={() => earlier(i)}>
                <Icon name="chevron-left" size={12} />
              </button>
            )}
            <button type="button" data-control="remove" aria-label={`Remove ${f}`} title="Remove" onClick={() => remove(f)}>
              <Icon name="close" size={12} />
            </button>
          </span>
        ))}
        <select value="" disabled={full} aria-label={`Add a field to ${well.label}`} onChange={(e) => e.target.value && add(e.target.value)}>
          <option value="">{full ? `Full (${well.max})` : '+ Add field'}</option>
          {columns
            .filter((c) => !value.includes(c.name))
            .map((c) => (
              <option key={c.name} value={c.name}>
                {c.name}
              </option>
            ))}
        </select>
      </div>
    </div>
  )
}

/**
 * While a field is dragged from the list: 'can-drop' on a shelf that would take it (the field is among its columns and
 * the shelf has room), 'no-drop' on one that would not. Empty when nothing is being dragged.
 */
function dropState(dragging: string | null, columns: ColumnInfo[], hasRoom = true, already: string[] = []): string {
  if (!dragging) return ''
  return hasRoom && columns.some((c) => c.name === dragging) && !already.includes(dragging) ? 'can-drop' : 'no-drop'
}

function Shelf({ label, value, columns, emptyLabel = 'None', dragging, onChange }: { label: string; value?: string; columns: ColumnInfo[]; emptyLabel?: string; dragging: string | null; onChange: (v?: string) => void }): React.JSX.Element {
  const [over, setOver] = useState(false)
  const labelId = useId()
  const column = value ? columns.find((c) => c.name === value) : undefined
  return (
    <label
      className={`shelf ${value ? 'filled' : 'empty'} ${over ? 'over' : ''} ${dropState(dragging, columns)}`}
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
      <span className="shelf-label" id={labelId}>
        {label}
      </span>
      <span className="shelf-body">
        {column && (
          <span className="glyph" aria-hidden>
            {kindGlyph(column.kind)}
          </span>
        )}
        <select aria-labelledby={labelId} value={value ?? ''} onChange={(e) => onChange(e.target.value || undefined)}>
          <option value="">{emptyLabel}</option>
          {columns.map((c) => (
            <option key={c.name} value={c.name}>
              {c.name}
            </option>
          ))}
        </select>
      </span>
    </label>
  )
}

