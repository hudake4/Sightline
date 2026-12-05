// Radar query. Wells: `measures` (3-8 measures, one spoke each), `x` (dimension, optional: one polygon per value).
// Planned shape: `aggregateMeasures(ctx, ctx.well('measures'), { by: ctx.well('x')[0], top: 7 })`
// → rows `{ x: category | 'All', v: [spoke1, spoke2, ...] }`.
import { planned } from './planned.ts'
import type { ChartQuery } from './types.ts'

export const query: ChartQuery = planned('radar')
