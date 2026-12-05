// Sankey query. Wells: `levels` (2-4 dimensions, one column of nodes each), `y` (measure, optional; with `spec.agg`).
// Rows are whole paths: `{ path: [step1, step2, ...], y }`, largest first. Each step keeps its largest values and folds
// the rest into 'Other', so the totals stay true; the renderer turns each adjacent pair of path values into a link and
// sums the widths.
import { pathRows } from './shapes.ts'
import type { ChartQuery } from './types.ts'

/** Values kept per step before the rest fold into 'Other'; fewer when there are four steps, so paths stay under the row cap. */
export const perStep = (steps: number): number => (steps >= 4 ? 8 : 12)

export const query: ChartQuery = async (ctx) => {
  const levels = ctx.well('levels')
  if (levels.length < 2) throw new Error('A Sankey needs at least two category fields for its flow steps.')
  // A link is the sum of the paths through it, which only holds for a sum or a count.
  if (ctx.agg !== 'sum' && ctx.agg !== 'count') throw new Error('A Sankey adds up its flows, so choose Sum or Count as the aggregate.')
  const { rows, truncated } = await pathRows(ctx, levels, Math.min(perStep(levels.length), ctx.limit))
  return { rows, truncated, matched: ctx.matched }
}
