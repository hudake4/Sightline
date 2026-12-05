// Radar renderer. Rows: { x: category | 'All', v: [spoke1, ...] } (see src/main/charts/radar.ts). Scale each spoke to its own max; one polygon per row; ECharts 'radar' component + series.
// To build it: replace `planned('radar')` with `{ option, pick?, table? }` (see ./types.ts) and set `status: 'ready'` in src/shared/charts/radar.ts.
import { planned } from './planned.ts'
import type { ChartRenderer } from './types.ts'

export const renderer: ChartRenderer = planned('radar')
