// Registry of the extended chart types' queries; db.ts `chart()` dispatches here before its legacy branches.
// Each type has its own module next to this one, so chart types can be built in parallel without touching each other.
import type { ExtendedChartType } from '../../shared/types.ts'
import { query as candlestick } from './candlestick.ts'
import { query as kpi } from './kpi.ts'
import { query as map } from './map.ts'
import { query as parallel } from './parallel.ts'
import { query as radar } from './radar.ts'
import { query as sankey } from './sankey.ts'
import { query as scatterMatrix } from './scatterMatrix.ts'
import { query as sunburst } from './sunburst.ts'
import type { ChartQuery } from './types.ts'

export const CHART_QUERIES: Record<ExtendedChartType, ChartQuery> = {
  sankey,
  sunburst,
  kpi,
  radar,
  candlestick,
  parallel,
  scatterMatrix,
  map
}

export type { ChartQuery, QueryContext } from './types.ts'
