// Trend lines and reference-line levels (issue #57), worked out in DuckDB so a chart over millions of rows stays fast and
// the numbers describe every matching row, not the few thousand points a scatter plot draws.
//
// Every function takes `source`: a SELECT that yields the numbers to describe as columns `x`, `y` and, when the chart is
// split by color, `c`. The caller guarantees `x` and `y` are finite DOUBLEs (see `finite`).
import type { ChartResult, TrendFit } from '../shared/types'
import type { ActiveOverlays } from '../shared/overlays.ts'

type Row = Record<string, unknown>
type Run = (sql: string) => Promise<Row[]>

const MS_PER_DAY = 86_400_000

/** `AND`-able condition keeping only usable numbers: a regression ignores NULLs but one infinity or NaN would ruin it. */
export const finite = (x: string, y: string): string => `${x} IS NOT NULL AND ${y} IS NOT NULL AND isfinite(${x}) AND isfinite(${y})`

const real = (v: unknown): number | null => {
  if (v === null || v === undefined) return null
  const n = Number(v)
  return Number.isFinite(n) ? n : null
}

/**
 * Least-squares line of Y on X (one per series) with its R². A series needs two points and some spread in X to have a
 * line; others are left out. `temporal` says X is a number of days (see `daysOf` in db.ts), turned into milliseconds for the
 * ends of the line so the chart's time axis can place them.
 */
export async function trendFits(run: Run, source: string, opts: { series: boolean; temporal: boolean }): Promise<TrendFit[]> {
  const c = opts.series ? 'c' : ''
  const rows = await run(
    `SELECT ${c ? 'c,' : ''} count(*)::DOUBLE n, regr_slope(y, x) slope, regr_intercept(y, x) icpt, regr_r2(y, x) r2, min(x) x0, max(x) x1
     FROM (${source}) ${c ? 'GROUP BY c ORDER BY c' : ''}`
  )
  const fits: TrendFit[] = []
  for (const r of rows) {
    const slope = real(r.slope)
    const intercept = real(r.icpt)
    const x0 = real(r.x0)
    const x1 = real(r.x1)
    const n = real(r.n) ?? 0
    if (slope === null || intercept === null || x0 === null || x1 === null || n < 2 || x0 === x1) continue
    const r2 = real(r.r2)
    const at = opts.temporal ? MS_PER_DAY : 1
    fits.push({
      ...(opts.series ? { c: String(r.c) } : {}),
      n,
      slope,
      intercept,
      r2: r2 === null ? null : Math.min(Math.max(r2, 0), 1),
      x0: x0 * at,
      y0: intercept + slope * x0,
      x1: x1 * at,
      y1: intercept + slope * x1
    })
  }
  return fits
}

/** The average and / or median of Y over `source`; null when it has no rows. */
export async function referenceLevels(run: Run, source: string, want: { average: boolean; median: boolean }): Promise<NonNullable<ChartResult['reference']>> {
  const parts = [...(want.average ? ['avg(y) average'] : []), ...(want.median ? ['median(y) median'] : [])]
  if (parts.length === 0) return {}
  const [r] = await run(`SELECT ${parts.join(', ')} FROM (${source})`)
  return {
    ...(want.average ? { average: real(r?.average) } : {}),
    ...(want.median ? { median: real(r?.median) } : {})
  }
}

/**
 * What a chart's overlays add to its result. `fitSource` is the points the trend is fitted to, `levelSource` the values
 * the average and median describe; they differ when the drawn points are only part of the data (a capped line chart).
 */
export async function overlayResult(
  run: Run,
  active: ActiveOverlays,
  sources: { fitSource?: string; levelSource: string; series: boolean; temporal: boolean }
): Promise<Pick<ChartResult, 'trend' | 'reference'>> {
  const out: Pick<ChartResult, 'trend' | 'reference'> = {}
  if (active.trend && sources.fitSource) {
    const trend = await trendFits(run, sources.fitSource, { series: sources.series, temporal: sources.temporal })
    if (trend.length > 0) out.trend = trend
  }
  if (active.average || active.median) out.reference = await referenceLevels(run, sources.levelSource, active)
  return out
}
