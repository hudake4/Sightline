// Parallel-coordinates query. Wells: `measures` (2-12 numbers, one axis each) and an optional `color` split.
// Rows `{ v: [axis1, ...], c? }`: a repeatable sample of rows that have every measure.
import { sampledMeasures } from './sampledMeasures.ts'
import type { ChartQuery } from './types.ts'

export const MAX_AXES = 12
/** Lines drawn. Beyond about this many, parallel lines turn into a solid block. */
export const PARALLEL_SAMPLE = 2000

export const query: ChartQuery = async (ctx) => {
  const measures = ctx.well('measures')
  if (measures.length < 2) throw new Error('Parallel coordinates need at least two measures')
  const [color] = ctx.well('color')
  const { rows, truncated } = await sampledMeasures(ctx, measures, { color, sample: PARALLEL_SAMPLE, max: MAX_AXES })
  return { rows, matched: ctx.matched, truncated }
}
