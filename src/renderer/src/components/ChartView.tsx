import * as echarts from 'echarts'
import { useEffect, useMemo, useRef, useState } from 'react'
import type { ChartResult, ChartSpec, DatasetInfo } from '../../../shared/types'
import { buildOption, shown, type ChartContext } from '../lib/chartOption'
import { density, full, measureLabel } from '../lib/format'
import { useDark } from '../lib/theme'

export interface ChartPick {
  /** The clicked x value (category, bin start or date). */
  x?: string | number
  x2?: number
  /** The clicked series name when the chart is split by color. */
  series?: string
}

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
  const host = useRef<HTMLDivElement>(null)
  const chart = useRef<echarts.ECharts | null>(null)
  const pick = useRef(onPick)
  pick.current = onPick
  const [result, setResult] = useState<ChartResult | null>(null)
  const resultRef = useRef<ChartResult | null>(null)
  resultRef.current = result
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(false)

  // Opacity is cosmetic: changing it must redraw, not re-run (and re-sample) the query.
  const key = JSON.stringify({ ...spec, opacity: undefined })
  const ready = useMemo(() => isReady(spec, dataset), [spec, dataset])
  const xKind = dataset.columns.find((c) => c.name === spec.x)?.kind
  const dictionaries = useMemo(() => dictionariesFor(spec, dataset), [spec, dataset])

  useEffect(() => {
    if (!ready) {
      setResult(null)
      setError(null)
      onResult?.(null)
      return
    }
    let cancelled = false
    setLoading(true)
    window.sightline
      .chart(spec)
      .then((r) => {
        if (cancelled) return
        setResult(r)
        setError(null)
        onResult?.(r)
      })
      .catch((e: unknown) => {
        if (cancelled) return
        setResult(null)
        setError(cleanError(e))
        onResult?.(null)
      })
      .finally(() => !cancelled && setLoading(false))
    return () => {
      cancelled = true
    }
    // dataset.columns changes when calculated fields are edited, which can change results for the same spec.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, ready, dataset.columns])

  useEffect(() => {
    if (view !== 'chart' || !host.current) return
    const inst = echarts.init(host.current, undefined, { renderer: 'canvas' })
    chart.current = inst
    inst.on('click', (p) => {
      const d = p as unknown as { name?: string; value?: unknown; seriesName?: string; dataIndex: number; componentType: string; seriesType?: string }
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
    if (handle) handle.current = { png: () => inst.getDataURL({ type: 'png', pixelRatio: 2, backgroundColor: dark ? '#1a1a19' : '#fcfcfb' }) }
    return () => {
      ro.disconnect()
      inst.dispose()
      chart.current = null
      if (handle) handle.current = null
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [view, spec.chart, spec.color, dark])

  useEffect(() => {
    if (view !== 'chart' || !chart.current || !result) return
    const option = buildOption(spec, result, { dark, xKind, ...dictionaries })
    chart.current.setOption(paper ? { ...option, animation: false } : option, true)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [result, dark, paper, view, spec.chart, spec.color, spec.agg, spec.y, spec.x, spec.opacity, xKind, dictionaries])

  const empty = ready && !loading && !error && result !== null && result.rows.length === 0

  return (
    <div className="chart-wrap">
      {view === 'chart' ? <div ref={host} className="chart-canvas" /> : <ResultTable spec={spec} result={result} dictionaries={dictionaries} />}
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

function isReady(spec: ChartSpec, ds: DatasetInfo): boolean {
  const has = (n?: string): boolean => !!n && ds.columns.some((c) => c.name === n)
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
