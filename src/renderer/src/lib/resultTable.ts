// The Table view of a chart result as plain data: column headings and cell values. The Table view draws it and the
// Explore export writes it, so a file always holds what the user sees (code labels instead of numbers, the same headings).
import { codeText } from '../../../shared/codes.ts'
import { isExtendedChart } from '../../../shared/charts/index.ts'
import { periodLabel } from '../../../shared/forecast.ts'
import type { ChartResult, ChartSpec, DatasetInfo } from '../../../shared/types.ts'
import type { ChartContext } from './chartKit.ts'
import { CHART_RENDERERS, type ResultTableData } from './charts/index.ts'
import { defaultTable } from './charts/table.ts'
import { measureLabel } from './format.ts'

export type Dictionaries = Pick<ChartContext, 'xCoded' | 'colorLabels' | 'xAxisLabels' | 'yAxisLabels'>

const MEASURE_AGGS = new Set(['avg', 'median', 'min', 'max'])

/**
 * Which dictionaries a chart needs. The server already returns labels for a code used as a category or color; the
 * rest (a code on a numeric axis, or the average of a code) is still a number and is named by the renderer.
 */
export function dictionariesFor(spec: ChartSpec, ds: DatasetInfo): Dictionaries {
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

/** A number as its dictionary label when it has one ("Medium", "1.7 (≈ Medium)"), else the number itself. */
const named = (v: number | null, labels?: string[]): string | number | null => (v !== null && labels ? (codeText(v, labels) ?? v) : v)

/** The Table view of the chart types drawn by hand-written code in db.ts and chartOption.ts. */
function legacyTable(spec: ChartSpec, res: ChartResult, dict: Dictionaries): ResultTableData {
  const hist = spec.chart === 'histogram'
  const bubble = spec.chart === 'bubble'
  const hasColor = res.rows.some((r) => r.c !== undefined)
  const columns: ResultTableData['columns'] = [
    { label: hist ? `${spec.x} (from)` : (spec.x ?? 'All') },
    ...(hist ? [{ label: `${spec.x} (to)` }] : []),
    ...(hasColor ? [{ label: spec.color ?? 'Color' }] : []),
    { label: hist ? 'Rows' : spec.chart === 'scatter' || bubble ? (spec.y ?? 'Y') : spec.chart === 'density' ? 'Density' : measureLabel(spec), numeric: true },
    ...(bubble ? [{ label: spec.size ?? 'Size', numeric: true }] : [])
  ]
  return {
    columns,
    rows: res.rows.map((r) => [
      typeof r.x === 'number' ? named(r.x, dict.xAxisLabels) : (r.x ?? '(null)'),
      ...(hist ? [r.x2 ?? null] : []),
      ...(hasColor ? [r.c ?? null] : []),
      named(r.y, dict.yAxisLabels),
      ...(bubble ? [r.s ?? null] : [])
    ])
  }
}

/**
 * What the Table view lists for a result: every row, however many the view shows at once. Only real data: a forecast is an
 * estimate and is never in this table, so the Table view and the exports built from it hold nothing that was not measured.
 */
export function resultTableData(spec: ChartSpec, res: ChartResult, dict: Dictionaries): ResultTableData {
  return isExtendedChart(spec.chart) ? (CHART_RENDERERS[spec.chart].table?.(spec, res) ?? defaultTable(spec, res)) : legacyTable(spec, res, dict)
}

/** True when the result holds a forecast that can be added to an export (the spec asks for one and a series could be forecast). */
export const hasForecastRows = (spec: ChartSpec, res: ChartResult | null): boolean => spec.forecast === true && spec.chart === 'line' && (res?.forecast?.bands.length ?? 0) > 0

/**
 * The result table with the forecast added, for an export the user asked to include it in. Every row gets a "Kind" column
 * (Actual / Forecast) and the interval's ends, which only forecast rows fill in, so the estimates can never be mistaken for
 * data once the file is out of Sightline. The line chart's table is X, [color], measure; forecast rows follow the real ones.
 */
export function withForecastRows(table: ResultTableData, spec: ChartSpec, res: ChartResult): ResultTableData {
  const bands = hasForecastRows(spec, res) ? (res.forecast?.bands ?? []) : []
  if (bands.length === 0) return table
  const level = Math.round((bands[0]?.level ?? 0.95) * 100)
  const hasColor = res.rows.some((r) => r.c !== undefined)
  return {
    columns: [...table.columns, { label: 'Kind' }, { label: `Forecast lower (${level}%)`, numeric: true }, { label: `Forecast upper (${level}%)`, numeric: true }],
    rows: [
      ...table.rows.map((r) => [...r, 'Actual', null, null]),
      ...bands.flatMap((b) => b.points.map((p) => [periodLabel(p.x), ...(hasColor ? [b.c ?? null] : []), p.y, 'Forecast', p.lo, p.hi]))
    ]
  }
}
