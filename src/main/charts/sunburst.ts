// Sunburst query. Wells: `levels` (2-4 dimensions, inner ring first), `y` (measure, optional; with `spec.agg`).
// Planned shape: `pathRows(ctx, ctx.well('levels'), perLevel)` → rows `{ path: [ring1, ring2, ...], y }` (leaf values;
// the renderer builds the tree and sums parents).
import { planned } from './planned.ts'
import type { ChartQuery } from './types.ts'

export const query: ChartQuery = planned('sunburst')
