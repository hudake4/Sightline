// Candlestick query. Wells: `x` (date), `open`, `high`, `low`, `close` (one measure each); binned by `spec.timeBin`.
// Rows `{ x: 'YYYY-MM-DD', v: [open, high, low, close] }` in date order. Open is the first value in the bin (by date),
// close the last, high the largest and low the smallest. Rows are widened where the data disagree (a high below the
// close, a low above the open, high and low swapped), so every candle is well formed.
import type { ChartRow } from '../../shared/types.ts'
import type { ChartQuery } from './types.ts'

/** Most candles drawn; when there are more bins the latest ones are kept. */
export const MAX_CANDLES = 500

export const query: ChartQuery = async (ctx) => {
  const { run, ident, and, dimExpr, num } = ctx.sql
  const [date] = ctx.well('x')
  const [open] = ctx.well('open')
  const [high] = ctx.well('high')
  const [low] = ctx.well('low')
  const [close] = ctx.well('close')
  if (!date || !open || !high || !low || !close) throw new Error('Candlestick charts need a date and the open, high, low and close fields')
  if (date.kind !== 'temporal') throw new Error(`"${date.name}" must be a date field`)
  for (const m of [open, high, low, close]) if (m.kind !== 'numeric') throw new Error(`"${m.name}" must be numeric`)

  const d = ident(date.name)
  const [o, h, l, c] = [open, high, low, close].map((m) => `CAST(${ident(m.name)} AS DOUBLE)`)
  // Ordinary DOUBLEs only: NaN and infinities would poison max()/min(), so treat them like nulls.
  const clean = (e: string): string => `CASE WHEN isfinite(${e}) THEN ${e} END`
  // 'none' keeps one candle per day. A bin is a text date, which sorts like the date itself.
  const bin = dimExpr(date, ctx.spec.timeBin === 'none' ? 'day' : ctx.spec.timeBin)
  const where = and(ctx.where, `${d} IS NOT NULL AND isfinite(${d})`)
  const rows = await run(
    `WITH r AS (
       SELECT ${bin} AS x, ${d} AS t, ${clean(o)} AS o, ${clean(h)} AS h, ${clean(l)} AS l, ${clean(c)} AS c FROM ${ctx.ds.table} ${where}
     ), n AS (
       -- greatest/least skip nulls, so the envelope uses whichever of the four values exist
       SELECT x, t, o, c, greatest(h, l, o, c) AS hi, least(h, l, o, c) AS lo FROM r
     )
     SELECT x, arg_min(o, t) FILTER (WHERE o IS NOT NULL) AS o, max(hi) AS h, min(lo) AS l, arg_max(c, t) FILTER (WHERE c IS NOT NULL) AS c
     FROM n GROUP BY x HAVING max(hi) IS NOT NULL ORDER BY x DESC LIMIT ${MAX_CANDLES + 1}`
  )
  const kept = rows.slice(0, MAX_CANDLES).reverse()
  return {
    rows: kept.map((r): ChartRow => ({ x: String(r.x), y: null, v: [num(r.o), num(r.h), num(r.l), num(r.c)] })),
    matched: ctx.matched,
    truncated: rows.length > MAX_CANDLES
  }
}
