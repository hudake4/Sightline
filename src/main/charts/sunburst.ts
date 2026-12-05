// Sunburst query. Wells: `levels` (2-4 dimensions, inner ring first), `y` (measure, optional; with `spec.agg`).
// Rows are the leaves: `{ path: [ring1, ring2, ...], y }`, largest first. Each ring keeps its largest values and folds
// the rest into 'Other', so the totals stay true; the renderer builds the tree and sums the parents.
import { pathRows } from './shapes.ts'
import type { ChartQuery } from './types.ts'

/** Values kept per ring before the rest fold into 'Other': more makes the outer rings unreadable. */
export const PER_RING = 8

export const query: ChartQuery = async (ctx) => {
  const levels = ctx.well('levels')
  if (levels.length < 2) throw new Error('Sunburst needs at least two category fields for its rings.')
  // A parent slice is the sum of its children, which only holds for a sum or a count.
  if (ctx.agg !== 'sum' && ctx.agg !== 'count') throw new Error('A sunburst adds up its slices, so choose Sum or Count as the aggregate.')
  const { rows, truncated } = await pathRows(ctx, levels, Math.min(PER_RING, ctx.limit))
  return { rows, truncated, matched: ctx.matched }
}
