// Registry of the extended chart types' renderers; chartOption.ts `buildOption` and ChartView dispatch here.
// Each type has its own module next to this one, so chart types can be built in parallel without touching each other.
import type { ExtendedChartType } from '../../../../shared/types.ts'
import { renderer as candlestick } from './candlestick.ts'
import { renderer as kpi } from './kpi.ts'
import { renderer as map } from './map.ts'
import { renderer as parallel } from './parallel.ts'
import { renderer as radar } from './radar.ts'
import { renderer as sankey } from './sankey.ts'
import { renderer as scatterMatrix } from './scatterMatrix.ts'
import { renderer as sunburst } from './sunburst.ts'
import type { ChartRenderer } from './types.ts'

export const CHART_RENDERERS: Record<ExtendedChartType, ChartRenderer> = {
  sankey,
  sunburst,
  kpi,
  radar,
  candlestick,
  parallel,
  scatterMatrix,
  map
}

export type { ChartClick, ChartPick, ChartRenderer, ResultTableData } from './types.ts'
