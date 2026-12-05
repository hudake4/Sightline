// Sunburst renderer. Rows: { path: [ring1, ring2, ...], y } leaf values (see src/main/charts/sunburst.ts). Build the tree, summing parents; ECharts series type 'sunburst'.
// To build it: replace `planned('sunburst')` with `{ option, pick?, table? }` (see ./types.ts) and set `status: 'ready'` in src/shared/charts/sunburst.ts.
import { planned } from './planned.ts'
import type { ChartRenderer } from './types.ts'

export const renderer: ChartRenderer = planned('sunburst')
