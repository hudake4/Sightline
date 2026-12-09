// Forecasting for time series (issue #67): Holt's linear exponential smoothing with a prediction interval.
//
// Pure and deterministic (no DOM, no DuckDB, no randomness): the same history always gives the same numbers, so a saved
// chart redraws identically and the test scripts can pin them. The query layer hands in a series that is already aggregated
// to one value per period; this file fills the gaps, fits, projects and says why a series is refused.
import type { ForecastBand, TimeBin } from './types'

/** The date grouping a forecast can step through (a chart's 'none' is read as 'month' before it gets here). */
export type ForecastBin = Exclude<TimeBin, 'none'>

/** Fewest periods with a value a series needs before it is forecast; fewer would be a guess dressed up as a model. */
export const MIN_PERIODS = 8
/** Largest share of the periods between the first and the last that may be missing and filled in by interpolation. */
export const MAX_GAP_SHARE = 0.25
/** Coverage of the prediction interval (95%) and the normal quantile it uses. */
export const INTERVAL_LEVEL = 0.95
const Z = 1.959964

/** How far ahead a forecast looks: a quarter of the history, but never fewer than 3 or more than 12 periods. */
export const horizonFor = (periods: number): number => Math.min(Math.max(Math.ceil(periods / 4), 3), 12)

const MS_PER_DAY = 86_400_000

/** The start of the period `k` periods after the one starting at `ms` (UTC, the way DuckDB truncates dates). */
export function stepPeriod(ms: number, bin: ForecastBin, k = 1): number {
  const d = new Date(ms)
  switch (bin) {
    case 'day':
      return ms + k * MS_PER_DAY
    case 'week':
      return ms + 7 * k * MS_PER_DAY
    case 'month':
      return Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + k, d.getUTCDate())
    case 'quarter':
      return Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 3 * k, d.getUTCDate())
    case 'year':
      return Date.UTC(d.getUTCFullYear() + k, d.getUTCMonth(), d.getUTCDate())
  }
}

/** A period as the chart's table writes it: the first day of the period as YYYY-MM-DD (see `binExpr` in main/db.ts). */
export const periodLabel = (ms: number): string => new Date(ms).toISOString().slice(0, 10)

export interface SeriesPoint {
  /** Start of the period, in milliseconds since the epoch. */
  t: number
  y: number
}

export type ForecastOutcome = { ok: true; band: Omit<ForecastBand, 'c'> } | { ok: false; reason: string }

const finite = (n: number): boolean => Number.isFinite(n)

/**
 * The series laid out on one slot per period from its first to its last: periods without a value take the straight line
 * between their neighbours. `observed[i]` says whether slot `i` held a real value. Null when a point does not fall on a
 * period start (the data is not grouped the way the chart says).
 */
function onGrid(points: SeriesPoint[], bin: ForecastBin): { t: number[]; y: number[]; observed: boolean[] } | null {
  const byTime = new Map(points.map((p) => [p.t, p.y]))
  const t: number[] = []
  for (let at = points[0].t, i = 1; at <= points[points.length - 1].t; at = stepPeriod(points[0].t, bin, i++)) {
    t.push(at)
    // A runaway grid (a daily series over centuries) is not a time series to forecast; callers cap the points, this is a backstop.
    if (t.length > 100_000) return null
  }
  const slots = new Set(t)
  if (byTime.size !== points.length || [...byTime.keys()].some((k) => !slots.has(k))) return null
  const observed = t.map((at) => byTime.has(at))
  const y = t.map((at) => byTime.get(at) ?? NaN)
  for (let i = 0; i < y.length; i++) {
    if (observed[i]) continue
    let lo = i - 1
    while (!observed[lo]) lo--
    let hi = i + 1
    while (!observed[hi]) hi++
    y[i] = y[lo] + ((y[hi] - y[lo]) * (i - lo)) / (hi - lo)
  }
  return { t, y, observed }
}

interface Fit {
  alpha: number
  beta: number
  level: number
  trend: number
  sse: number
  counted: number
}

