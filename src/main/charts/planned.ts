import { CHART_DEFS } from '../../shared/charts/index.ts'
import type { ExtendedChartType } from '../../shared/types.ts'
import type { ChartQuery } from './types.ts'

/** Query of a chart type whose module is not written yet: refuses with a readable message instead of failing in SQL. */
export function planned(type: ExtendedChartType): ChartQuery {
  return async () => {
    throw new Error(`${CHART_DEFS[type].label} charts are not available yet`)
  }
}
