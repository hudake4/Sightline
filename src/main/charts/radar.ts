// Radar query. Wells: `measures` (3-8 measures, one spoke each), `x` (dimension, optional: one polygon per value).
// Rows `{ x: category | 'All', v: [spoke1, spoke2, ...] }`: each measure aggregated with `spec.agg` per category (the
// most frequent ones, at most MAX_POLYGONS, fewer when the limit is lower) or over all rows.
import { aggregateMeasures } from './shapes.ts'
import type { ChartQuery } from './types.ts'

/** Polygons past this are unreadable and run out of palette colors. */
export const MAX_POLYGONS = 7

export const query: ChartQuery = async (ctx) => {
  const measures = ctx.well('measures')
  if (measures.length < 3) throw new Error('A radar chart needs at least three measures')
  const by = ctx.well('x')[0]
  const { rows, truncated } = await aggregateMeasures(ctx, measures, { by, top: Math.min(MAX_POLYGONS, ctx.limit) })
  return { rows, truncated, matched: ctx.matched }
}
