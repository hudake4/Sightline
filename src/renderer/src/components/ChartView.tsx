import * as echarts from 'echarts'
import { useEffect, useMemo, useRef, useState } from 'react'
import type { ChartResult, ChartSpec, DatasetInfo } from '../../../shared/types'
import { chartDef, isExtendedChart } from '../../../shared/charts/index.ts'
import { wellsReady } from '../../../shared/charts/wells.ts'
import { buildOption, shown, type ChartContext } from '../lib/chartOption'
import { CHART_RENDERERS, type ChartClick, type ChartPick, type ResultTableData } from '../lib/charts/index.ts'
import { defaultTable } from '../lib/charts/table'
import { density, full, measureLabel } from '../lib/format'
import { CHROME, resolveColors, useAppearance, useDark } from '../lib/theme'
import { isSuperseded, useQueryChannel } from '../lib/queryChannel'

export type { ChartPick }

export interface ChartHandle {
  png(): string | null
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
}

export function ChartView({ spec, dataset, view = 'chart', onPick, onResult, handle, paper = false }: Props): React.JSX.Element {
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

  // Opacity is cosmetic: changing it must redraw, not re-run (and re-sample) the query.
  const key = JSON.stringify({ ...spec, opacity: undefined })
  // The spec `result` was computed for. While a newer spec is loading, the old result stays on screen but is never
  // drawn (or tabulated) as if it belonged to the new spec.
  const resultKey = useRef<string | null>(null)
  const ready = useMemo(() => isReady(spec, dataset), [spec, dataset])
  const xKind = dataset.columns.find((c) => c.name === spec.x)?.kind
  const dictionaries = useMemo(() => dictionariesFor(spec, dataset), [spec, dataset])
  // Extended charts read their multi-field wells and options when drawing, so changes to them redraw.
  const wellsKey = JSON.stringify(spec.wells ?? null)
  const optionsKey = JSON.stringify(spec.options ?? null)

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
    const ro = new ResizeObserver(() => inst.resize())
    ro.observe(host.current)
    if (handle) handle.current = { png: () => inst.getDataURL({ type: 'png', pixelRatio: 2, backgroundColor: CHROME[dark ? 'dark' : 'light'].surface }) }
    return () => {
      ro.disconnect()
      inst.dispose()
      chart.current = null
      if (handle) handle.current = null
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [view, spec.chart, spec.color, dark])

  useEffect(() => {
    if (view !== 'chart' || !chart.current || !result || resultKey.current !== key) return
    const option = buildOption(spec, result, { dark, colors, xKind, ...dictionaries })
    chart.current.setOption(paper ? { ...option, animation: false } : option, true)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [result, dark, colors, paper, view, spec.chart, spec.color, spec.agg, spec.y, spec.x, spec.opacity, wellsKey, optionsKey, xKind, dictionaries])

  const empty = ready && !loading && !error && result !== null && result.rows.length === 0

  return (
    <div className="chart-wrap">
      {view === 'chart' ? <div ref={host} className="chart-canvas" /> : <ResultTable spec={spec} result={resultKey.current === key ? result : null} dictionaries={dictionaries} />}
      {!ready && <div className="chart-msg">{prompt(spec)}</div>}
      {error && <div className="chart-msg error">{error}</div>}
      {empty && <div className="chart-msg">No rows match the current filters.</div>}
      {loading && <div className="chart-loading" aria-label="Loading" />}
    </div>
  )
}

type Dictionaries = Pick<ChartContext, 'xCoded' | 'colorLabels' | 'xAxisLabels' | 'yAxisLabels'>

const MEASURE_AGGS = new Set(['avg', 'median', 'min', 'max'])

/**
 * Which dictionaries a chart needs. The server already returns labels for a code used as a category or color; the
 * rest (a code on a numeric axis, or the average of a code) is still a number and is named by the renderer.
 */
function dictionariesFor(spec: ChartSpec, ds: DatasetInfo): Dictionaries {
  const coded = (n?: string): string[] | undefined => ds.columns.find((c) => c.name === n)?.coded?.labels
  // Extended charts get their categories as labels from the server; only a coded color field names its series.
  if (isExtendedChart(spec.chart)) return { colorLabels: coded(spec.color) }
  const aggregated = spec.chart !== 'scatter' && spec.chart !== 'histogram'
  const yMeasure = spec.chart === 'scatter' || MEASURE_AGGS.has(spec.agg)
  return {
    xCoded: aggregated && !!coded(spec.x),
    colorLabels: coded(spec.color),
    xAxisLabels: spec.chart === 'scatter' ? coded(spec.x) : undefined,
    yAxisLabels: (spec.chart === 'scatter' || spec.chart === 'bar' || spec.chart === 'line' || spec.chart === 'area') && yMeasure ? coded(spec.y) : undefined
  }
}

function ResultTable({ spec, result, dictionaries }: { spec: ChartSpec; result: ChartResult | null; dictionaries: Dictionaries }): React.JSX.Element {
  if (!result) return <div className="chart-canvas" />
  if (isExtendedChart(spec.chart)) return <DataTable data={CHART_RENDERERS[spec.chart].table?.(spec, result) ?? defaultTable(spec, result)} />
  const hasColor = result.rows.some((r) => r.c !== undefined)
  const hist = spec.chart === 'histogram'
  const bubble = spec.chart === 'bubble'
  return (
    <div className="chart-table">
      <table className="grid">
        <thead>
          <tr>
            <th>{hist ? `${spec.x} (from)` : (spec.x ?? 'All')}</th>
            {hist && <th>{spec.x} (to)</th>}
            {hasColor && <th>{spec.color}</th>}
            <th className="num">{hist ? 'Rows' : spec.chart === 'scatter' || bubble ? spec.y : spec.chart === 'density' ? 'Density' : measureLabel(spec)}</th>
            {bubble && <th className="num">{spec.size}</th>}
          </tr>
        </thead>
        <tbody>
          {result.rows.slice(0, 500).map((r, i) => (
            <tr key={i}>
              <td>{typeof r.x === 'number' ? shown(r.x, dictionaries.xAxisLabels) : (r.x ?? '(null)')}</td>
              {hist && <td>{full(r.x2)}</td>}
              {hasColor && <td>{r.c}</td>}
              <td className="num">{r.y !== null && dictionaries.yAxisLabels ? shown(r.y, dictionaries.yAxisLabels) : spec.chart === 'density' ? density(r.y) : full(r.y)}</td>
              {bubble && <td className="num">{full(r.s)}</td>}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

/** The Table view of an extended chart. */
function DataTable({ data }: { data: ResultTableData }): React.JSX.Element {
  const cell = (v: string | number | null, numeric?: boolean): string => (v === null ? (numeric ? '–' : '(null)') : typeof v === 'number' ? full(v) : v)
  return (
    <div className="chart-table">
      <table className="grid">
        <thead>
          <tr>
            {data.columns.map((c, i) => (
              <th key={i} className={c.numeric ? 'num' : undefined}>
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
                  {cell(v, data.columns[j]?.numeric)}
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
