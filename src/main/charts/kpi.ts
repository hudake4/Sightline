// KPI query. Wells: `y` (measure, optional; with `spec.agg`), `x` (date, optional; binned by `spec.timeBin`).
//
// No date: one row `{ x: 'All', y }` and `stats: { value, prior: null }`, the measure over the filtered rows.
// With a date: one row per bin in date order `{ x: 'YYYY-MM-DD', y }` (the sparkline), the latest bin is the headline
// (`stats.value`) and the bin right before it is the comparison (`stats.prior`, null when that bin has no rows).
import { effectiveBin, KPI_MAX_BINS, previousBin } from '../../shared/charts/kpi.ts'
import type { ChartResult } from '../../shared/types.ts'
import type { ChartQuery } from './types.ts'

export const query: ChartQuery = async (ctx) => {
  const { run, num, and, ident, dimExpr } = ctx.sql
  const { spec, ds, where, matched } = ctx
  const xCol = ctx.well('x')[0]
  if (xCol && xCol.kind !== 'temporal') throw new Error(`"${xCol.name}" is not a date field, so it cannot be a KPI's trend`)
  if (matched === 0) return { rows: [], truncated: false, matched, stats: { value: null, prior: null } }

  if (xCol) {
    const bin = dimExpr(xCol, spec.timeBin)
    // Latest bins first, so the cap keeps the recent history and the headline never depends on it.
    const found = await run(
      `SELECT ${bin} b, ${ctx.yAgg} y FROM ${ds.table} ${and(where, `${ident(xCol.name)} IS NOT NULL`)} GROUP BY 1 ORDER BY 1 DESC LIMIT ${KPI_MAX_BINS + 1}`
    )
    if (found.length > 0) {
      const bins = found.slice(0, KPI_MAX_BINS).map((r) => ({ x: String(r.b), y: num(r.y) }))
      const before = previousBin(bins[0].x, effectiveBin(spec.timeBin))
      const prior = bins.find((b) => b.x === before)
      const stats = { value: bins[0].y, prior: prior ? prior.y : null }
      return { rows: bins.reverse(), truncated: found.length > KPI_MAX_BINS, matched, stats }
    }
    // Every date is empty: there is no period to compare, so fall through to the plain total.
  }

  const [r] = await run(`SELECT ${ctx.yAgg} y FROM ${ds.table} ${where}`)
  const value = num(r.y)
  const result: ChartResult = { rows: [{ x: 'All', y: value }], truncated: false, matched, stats: { value, prior: null } }
  return result
}
