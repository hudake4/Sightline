import type { ChartDef } from './types.ts'

/**
 * Big-number tile: the aggregated measure, its change against the prior period, and an optional sparkline when a
 * date field is set. Mainly for dashboards. Planned stats keys: `value`, `prior`.
 */
export const kpi: ChartDef = {
  type: 'kpi',
  label: 'KPI',
  status: 'planned',
  wells: [
    { id: 'y', label: 'Value · measure', accepts: 'measure', min: 0, max: 1, emptyLabel: 'Count of records' },
    { id: 'x', label: 'Trend · date', accepts: 'temporal', min: 0, max: 1 }
  ],
  agg: true,
  timeBin: true,
  drill: false,
  prompt: 'Choose a measure for the value.'
}
