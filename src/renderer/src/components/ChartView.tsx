import * as echarts from 'echarts'
import type { EChartsOption } from 'echarts'
import { useEffect, useMemo, useRef, useState } from 'react'
import type { ChartResult, ChartSpec, DatasetInfo, Filter } from '../../../shared/types'
import { chartDef, isExtendedChart } from '../../../shared/charts/index.ts'
import { wellFields, wellsReady } from '../../../shared/charts/wells.ts'
import { queryOverlays } from '../../../shared/overlays.ts'
import { buildOption } from '../lib/chartOption'
import { CHART_RENDERERS, type ChartClick, type ChartPick, type ResultTableData } from '../lib/charts/index.ts'
import { chartAltText } from '../lib/chartSummary'
import { highlightOption } from '../lib/highlight'
import { chartTitle, density, full } from '../lib/format'
import { dictionariesFor, resultTableData, type Dictionaries } from '../lib/resultTable'
import { CHROME, resolveColors, useAppearance, useDark } from '../lib/theme'
import { isSuperseded, useQueryChannel } from '../lib/queryChannel'
import { ChartSkeleton } from './Skeleton'

export type { ChartPick }

export interface ChartHandle {
  png(): string | null
}

/** Where the user has panned / zoomed a map to. It carries over to redraws of the same map (new filters, another measure). */
interface MapView {
  /** What the view belongs to: the base map and the fields placing the data on it. A different one starts afresh. */
  key: string
  zoom?: number
  center?: number[]
  /** The part of the world the first draw of these points fitted; kept so the zoom and centre keep their meaning. */
  bounds?: unknown
}

/** The map option's component that pans and zooms: the geo of a points map, the series of a region map. */
function roamer(option: { geo?: unknown; series?: unknown }): Record<string, unknown> | undefined {
  const geo = (Array.isArray(option.geo) ? option.geo[0] : option.geo) as Record<string, unknown> | undefined
  if (geo) return geo
  const series = (Array.isArray(option.series) ? option.series : []) as Record<string, unknown>[]
  return series.find((s) => s.type === 'map')
}

/** What a map is placed by: its base map (a region map's scope can change with its data) and the fields it plots. */
function mapViewKey(spec: ChartSpec, target: Record<string, unknown>): string {
  return JSON.stringify([target.map, spec.x ?? null, wellFields(spec, 'lat'), wellFields(spec, 'lon')])
}

/** Draws a map keeping the view the user has panned / zoomed to, as long as it is still the same map. */
function keepMapView(spec: ChartSpec, option: EChartsOption, view: React.MutableRefObject<MapView | null>): EChartsOption {
  const target = roamer(option as { geo?: unknown; series?: unknown })
  // A placeholder ('Loading map…') has nothing to pan; the view waits for the real map.
  if (!target) return option
  const key = mapViewKey(spec, target)
  const kept = view.current
  if (!kept || kept.key !== key) {
    view.current = { key, bounds: target.boundingCoords }
    return option
  }
  if (kept.zoom !== undefined) target.zoom = kept.zoom
  if (kept.center) target.center = kept.center
  if (kept.bounds !== undefined) target.boundingCoords = kept.bounds
  return option
}

/** Remembers where the map was panned / zoomed to (ECharts keeps it in the live option). */
function rememberMapView(inst: echarts.ECharts, view: React.MutableRefObject<MapView | null>): void {
  const live = roamer(inst.getOption() as { geo?: unknown; series?: unknown })
  if (!live || !view.current) return
  const { zoom, center } = live as { zoom?: number; center?: number[] }
  view.current = { ...view.current, zoom, center: Array.isArray(center) ? [...center] : undefined }
}

interface Props {
  spec: ChartSpec
  dataset: DatasetInfo
  view?: 'chart' | 'table'
  onPick?: (pick: ChartPick) => void
  onResult?: (result: ChartResult | null) => void
  handle?: React.MutableRefObject<ChartHandle | null>
  /** Render for paper (PDF export): light colors and no animation, whatever the system theme. */
  paper?: boolean
  /** What the chart is called where it sits (a dashboard card's title); defaults to the generated title of the spec. */
  title?: string
  /** A height in px the user has dragged the chart to; without it the chart takes the height its container gives (see styles.css). */
  height?: number
  /** Offered in the "no rows match" message when the chart has filters: removes them all. */
  onClearFilters?: () => void
  /** What a dashboard card is asked to highlight (#59): the marks that do not match these filters are dimmed. Never drawn on paper. */
  highlight?: Filter[]
}

