// The text alternative of a chart (issue #47). A chart is a canvas drawing a screen reader cannot read, so the canvas
// gets an aria-label that says what kind of chart it is, which fields it uses and, in one sentence, what it shows
// (the number of marks, the highest and lowest, the range). The sentence is worked out from the same table data the
// Table view lists, so it holds for every chart type and never disagrees with the Table view, which stays the
// keyboard-reachable equivalent with every value.
//
// Pure functions (no DOM, no ECharts) so test scripts can run them.
import { chartDef } from '../../../shared/charts/index.ts'
import { periodLabel } from '../../../shared/forecast.ts'
import { activeOverlays, forecastName, REF_NAME, trendName } from '../../../shared/overlays.ts'
import type { ChartResult, ChartSpec, LegacyChartType } from '../../../shared/types.ts'
import type { ResultTableData } from './charts/types.ts'
import { chartTitle, density, full } from './format.ts'

const LEGACY_LABEL: Record<LegacyChartType, string> = {
  bar: 'bar',
  line: 'line',
  area: 'area',
  scatter: 'scatter',
  bubble: 'bubble',
  histogram: 'histogram',
  density: 'density',
  pie: 'pie',
  heatmap: 'heatmap',
  waterfall: 'waterfall',
  funnel: 'funnel',
  calendar: 'calendar heatmap'
}

/** The chart's kind as it is said aloud: 'bar', 'sankey', 'scatter matrix'... */
export function chartTypeLabel(spec: Pick<ChartSpec, 'chart'>): string {
  const def = chartDef(spec.chart)
  return def ? def.label.toLowerCase() : (LEGACY_LABEL[spec.chart as LegacyChartType] ?? spec.chart)
}

/** Every field the chart reads (X, Y, Color, Size, then the multi-field wells), once each, in shelf order. */
export function chartFields(spec: ChartSpec): string[] {
  const all = [spec.x, spec.y, spec.color, spec.size, ...Object.values(spec.wells ?? {}).flat()]
  return [...new Set(all.filter((f): f is string => !!f))]
}

/** Chart types whose first column is always a label, even when the labels are numbers (a bar chart by year). */
const LABELLED = new Set(['bar', 'line', 'area', 'pie', 'heatmap', 'waterfall', 'funnel', 'calendar', 'kpi'])

/** What one mark is called, in the singular and the plural. */
const NOUN: Partial<Record<string, [string, string]>> = {
  bar: ['category', 'categories'],
  pie: ['slice', 'slices'],
  waterfall: ['step', 'steps'],
  funnel: ['stage', 'stages'],
  line: ['point', 'points'],
  area: ['point', 'points'],
  scatter: ['point', 'points'],
  bubble: ['point', 'points'],
  heatmap: ['cell', 'cells'],
  calendar: ['day', 'days'],
  histogram: ['bin', 'bins'],
  density: ['point', 'points'],
  sankey: ['flow', 'flows'],
  sunburst: ['segment', 'segments']
}

const plural = (n: number, noun: [string, string] = ['row', 'rows']): string => `${n.toLocaleString('en-US')} ${n === 1 ? noun[0] : noun[1]}`

/** Whether a column holds numbers: every filled cell is one, and at least one cell is filled. */
function numericColumns(table: ResultTableData, labelled: boolean): number[] {
  const out: number[] = []
  table.columns.forEach((_, c) => {
    if (labelled && c === 0) return
    let any = false
    for (const r of table.rows) {
      const v = r[c]
      if (v === null || v === undefined) continue
      if (typeof v !== 'number') return
      any = true
    }
    if (any) out.push(c)
  })
  return out
}

/**
 * One or two sentences on what a chart shows, from its Table view's data. Says nothing it cannot back up: an empty
 * result is reported as such, and a chart type with no obvious reading falls back to the number of rows and the
 * range of each numeric column.
 */
