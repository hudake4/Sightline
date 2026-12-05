// Registry of the extended chart types' definitions. Each type lives in its own file next to this one; this index
// only lists them, so adding behaviour to one chart never touches another chart's file.
import type { ChartType, ExtendedChartType, LegacyChartType } from '../types.ts'
import { candlestick } from './candlestick.ts'
import { kpi } from './kpi.ts'
import { map } from './map.ts'
import { parallel } from './parallel.ts'
import { radar } from './radar.ts'
import { sankey } from './sankey.ts'
import { scatterMatrix } from './scatterMatrix.ts'
import { sunburst } from './sunburst.ts'
import type { ChartDef } from './types.ts'

export const CHART_DEFS: Record<ExtendedChartType, ChartDef> = {
  sankey,
  sunburst,
  kpi,
  radar,
  candlestick,
  parallel,
  scatterMatrix,
  map
}

export const LEGACY_CHART_TYPES: LegacyChartType[] = ['bar', 'line', 'area', 'scatter', 'bubble', 'histogram', 'density', 'pie', 'heatmap', 'waterfall', 'funnel', 'calendar']
export const EXTENDED_CHART_TYPES = Object.keys(CHART_DEFS) as ExtendedChartType[]
/** Every chart type a saved spec may name. */
export const CHART_TYPES: ChartType[] = [...LEGACY_CHART_TYPES, ...EXTENDED_CHART_TYPES]

export const isExtendedChart = (type: ChartType): type is ExtendedChartType => Object.prototype.hasOwnProperty.call(CHART_DEFS, type)

/** The definition of an extended chart type; undefined for the legacy types. */
export function chartDef(type: ChartType): ChartDef | undefined {
  return isExtendedChart(type) ? CHART_DEFS[type] : undefined
}

/** True when the chart has a Color well, so the Drivers panel's "Split by" can apply without changing the chart type. */
export function hasColorWell(type: ChartType): boolean {
  const def = chartDef(type)
  if (def) return def.wells.some((w) => w.id === 'color')
  return !['pie', 'waterfall', 'funnel', 'calendar'].includes(type)
}

export type { ChartDef, WellAccept, WellDef } from './types.ts'
