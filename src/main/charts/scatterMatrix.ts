// Scatter-matrix query. Wells: `measures` (2-6 numbers; the grid has one row and one column per measure) and an
// optional `color` split. Rows `{ v: [m1, ...], c? }`: a repeatable sample of rows that have every measure. One sample
// feeds every cell, so the cells agree with each other (a point is the same row in all of its cells).
import { sampledMeasures } from './sampledMeasures.ts'
import type { ChartQuery } from './types.ts'

export const MAX_MEASURES = 6
/** Rows sampled. The lower triangle shows each of them once per pair, so 15 cells carry up to 22,500 points. */
export const MATRIX_SAMPLE = 1500

export const query: ChartQuery = async (ctx) => {
  const measures = ctx.well('measures')
  if (measures.length < 2) throw new Error('A scatter matrix needs at least two measures')
  const [color] = ctx.well('color')
  const { rows, truncated } = await sampledMeasures(ctx, measures, { color, sample: MATRIX_SAMPLE, max: MAX_MEASURES })
  return { rows, matched: ctx.matched, truncated }
}
