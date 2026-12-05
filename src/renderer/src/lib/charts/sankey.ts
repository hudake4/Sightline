// Sankey renderer. Rows: { path: [step1, step2, ...], y } (see src/main/charts/sankey.ts). Build nodes per level (prefix names by level so a value in two steps stays two nodes) and links per adjacent pair; ECharts series type 'sankey'.
// To build it: replace `planned('sankey')` with `{ option, pick?, table? }` (see ./types.ts) and set `status: 'ready'` in src/shared/charts/sankey.ts.
import { planned } from './planned.ts'
import type { ChartRenderer } from './types.ts'

export const renderer: ChartRenderer = planned('sankey')