/** Runs Holt's recursions over `y` with fixed smoothing; errors are counted only where the value was really observed. */
function holt(y: number[], observed: boolean[], alpha: number, beta: number): Fit {
  const start = Math.min(3, y.length - 1)
  let level = y[0]
  let trend = (y[start] - y[0]) / start
  let sse = 0
  let counted = 0
  for (let i = 1; i < y.length; i++) {
    const predicted = level + trend
    const e = y[i] - predicted
    if (observed[i]) {
      sse += e * e
      counted++
    }
    const next = predicted + alpha * e
    trend += beta * e
    level = next
  }
  return { alpha, beta, level, trend, sse, counted }
}

const ALPHAS = Array.from({ length: 19 }, (_, i) => (i + 1) / 20)
const BETAS = [0.01, 0.02, 0.05, 0.1, 0.2, 0.3, 0.5]

/**
 * Forecasts one series. `points` are the periods that have a value (finite, any order); the next `horizon` periods (by
 * default `horizonFor`) are projected from Holt's linear trend, with the smoothing weights chosen by a fixed grid search for
 * the smallest one-step error, so the result never depends on a random start. The 95% interval grows with the distance
 * ahead as the model's own error variance says it should.
 *
 * Refused (with the reason, in words for the reader) when there are fewer than `MIN_PERIODS` periods with a value, when
 * more than `MAX_GAP_SHARE` of the periods in between are missing, or when the dates do not sit on the chart's periods.
 */
export function forecastSeries(points: SeriesPoint[], bin: ForecastBin, horizon?: number): ForecastOutcome {
  const usable = points.filter((p) => finite(p.t) && finite(p.y)).sort((a, b) => a.t - b.t)
  if (usable.length < MIN_PERIODS) {
    return { ok: false, reason: `it has ${usable.length} period${usable.length === 1 ? '' : 's'} of data and at least ${MIN_PERIODS} are needed` }
  }
  const grid = onGrid(usable, bin)
  if (!grid) return { ok: false, reason: 'its dates do not line up with the chart’s periods' }
  const filled = grid.observed.filter((o) => !o).length
  if (filled > MAX_GAP_SHARE * grid.t.length) {
    return { ok: false, reason: `${filled} of its ${grid.t.length} periods have no data, and at most ${Math.round(MAX_GAP_SHARE * 100)}% can be filled in` }
  }

  let best: Fit | null = null
  for (const alpha of ALPHAS) {
    for (const beta of BETAS) {
      if (beta > alpha) continue
      const fit = holt(grid.y, grid.observed, alpha, beta)
      if (best === null || fit.sse < best.sse - 1e-12) best = fit
    }
  }
  if (best === null || best.counted <= 2 || !finite(best.sse) || !finite(best.level) || !finite(best.trend)) return { ok: false, reason: 'its history could not be fitted' }

  const sigma = Math.sqrt(best.sse / (best.counted - 2))
  const steps = Math.max(1, Math.floor(horizon ?? horizonFor(grid.t.length)))
  const last = grid.t.length - 1
  const points2: ForecastBand['points'] = []
  let variance = 1
  for (let h = 1; h <= steps; h++) {
    // Variance of an h-step forecast: 1 + the sum of squared weights the past errors still carry (Hyndman et al., ETS(A,A,N)).
    if (h > 1) variance += (best.alpha + (h - 1) * best.beta) ** 2
    const y = best.level + h * best.trend
    const half = Z * sigma * Math.sqrt(variance)
    points2.push({ x: stepPeriod(grid.t[0], bin, last + h), y, lo: y - half, hi: y + half })
  }
  if (points2.some((p) => !finite(p.y) || !finite(p.lo) || !finite(p.hi))) return { ok: false, reason: 'its history could not be fitted' }
  return {
    ok: true,
    band: {
      n: usable.length,
      filled,
      alpha: best.alpha,
      beta: best.beta,
      level: INTERVAL_LEVEL,
      anchor: { x: grid.t[last], y: grid.y[last] },
      points: points2
    }
  }
}
