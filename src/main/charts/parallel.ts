// Parallel-coordinates query. Wells: `measures` (2-12 measures, one axis each), `color` (dimension, optional).
// Planned shape: `sampleMeasures(ctx, ctx.well('measures'), { color: ctx.well('color')[0], sample: 2000 })`
// → rows `{ v: [axis1, axis2, ...], c? }`.
import { planned } from './planned.ts'
import type { ChartQuery } from './types.ts'

export const query: ChartQuery = planned('parallel')
