// Candlestick query. Wells: `x` (date), `open`, `high`, `low`, `close` (one measure each); binned by `spec.timeBin`.
// Planned shape: rows `{ x: 'YYYY-MM-DD', v: [open, high, low, close] }` in date order, where open is the first value
// in the bin (arg_min by date), close the last (arg_max), high the max and low the min.
import { planned } from './planned.ts'
import type { ChartQuery } from './types.ts'

export const query: ChartQuery = planned('candlestick')