export function summarizeTable(spec: ChartSpec, table: ResultTableData, result?: Pick<ChartResult, 'truncated'> | null): string {
  const rows = table.rows
  if (rows.length === 0) return 'No rows match the current filters.'
  const last = table.columns.length - 1
  const fmt = (v: number, col: number): string => (spec.chart === 'density' && col === last ? density(v) : full(v))
  const label = (r: ResultTableData['rows'][number], numeric: number[]): string =>
    r
      .map((v, c) => (numeric.includes(c) ? null : v === null ? '(null)' : String(v)))
      .filter((v): v is string => v !== null)
      .join(', ')
  const num = numericColumns(table, LABELLED.has(spec.chart))
  const noun = NOUN[spec.chart]
  const cut = result?.truncated ? ' Some categories were grouped or points sampled.' : ''

  // A single headline number.
  if (spec.chart === 'kpi') {
    const at = rows[rows.length - 1]
    const v = at[1]
    const when = rows.length > 1 || at[0] !== 'All' ? `${at[0]}: ` : ''
    return `${when}${table.columns[1]?.label ?? 'Value'} ${typeof v === 'number' ? full(v) : '(none)'}.`
  }

  // Binned counts and smoothed curves: where the distribution peaks.
  if ((spec.chart === 'histogram' || spec.chart === 'density') && num.length > 0) {
    const col = num[num.length - 1]
    const peak = rows.reduce((best, r) => ((r[col] as number | null) ?? -Infinity) > ((best[col] as number | null) ?? -Infinity) ? r : best)
    const xs = rows.map((r) => r[0]).filter((v): v is number => typeof v === 'number')
    const ends = rows.map((r) => (spec.chart === 'histogram' ? r[1] : r[0])).filter((v): v is number => typeof v === 'number')
    const range = xs.length && ends.length ? ` from ${fmt(Math.min(...xs), 0)} to ${fmt(Math.max(...ends), 0)}` : ''
    const where =
      spec.chart === 'histogram'
        ? `the tallest bin holds ${fmt(peak[col] as number, col)} rows, between ${full(peak[0] as number)} and ${full(peak[1] as number)}`
        : `it peaks near ${full(peak[0] as number)}`
    return `${plural(rows.length, noun)}${range}; ${where}.${cut}`
  }

  // One measure against labels: the highest and the lowest.
  const measure = num[num.length - 1]
  if (num.length === 1 && table.columns.length > 1 && measure === last) {
    const named = rows.filter((r) => typeof r[measure] === 'number')
    let hi = named[0]
    let lo = named[0]
    for (const r of named) {
      if ((r[measure] as number) > (hi[measure] as number)) hi = r
      if ((r[measure] as number) < (lo[measure] as number)) lo = r
    }
    const mark = (r: typeof hi): string => `${label(r, num) || 'All'} (${fmt(r[measure] as number, measure)})`
    const trend = spec.chart === 'line' || spec.chart === 'area'
    const flow = trend && named.length > 1 ? ` From ${mark(named[0])} to ${mark(named[named.length - 1])}.` : ''
    const head = named.length === 1 ? `${plural(rows.length, noun)}: ${mark(hi)}.` : `${plural(rows.length, noun)}; highest ${mark(hi)}, lowest ${mark(lo)}.`
    return `${head}${flow}${cut}`
  }

  // Several numeric columns (a scatter, a radar, OHLC...): the range of each.
  if (num.length > 0) {
    const shown = num.slice(0, 4).map((c) => {
      const vals = rows.map((r) => r[c]).filter((v): v is number => typeof v === 'number')
      const lo = Math.min(...vals)
      const hi = Math.max(...vals)
      return `${table.columns[c].label} ${lo === hi ? `is ${fmt(lo, c)}` : `from ${fmt(lo, c)} to ${fmt(hi, c)}`}`
    })
    const more = num.length > 4 ? `; ${num.length - 4} more columns in the Table view` : ''
    return `${plural(rows.length, noun)}; ${shown.join('; ')}${more}.${cut}`
  }
  return `${plural(rows.length, noun)}.${cut}`
}

/**
 * The aria-label of a chart: its kind, title and fields, then what it shows. `title` is what the chart is called where
 * it sits (a dashboard card's own title); it defaults to the chart's generated title. Without a table (nothing has been
 * drawn yet) it still says what the chart is meant to show.
 */
export function chartAltText(spec: ChartSpec, table: ResultTableData | null, opts: { title?: string; result?: Pick<ChartResult, 'truncated' | 'trend' | 'reference' | 'forecast'> | null } = {}): string {
  const title = (opts.title ?? '').trim() || chartTitle(spec)
  const fields = chartFields(spec)
  const parts = [`${title} (${chartTypeLabel(spec)} chart).`]
  if (fields.length > 0) parts.push(`Fields: ${fields.join(', ')}.`)
  if (table) parts.push(summarizeTable(spec, table, opts.result))
  if (table) {
    const lines = overlaySummary(spec, opts.result)
    if (lines) parts.push(lines)
  }
  return parts.join(' ')
}

/**
 * What the trend and reference lines say, for the text alternative: each trend's direction and R², and the level of every
 * reference line. Empty when the chart draws none (the result is what the query could fit, so it only holds what applies).
 */
export function overlaySummary(spec: ChartSpec, result?: Pick<ChartResult, 'trend' | 'reference' | 'forecast'> | null): string {
  const out: string[] = []
  const active = activeOverlays(spec, spec.x ? { kind: 'numeric' } : undefined)
  for (const t of active.trend ? (result?.trend ?? []) : []) {
    const direction = t.y1 > t.y0 ? 'rises' : t.y1 < t.y0 ? 'falls' : 'is flat'
    out.push(`${trendName(t.c, null)} ${direction}${t.r2 === null ? '' : `, R² ${t.r2.toFixed(2)}`}.`)
  }
  // The result only holds a forecast when the chart could draw one (see `activeOverlays`, which a summary cannot ask: it has no column kinds).
  const forecast = spec.forecast === true && spec.chart === 'line' ? result?.forecast : undefined
  for (const b of forecast?.bands ?? []) {
    const last = b.points[b.points.length - 1]
    if (last) out.push(`${forecastName(b.c)}: ${plural(b.points.length, ['period', 'periods'])} ahead, reaching ${full(last.y)} by ${periodLabel(last.x)}, ${Math.round(b.level * 100)}% interval ${full(last.lo)} to ${full(last.hi)}.`)
  }
  for (const r of forecast?.refused ?? []) out.push(`No forecast${r.c === undefined ? '' : ` for ${r.c}`}: ${r.reason}.`)
  const levels: [string, number | null | undefined][] = [
    [REF_NAME.average, active.average ? result?.reference?.average : undefined],
    [REF_NAME.median, active.median ? result?.reference?.median : undefined],
    ...active.constants.map((v): [string, number] => [REF_NAME.constant, v])
  ]
  const shown = levels.filter((l): l is [string, number] => typeof l[1] === 'number')
  if (shown.length > 0) out.push(`Reference lines: ${shown.map(([n, v]) => `${n.toLowerCase()} ${full(v)}`).join(', ')}.`)
  return out.join(' ')
}
