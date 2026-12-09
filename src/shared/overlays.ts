// Trend lines and reference lines (issue #57): which charts can draw them, what is saved in a spec, and the labels.
// Pure functions (no DOM, no DuckDB) so main, renderer, workspace loading and test scripts share one set of rules.
import type { ChartSpec, ChartType, ColumnInfo, RefLine } from './types'

/** Charts with a numeric X (and Y) that a straight line can be fitted through. Line and area need a number or date X. */
const TREND_CHARTS: ChartType[] = ['scatter', 'bubble', 'line', 'area']
/** Charts with one value axis a horizontal level can be drawn against. */
const REFERENCE_CHARTS: ChartType[] = ['bar', 'line', 'area', 'scatter', 'bubble']

/** The most reference lines one chart keeps; more only clutter it. */
export const MAX_REF_LINES = 6

/** What the overlay rules need to know about the X field: a column, or the renderer's `kind` and "is a code" flag. */
export type OverlayColumn = Pick<ColumnInfo, 'kind'> & { coded?: unknown }

export const REF_KINDS: RefLine['kind'][] = ['average', 'median', 'constant']

/** Whether a trend line can be fitted to this chart: scatter and bubble charts, and line / area charts over numbers or dates. */
export function trendApplies(chart: ChartType, x: string | undefined, col: OverlayColumn | undefined): boolean {
  if (!TREND_CHARTS.includes(chart)) return false
  if (chart === 'scatter' || chart === 'bubble') return true
  return !!x && !!col && (col.kind === 'numeric' || col.kind === 'temporal') && !col.coded
}

/** Whether reference lines can be drawn on this chart type. */
export function refLinesApply(chart: ChartType): boolean {
  return REFERENCE_CHARTS.includes(chart)
}

const isFiniteNumber = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v)

/** Keeps the well-formed reference lines (a known kind; a finite value for a constant), once each, in order. */
export function sanitizeRefLines(raw: unknown): RefLine[] {
  if (!Array.isArray(raw)) return []
  const out: RefLine[] = []
  for (const r of raw) {
    if (typeof r !== 'object' || r === null || out.length >= MAX_REF_LINES) continue
    const { kind, value } = r as { kind?: unknown; value?: unknown }
    if (kind === 'average' || kind === 'median') {
      if (!out.some((l) => l.kind === kind)) out.push({ kind })
    } else if (kind === 'constant' && isFiniteNumber(value)) {
      if (!out.some((l) => l.kind === 'constant' && l.value === value)) out.push({ kind, value })
    }
  }
  return out
}

/** What a chart will draw: the trend and reference lines of its spec that apply to its type and X field. */
export interface ActiveOverlays {
  trend: boolean
  average: boolean
  median: boolean
  /** Levels of the constant lines, in order. */
  constants: number[]
}

export function activeOverlays(spec: Pick<ChartSpec, 'chart' | 'x' | 'trend' | 'refLines'>, col: OverlayColumn | undefined): ActiveOverlays {
  const lines = refLinesApply(spec.chart) ? sanitizeRefLines(spec.refLines) : []
  return {
    trend: spec.trend === true && trendApplies(spec.chart, spec.x, col),
    average: lines.some((l) => l.kind === 'average'),
    median: lines.some((l) => l.kind === 'median'),
    constants: lines.flatMap((l) => (l.kind === 'constant' && l.value !== undefined ? [l.value] : []))
  }
}

/** True when the query has something to work out (a constant line needs no data, so it never asks for a new query). */
export const needsQuery = (o: ActiveOverlays): boolean => o.trend || o.average || o.median

/** The spec with the overlays that cannot apply dropped, so switching chart type or X field never leaves a stale one. */
export function fitOverlays<T extends Pick<ChartSpec, 'chart' | 'x' | 'trend' | 'refLines'>>(spec: T, col: OverlayColumn | undefined): T {
  if (spec.trend === undefined && spec.refLines === undefined) return spec
  const trend = spec.trend === true && trendApplies(spec.chart, spec.x, col)
  const lines = refLinesApply(spec.chart) ? sanitizeRefLines(spec.refLines) : []
  const sameTrend = trend ? spec.trend === true : spec.trend === undefined
  const sameLines = lines.length > 0 ? JSON.stringify(lines) === JSON.stringify(spec.refLines) : spec.refLines === undefined
  if (sameTrend && sameLines) return spec
  const next = { ...spec }
  if (trend) next.trend = true
  else delete next.trend
  if (lines.length > 0) next.refLines = lines
  else delete next.refLines
  return next
}

/** The spec's part that decides what the query returns: constants are drawn from the spec alone, so they are left out. */
export function queryOverlays(spec: Pick<ChartSpec, 'trend' | 'refLines'>): { trend: boolean; refLines: RefLine[] } {
  return { trend: spec.trend === true, refLines: sanitizeRefLines(spec.refLines).filter((l) => l.kind !== 'constant') }
}

/** Name of a reference line as drawn and said aloud. */
export const REF_NAME: Record<RefLine['kind'], string> = { average: 'Average', median: 'Median', constant: 'Constant' }

/** Name of a trend line: 'Trend · R² 0.84', with the series first when the chart is split by color. */
export function trendName(series: string | undefined, r2: number | null): string {
  const head = series === undefined ? 'Trend' : `${series} trend`
  return r2 === null ? head : `${head} · R² ${r2.toFixed(2)}`
}
