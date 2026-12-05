// KPI renderer. Result: stats.value, stats.prior, and sparkline rows { x: date, y } (see src/main/charts/kpi.ts). Big number via graphic text, optional line series for the sparkline.
// To build it: replace `planned('kpi')` with `{ option, pick?, table? }` (see ./types.ts) and set `status: 'ready'` in src/shared/charts/kpi.ts.
import { planned } from './planned.ts'
import type { ChartRenderer } from './types.ts'

export const renderer: ChartRenderer = planned('kpi')
