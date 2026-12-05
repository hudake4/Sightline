// Sankey query. Wells: `levels` (2-4 dimensions), `y` (measure, optional; with `spec.agg`).
// Planned shape: `pathRows(ctx, ctx.well('levels'))` → rows `{ path: [step1, step2, ...], y }`; the renderer turns
// each adjacent pair of path values into a link and sums link widths.
import { planned } from './planned.ts'
import type { ChartQuery } from './types.ts'

export const query: ChartQuery = planned('sankey')
