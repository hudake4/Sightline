// Trend lines, reference-line levels (issue #57) and forecasts (issue #67), worked out in DuckDB so a chart over millions of rows stays fast and
// the numbers describe every matching row, not the few thousand points a scatter plot draws.
//
// Every function takes `source`: a SELECT that yields the numbers to describe as columns `x`, `y` and, when the chart is
// split by color, `c`. The caller guarantees `x` and `y` are finite DOUBLEs (see `finite`).
import type { ChartResult, ForecastResult, TrendFit } from '../shared/types'
import type { ActiveOverlays } from '../shared/overlays.ts'
import { forecastSeries, type ForecastBin, type SeriesPoint } from '../shared/forecast.ts'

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
 * Forecasts every series of a line chart over dates (issue #67). `source` is the points that are drawn: X as a number of
 * days (the same as the trend's) and Y, plus `c` when the chart is split by color. `cutAt` is set when the chart drew only
 * the first `cutAt` periods of a longer history: it then stops before the latest data, and a forecast from there would be
 * a projection of the past, so every series is refused instead.
 */
export async function forecastResult(
  run: Run,
  source: string,
  opts: { series: boolean; bin: ForecastBin; cutAt?: number }
): Promise<ForecastResult> {
  const c = opts.series ? 'c, ' : ''
  const rows = await run(`SELECT ${c}x, y FROM (${source}) ORDER BY ${c}x`)
  const bySeries = new Map<string | undefined, SeriesPoint[]>()
  for (const r of rows) {
    const x = real(r.x)
    const y = real(r.y)
    if (x === null || y === null) continue
    const key = opts.series ? String(r.c) : undefined
    const list = bySeries.get(key) ?? []
    list.push({ t: Math.round(x * MS_PER_DAY), y })
    bySeries.set(key, list)
  }
  const out: ForecastResult = { bands: [], refused: [] }
  if (bySeries.size === 0) {
    out.refused.push({ reason: 'there is no data to forecast from' })
    return out
  }
  // A series that stopped before the chart's latest period has nothing recent to continue from.
  const latest = Math.max(...[...bySeries.values()].map((p) => p[p.length - 1].t))
  for (const [series, points] of bySeries) {
    const named = series === undefined ? {} : { c: series }
    if (opts.cutAt !== undefined) {
      out.refused.push({ ...named, reason: `the chart shows only the first ${opts.cutAt.toLocaleString('en-US')} periods, not the latest data` })
      continue
    }
    if (points[points.length - 1].t < latest) {
      out.refused.push({ ...named, reason: 'its data stops before the chart’s latest period' })
      continue
    }
    const outcome = forecastSeries(points, opts.bin)
    if (outcome.ok) out.bands.push({ ...named, ...outcome.band })
    else out.refused.push({ ...named, reason: outcome.reason })
  }
  return out
}

/**
 * What a chart's overlays add to its result. `fitSource` is the points the trend is fitted to, `levelSource` the values
 * the average and median describe; they differ when the drawn points are only part of the data (a capped line chart).
 * `forecast` says how to forecast the drawn points of a line chart over dates (the same source as the trend's).
 */
export async function overlayResult(
  run: Run,
  active: ActiveOverlays,
  sources: { fitSource?: string; levelSource: string; series: boolean; temporal: boolean; forecast?: { bin: ForecastBin; cutAt?: number } }
): Promise<Pick<ChartResult, 'trend' | 'reference' | 'forecast'>> {
  const out: Pick<ChartResult, 'trend' | 'reference' | 'forecast'> = {}
  if (active.trend && sources.fitSource) {
    const trend = await trendFits(run, sources.fitSource, { series: sources.series, temporal: sources.temporal })
    if (trend.length > 0) out.trend = trend
  }
  if (active.forecast && sources.fitSource && sources.forecast) {
    out.forecast = await forecastResult(run, sources.fitSource, { series: sources.series, ...sources.forecast })
  }
  if (active.average || active.median) out.reference = await referenceLevels(run, sources.levelSource, active)
  return out
}
