// Scatter-matrix renderer. Rows: { v: [m1, ...], c? } sampled (see src/main/charts/scatterMatrix.ts). One grid + scatter series per pair (n x n grid array); histogram or label on the diagonal.
// To build it: replace `planned('scatterMatrix')` with `{ option, pick?, table? }` (see ./types.ts) and set `status: 'ready'` in src/shared/charts/scatterMatrix.ts.
import { planned } from './planned.ts'
import type { ChartRenderer } from './types.ts'

export const renderer: ChartRenderer = planned('scatterMatrix')
