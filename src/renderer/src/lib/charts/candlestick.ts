// Candlestick renderer. Rows: { x: date, v: [open, high, low, close] } in date order (see src/main/charts/candlestick.ts). ECharts 'candlestick' series; ECharts expects [open, close, low, high] per item.
// To build it: replace `planned('candlestick')` with `{ option, pick?, table? }` (see ./types.ts) and set `status: 'ready'` in src/shared/charts/candlestick.ts.
import { planned } from './planned.ts'
import type { ChartRenderer } from './types.ts'

export const renderer: ChartRenderer = planned('candlestick')
