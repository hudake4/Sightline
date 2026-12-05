// Scatter-matrix query. Wells: `measures` (2-6 measures), `color` (dimension, optional).
// Planned shape: `sampleMeasures(ctx, ctx.well('measures'), { color: ctx.well('color')[0], sample: 1500 })`
// → rows `{ v: [m1, m2, ...], c? }`; the renderer draws one grid cell per pair.
import { planned } from './planned.ts'
import type { ChartQuery } from './types.ts'

export const query: ChartQuery = planned('scatterMatrix')
