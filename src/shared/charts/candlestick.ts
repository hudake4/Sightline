import type { ChartDef } from './types.ts'
import { wellFields } from './wells.ts'

/** Open / high / low / close per date bin: first open, highest high, lowest low and last close in the bin. */
export const candlestick: ChartDef = {
  type: 'candlestick',
  label: 'Candlestick',
  status: 'ready',
  wells: [
    { id: 'x', label: 'Date', accepts: 'temporal', min: 1, max: 1 },
    { id: 'open', label: 'Open · measure', accepts: 'measure', min: 1, max: 1 },
    { id: 'high', label: 'High · measure', accepts: 'measure', min: 1, max: 1 },
    { id: 'low', label: 'Low · measure', accepts: 'measure', min: 1, max: 1 },
    { id: 'close', label: 'Close · measure', accepts: 'measure', min: 1, max: 1 }
  ],
  // OHLC has its own aggregation per field, so the Aggregate selector does not apply.
  agg: false,
  timeBin: true,
  drill: false,
  prompt: 'Choose a date field and the open, high, low and close measures.',
  hint: 'One candle per date bin: the body runs from the first open to the last close (blue when it closed higher, orange lower) and the wicks reach the highest high and lowest low. Where the data disagree, wicks are widened to cover the open and close.',
  truncatedNote: ' · latest 500 bins shown',
  title: (spec) => {
    const close = wellFields(spec, 'close')[0]
    return spec.x && close ? `Candlestick of ${close} by ${spec.x}` : 'Candlestick'
  }
}
