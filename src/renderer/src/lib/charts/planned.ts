import { CHART_DEFS } from '../../../../shared/charts/index.ts'
import type { ExtendedChartType } from '../../../../shared/types.ts'
import { messageOption } from '../chartKit.ts'
import type { ChartRenderer } from './types.ts'

/** Renderer of a chart type whose module is not written yet: a short message instead of a chart. */
export function planned(type: ExtendedChartType): ChartRenderer {
  return { option: (_spec, _res, ctx) => messageOption(ctx, `${CHART_DEFS[type].label} charts are not available yet.`) }
}
