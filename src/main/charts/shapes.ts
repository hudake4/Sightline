// Query shapes shared by several extended chart types: a multi-level group-by (Sankey, sunburst), measures aggregated
// per category (radar) and sampled rows of several measures (parallel coordinates, scatter matrix).
import type { Agg, ChartRow, ColumnInfo } from '../../shared/types.ts'
import type { QueryContext } from './types.ts'

/** Most rows a shape returns; a chart that needs more should page or sample instead. */
export const MAX_SHAPE_ROWS = 5000

/** A dimension as text, nulls included as '(null)', so path values compare and fold uniformly. */
function textDim(ctx: QueryContext, col: ColumnInfo): string {
  return `COALESCE(CAST(${ctx.sql.dimExpr(col, ctx.spec.timeBin)} AS VARCHAR), '(null)')`
}

/**
 * One row per combination of the dimensions' values, with the `y` measure (`ctx.yAgg`): `{ path: [d1, d2, ...], y }`.
 * Each level keeps its `perLevel` largest values (by the measure, over all rows) and folds the rest into 'Other', so the
 * totals stay true. Rows come largest first. `truncated` is set when a level was folded or the row cap was hit.
 */
export async function pathRows(ctx: QueryContext, dims: ColumnInfo[], perLevel = ctx.limit): Promise<{ rows: ChartRow[]; truncated: boolean }> {
  const { run, lit } = ctx.sql
  const per = Math.max(1, Math.floor(perLevel))
  let truncated = false
  const exprs: string[] = []
  for (const d of dims) {
    const e = textDim(ctx, d)
    const top = await run(`SELECT ${e} v FROM ${ctx.ds.table} ${ctx.where} GROUP BY 1 ORDER BY ${ctx.yAgg} DESC, 1 LIMIT ${per + 1}`)
    if (top.length > per) {
      truncated = true
      exprs.push(`CASE WHEN ${e} IN (${top.slice(0, per).map((r) => lit(String(r.v))).join(',')}) THEN ${e} ELSE 'Other' END`)
    } else exprs.push(e)
  }
  if (exprs.length === 0) return { rows: [], truncated: false }
  const cols = exprs.map((e, i) => `${e} p${i}`).join(', ')
  const group = exprs.map((_, i) => i + 1).join(', ')
  const rows = await run(
    `SELECT ${cols}, ${ctx.yAgg} y FROM ${ctx.ds.table} ${ctx.where} GROUP BY ${group} ORDER BY y DESC, ${group} LIMIT ${MAX_SHAPE_ROWS + 1}`
  )
  return {
    truncated: truncated || rows.length > MAX_SHAPE_ROWS,
    rows: rows.slice(0, MAX_SHAPE_ROWS).map((r) => ({ x: null, y: ctx.sql.num(r.y), path: exprs.map((_, i) => String(r[`p${i}`])) }))
  }
}

/**
 * Several measures aggregated with one aggregate, per value of `by` (its `top` most frequent values; the rest are left
 * out) or over all rows when `by` is omitted: `{ x: category | 'All', v: [m1, m2, ...] }`, most frequent first.
 */
export async function aggregateMeasures(
  ctx: QueryContext,
  measures: ColumnInfo[],
  opts: { by?: ColumnInfo; agg?: Agg; top?: number } = {}
): Promise<{ rows: ChartRow[]; truncated: boolean }> {
  const { run, aggExpr, num } = ctx.sql
  const agg = opts.agg ?? ctx.spec.agg
  if (measures.length === 0) return { rows: [], truncated: false }
  const parts = measures.map((m, i) => `${aggExpr(agg, m)} m${i}`).join(', ')
  const read = (r: Record<string, unknown>): (number | null)[] => measures.map((_, i) => num(r[`m${i}`]))
  if (!opts.by) {
    const [r] = await run(`SELECT ${parts} FROM ${ctx.ds.table} ${ctx.where}`)
    return { rows: ctx.matched > 0 ? [{ x: 'All', y: null, v: read(r) }] : [], truncated: false }
  }
  const top = Math.max(1, Math.floor(opts.top ?? ctx.limit))
  const e = textDim(ctx, opts.by)
  const rows = await run(`SELECT ${e} x, ${parts} FROM ${ctx.ds.table} ${ctx.where} GROUP BY 1 ORDER BY count(*) DESC, 1 LIMIT ${top + 1}`)
  return { truncated: rows.length > top, rows: rows.slice(0, top).map((r) => ({ x: String(r.x), y: null, v: read(r) })) }
}

/**
 * A random sample of rows that have every measure: `{ v: [m1, m2, ...], c? }`. `color` splits the rows like the legacy
 * scatter (top 7 values, the rest 'Other'). `truncated` is set when there were more such rows than `sample`.
 */
export async function sampleMeasures(
  ctx: QueryContext,
  measures: ColumnInfo[],
  opts: { color?: ColumnInfo; sample: number }
): Promise<{ rows: ChartRow[]; truncated: boolean }> {
  const { run, ident, and, colorExpr, num } = ctx.sql
  if (measures.length === 0) return { rows: [], truncated: false }
  for (const m of measures) if (m.kind !== 'numeric') throw new Error(`"${m.name}" must be numeric`)
  const sample = Math.max(1, Math.floor(opts.sample))
  const cs = opts.color ? await colorExpr(opts.color, ctx.where, 'count(*)', true) : undefined
  const w = and(ctx.where, measures.map((m) => `${ident(m.name)} IS NOT NULL`).join(' AND '))
  const [{ n }] = await run(`SELECT count(*)::DOUBLE n FROM ${ctx.ds.table} ${w}`)
  const cols = measures.map((m, i) => `CAST(${ident(m.name)} AS DOUBLE) m${i}`).join(', ')
  const rows = await run(`SELECT ${cols}${cs ? `, ${cs} c` : ''} FROM (SELECT * FROM ${ctx.ds.table} ${w}) USING SAMPLE ${sample} ROWS`)
  return {
    truncated: Number(n) > sample,
    rows: rows.map((r) => ({ x: null, y: null, v: measures.map((_, i) => num(r[`m${i}`])), ...(cs ? { c: String(r.c) } : {}) }))
  }
}
