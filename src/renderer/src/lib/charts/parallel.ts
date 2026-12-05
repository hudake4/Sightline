// Parallel-coordinates renderer. Rows: { v: [axis1, ...], c? } sampled (see src/main/charts/parallel.ts). ECharts 'parallel' component + series; color lines with groups() from ../chartKit.
// To build it: replace `planned('parallel')` with `{ option, pick?, table? }` (see ./types.ts) and set `status: 'ready'` in src/shared/charts/parallel.ts.
import { planned } from './planned.ts'
import type { ChartRenderer } from './types.ts'

export const renderer: ChartRenderer = planned('parallel')
