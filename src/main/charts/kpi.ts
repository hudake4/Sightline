// KPI query. Wells: `y` (measure, optional; with `spec.agg`), `x` (date, optional; binned by `spec.timeBin`).
// Planned shape: `stats: { value, prior }` (the measure over the filtered rows, and over the period before the latest
// bin when a date is set) plus sparkline rows `{ x: 'YYYY-MM-DD', y }` in date order.
import { planned } from './planned.ts'
import type { ChartQuery } from './types.ts'

export const query: ChartQuery = planned('kpi')