/** How far the width has to change before the chart is redrawn: labels are laid out for the width they have. */
const REDRAW_WIDTH_STEP = 12

export function ChartView({ spec, dataset, view = 'chart', onPick, onResult, handle, paper = false, title, height, onClearFilters, highlight }: Props): React.JSX.Element {
  const dark = useDark() && !paper
  const appearance = useAppearance()
  const colors = useMemo(() => resolveColors(appearance, dark ? 'dark' : 'light'), [appearance, dark])
  const host = useRef<HTMLDivElement>(null)
  const chart = useRef<echarts.ECharts | null>(null)
  const pick = useRef(onPick)
  pick.current = onPick
  const [result, setResult] = useState<ChartResult | null>(null)
  const resultRef = useRef<ChartResult | null>(null)
  resultRef.current = result
  // The click handler is bound once per chart type; it reads the latest spec (wells may have changed) through this.
  const specRef = useRef(spec)
  specRef.current = spec
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(false)
  const channel = useQueryChannel('chart')

  // Opacity and constant reference lines are cosmetic: changing them must redraw, not re-run (and re-sample) the query.
  const forQuery = queryOverlays(spec)
  const key = JSON.stringify({ ...spec, opacity: undefined, trend: forQuery.trend || undefined, forecast: forQuery.forecast || undefined, refLines: forQuery.refLines.length > 0 ? forQuery.refLines : undefined })
  const overlaysKey = JSON.stringify([spec.trend ?? null, spec.forecast ?? null, spec.refLines ?? null])
  // The spec `result` was computed for. While a newer spec is loading, the old result stays on screen but is never
  // drawn (or tabulated) as if it belonged to the new spec.
  const resultKey = useRef<string | null>(null)
  const mapView = useRef<MapView | null>(null)
  // The width the chart was last laid out for. Resizing scales the drawing at once; once the width has settled the option
  // is rebuilt for it (`widthTick` is what triggers that), so axis labels show as much text as the new width allows.
  const drawnWidth = useRef<number | undefined>(undefined)
  const [widthTick, setWidthTick] = useState(0)
  const ready = useMemo(() => isReady(spec, dataset), [spec, dataset])
  const xKind = dataset.columns.find((c) => c.name === spec.x)?.kind
  const dictionaries = useMemo(() => dictionariesFor(spec, dataset), [spec, dataset])
  // Extended charts read their multi-field wells and options when drawing, so changes to them redraw.
  const wellsKey = JSON.stringify(spec.wells ?? null)
  const optionsKey = JSON.stringify(spec.options ?? null)
  // Dashboard cards pass a fresh array on every render; what the highlight says is what redraws the chart.
  const highlightKey = JSON.stringify(highlight ?? null)

  useEffect(() => {
    if (!ready) {
      setResult(null)
      resultKey.current = null
      setError(null)
      setLoading(false)
      onResult?.(null)
      return
    }
    // Each run asks for its answer on this chart's channel, so the main process interrupts the previous (now stale)
    // query instead of letting it run on, and the cleanup below does the same when the chart goes away.
    let cancelled = false
    setLoading(true)
    window.sightline
      .chart(spec, channel)
      .then((r) => {
        if (cancelled) return
        setResult(r)
        resultKey.current = key
        setError(null)
        onResult?.(r)
        setLoading(false)
      })
      .catch((e: unknown) => {
        // A request replaced by a newer one is not a failure; the newer one owns the state from here on.
        if (cancelled || isSuperseded(e)) return
        setResult(null)
        resultKey.current = null
        setError(cleanError(e))
        onResult?.(null)
        setLoading(false)
      })
    return () => {
      cancelled = true
      window.sightline.cancelQueries(channel)
    }
    // dataset.columns changes when calculated fields are edited, which can change results for the same spec.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, ready, dataset.columns])

  useEffect(() => {
    if (view !== 'chart' || !host.current) return
    const inst = echarts.init(host.current, undefined, { renderer: 'canvas' })
    chart.current = inst
    if (spec.chart !== 'map') mapView.current = null
    inst.on('click', (p) => {
      const d = p as unknown as ChartClick
      // Extended chart types decide for themselves what a click selects.
      if (isExtendedChart(spec.chart)) {
        const res = resultRef.current
        const picked = res ? CHART_RENDERERS[spec.chart].pick?.(d, res, specRef.current) : null
        if (picked) pick.current?.(picked)
        return
      }
      if (d.componentType !== 'series' || d.seriesType === 'scatter') return
      const series = spec.color ? d.seriesName : undefined
      if (spec.chart === 'histogram') {
        const edges = [...new Map((resultRef.current?.rows ?? []).map((r) => [r.x as number, r.x2 as number])).entries()].sort((a, b) => a[0] - b[0])
        const edge = edges[d.dataIndex]
        if (edge) pick.current?.({ x: edge[0], x2: edge[1], series })
        return
      }
      if (spec.chart === 'heatmap') {
        const v = d.value as [number, number, number]
        const o = inst.getOption() as { xAxis: { data: string[] }[]; yAxis: { data: string[] }[] }
        pick.current?.({ x: o.xAxis[0].data[v[0]], series: o.yAxis[0].data[v[1]] })
        return
      }
      if (spec.chart === 'waterfall' || spec.chart === 'funnel') {
        // The total bar and a folded "Other" group aren't single values of X, so there is nothing to filter on.
        if (d.seriesName === 'Total' && spec.chart === 'waterfall') return
        if (d.name === 'Other' && resultRef.current?.truncated) return
      }
      if (spec.chart === 'calendar') {
        const v = d.value as [string, number]
        pick.current?.({ x: v[0] })
        return
      }
      if (d.name !== undefined) pick.current?.({ x: d.name, series })
    })
    // Panning and zooming a map is remembered, so redrawing it for new filters or another measure does not reset the view.
    inst.on('georoam', () => rememberMapView(inst, mapView))
    const el = host.current
    drawnWidth.current = el.clientWidth
    let settle: ReturnType<typeof setTimeout> | undefined
    const ro = new ResizeObserver(() => {
      inst.resize()
      clearTimeout(settle)
      settle = setTimeout(() => {
        if (drawnWidth.current !== undefined && Math.abs(el.clientWidth - drawnWidth.current) < REDRAW_WIDTH_STEP) return
        drawnWidth.current = el.clientWidth
        setWidthTick((n) => n + 1)
      }, 150)
    })
    ro.observe(el)
    if (handle) handle.current = { png: () => inst.getDataURL({ type: 'png', pixelRatio: 2, backgroundColor: CHROME[dark ? 'dark' : 'light'].surface }) }
    return () => {
      clearTimeout(settle)
      ro.disconnect()
      inst.dispose()
      chart.current = null
      if (handle) handle.current = null
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [view, spec.chart, spec.color, dark])

  useEffect(() => {
    if (view !== 'chart' || !chart.current || !result || resultKey.current !== key) return
    // A renderer or ECharts that throws is reported like a failed query, so the rest of the card stays usable.
    try {
      let option = buildOption(spec, result, { dark, colors, xKind, width: drawnWidth.current, ...dictionaries })
      if (spec.chart === 'map') option = keepMapView(spec, option, mapView)
      if (highlight && !paper && !isExtendedChart(spec.chart)) option = highlightOption(option, spec, dataset.columns, highlight)
      chart.current.setOption(paper ? { ...option, animation: false } : option, true)
      setError(null)
    } catch (e) {
      console.error('Could not draw the chart', e)
      chart.current.clear()
      setError(`This chart couldn’t be drawn: ${cleanError(e)}`)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [result, dark, colors, paper, view, spec.chart, spec.color, spec.agg, spec.y, spec.x, spec.sort, spec.opacity, wellsKey, optionsKey, overlaysKey, xKind, dictionaries, widthTick, highlightKey])

  const empty = ready && !loading && !error && result !== null && result.rows.length === 0
  const shown = resultKey.current === key ? result : null
  const name = (title ?? '').trim() || chartTitle(spec)
  // What a screen reader says for the canvas: the kind of chart, its fields and a one-line reading of the drawn
  // result (see lib/chartSummary.ts). While a newer spec loads it describes the spec only, never the stale result.
  const altText = useMemo(
    () => {
      let table: ResultTableData | null = null
      try {
        table = shown ? resultTableData(spec, shown, dictionaries) : null
      } catch {
        // The label is a courtesy; a table that cannot be built must not stop the chart from drawing.
      }
      return chartAltText(spec, table, { title: name, result: shown })
    },
    // `key` stands for the spec; dashboard cards pass a fresh spec object on every render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [key, shown, dictionaries, name]
  )

  return (
    <div className="chart-wrap" style={height ? { height, minHeight: height, flex: 'none' } : undefined}>
      {view === 'chart' ? (
        <div
          ref={host}
          className="chart-canvas"
          role="img"
          aria-label={!ready ? `${altText} Not drawn yet: ${prompt(spec)}` : error ? `${altText} Not drawn: ${error}` : altText}
        />
      ) : (
        <ResultTable spec={spec} result={shown} dictionaries={dictionaries} title={name} />
      )}
      {!ready && <div className="chart-msg">{prompt(spec)}</div>}
      {error && (
        <div className="chart-msg error" role="alert">
          {error}
        </div>
      )}
      {empty && (
        <div className="chart-msg">
          <div className="chart-empty">
            <strong>No rows match the current filters.</strong>
            <span className="muted small-text">{spec.filters.length > 0 ? 'Remove a filter, or clear them all, to see the data again.' : 'The chart has no data to draw.'}</span>
            {onClearFilters && spec.filters.length > 0 && (
              <button className="btn small" onClick={onClearFilters}>
                Clear filters
              </button>
            )}
          </div>
        </div>
      )}
      {/* First load of this chart: a skeleton keeps the card's size. A redraw of a chart that is already shown keeps it on screen and shows the spinner. */}
      {loading && !shown && <ChartSkeleton />}
      {loading && <div className="chart-loading" role="status" aria-label="Loading" />}
    </div>
  )
}

function ResultTable({ spec, result, dictionaries, title }: { spec: ChartSpec; result: ChartResult | null; dictionaries: Dictionaries; title: string }): React.JSX.Element {
  if (!result) return <div className="chart-canvas" />
  // The same table data is what Explore exports, so the files match this view.
  return <DataTable data={resultTableData(spec, result, dictionaries)} densities={spec.chart === 'density'} title={title} />
}

/**
 * The Table view of a chart. The first 500 rows are shown; an export has them all. It is the keyboard- and screen-reader
 * equivalent of the canvas (see lib/chartSummary.ts), so it is a named region that can take focus to be scrolled with
 * the arrow keys, and the table is captioned with the chart's title.
 */
function DataTable({ data, densities, title }: { data: ResultTableData; densities?: boolean; title: string }): React.JSX.Element {
  const last = data.columns.length - 1
  const cell = (v: string | number | null, col: number): string =>
    v === null ? (data.columns[col]?.numeric ? '–' : '(null)') : typeof v === 'number' ? (densities && col === last ? density(v) : full(v)) : v
  return (
    <div className="chart-table" role="region" aria-label={`${title}: data table`} tabIndex={0}>
      <table className="grid">
        <caption className="sr-only">{title}</caption>
        <thead>
          <tr>
            {data.columns.map((c, i) => (
              <th key={i} scope="col" className={c.numeric ? 'num' : undefined}>
                {c.label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {data.rows.slice(0, 500).map((r, i) => (
            <tr key={i}>
              {r.map((v, j) => (
                <td key={j} className={data.columns[j]?.numeric ? 'num' : undefined}>
                  {cell(v, j)}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

function isReady(spec: ChartSpec, ds: DatasetInfo): boolean {
  const has = (n?: string): boolean => !!n && ds.columns.some((c) => c.name === n)
  const def = chartDef(spec.chart)
  if (def) return wellsReady(spec, def, ds.columns)
  switch (spec.chart) {
    case 'histogram':
    case 'density':
      return has(spec.x)
    case 'scatter':
      return has(spec.x) && has(spec.y)
    case 'bubble':
      return has(spec.x) && has(spec.y) && has(spec.size)
    case 'heatmap':
      return has(spec.x) && has(spec.color)
    case 'waterfall':
    case 'funnel':
      return has(spec.x)
    case 'calendar':
      return ds.columns.some((c) => c.name === spec.x && c.kind === 'temporal')
    default:
      return true
  }
}

function prompt(spec: ChartSpec): string {
  const def = chartDef(spec.chart)
  if (def) return def.status === 'ready' ? def.prompt : `${def.label} charts are not available yet. Their field wells are shown so they can be tried out.`
  switch (spec.chart) {
    case 'histogram':
      return 'Choose a numeric field for X to see its distribution.'
    case 'density':
      return 'Choose a numeric field for X to see its smoothed distribution.'
    case 'scatter':
      return 'Choose numeric fields for X and Y.'
    case 'bubble':
      return 'Choose numeric fields for X, Y and Size.'
    case 'heatmap':
      return 'Choose a field for X and a field for Rows.'
    case 'waterfall':
      return 'Choose a category or date field for the steps.'
    case 'funnel':
      return 'Choose a field for the stages.'
    case 'calendar':
      return 'Choose a date field for X to see its days.'
    default:
      return ''
  }
}

function cleanError(e: unknown): string {
  const m = e instanceof Error ? e.message : String(e)
  return m.replace(/^Error invoking remote method '[^']+': (Error: )?/, '')
}
