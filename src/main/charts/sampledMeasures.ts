// A repeatable sample of rows for charts that draw one mark per row (parallel coordinates, scatter matrix). Unlike
// `sampleMeasures` in shapes.ts (DuckDB's random `USING SAMPLE`, which differs on every run), rows are ranked by a hash
// of their own values, so the same data and filters always give the same rows: a pinned chart does not shimmer when
// the dashboard reloads, and tests and screenshots are stable. The hash is uniform, so the sample is still unbiased.
import type { ChartRow, ColumnInfo } from '../../shared/types.ts'
import type { QueryContext } from './types.ts'

/**
 * Up to `sample` rows in which every measure is a finite number: `{ v: [m1, m2, ...], c? }`. `color` splits the rows as
 * the legacy scatter does (top 7 values, the rest 'Other'). `truncated` is set when more rows qualified than `sample`.
 */
export async function sampledMeasures(
  ctx: QueryContext,
  measures: ColumnInfo[],
  opts: { color?: ColumnInfo; sample: number; max: number }
): Promise<{ rows: ChartRow[]; truncated: boolean }> {
  const { run, ident, and, colorExpr, num } = ctx.sql
  if (measures.length === 0) return { rows: [], truncated: false }
  if (measures.length > opts.max) throw new Error(`At most ${opts.max} measures fit on this chart`)
  for (const m of measures) if (m.kind !== 'numeric') throw new Error(`"${m.name}" must be numeric`)
  const sample = Math.max(1, Math.floor(opts.sample))
  const cs = opts.color ? await colorExpr(opts.color, ctx.where, 'count(*)', true) : undefined
  const num64 = (m: ColumnInfo): string => `CAST(${ident(m.name)} AS DOUBLE)`
  // isfinite(NULL) is NULL, so this also drops rows with a missing measure.
  const w = and(ctx.where, measures.map((m) => `isfinite(${num64(m)})`).join(' AND '))
  const [{ n }] = await run(`SELECT count(*)::DOUBLE n FROM ${ctx.ds.table} ${w}`)
  const ms = measures.map((_, i) => `m${i}`)
  const rows = await run(
    `SELECT ${ms.join(', ')}${cs ? ', c' : ''}
     FROM (SELECT ${measures.map((m, i) => `${num64(m)} m${i}`).join(', ')}${cs ? `, ${cs} c` : ''} FROM ${ctx.ds.table} ${w})
     ORDER BY hash(${[...ms, ...(cs ? ['c'] : []), `'sightline'`].join(', ')}), ${ms.join(', ')}${cs ? ', c' : ''} LIMIT ${sample}`
  )
  return {
    truncated: Number(n) > sample,
    rows: rows.map((r) => ({ x: null, y: null, v: measures.map((_, i) => num(r[`m${i}`])), ...(cs ? { c: String(r.c) } : {}) }))
  }
}
