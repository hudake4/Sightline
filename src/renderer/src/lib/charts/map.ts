// Map renderer. Rows: { x: region, y } or { v: [lat, lon], y } (see src/main/charts/map.ts). Register bundled GeoJSON with echarts.registerMap once; 'map' series or 'geo' + 'scatter'.
// To build it: replace `planned('map')` with `{ option, pick?, table? }` (see ./types.ts) and set `status: 'ready'` in src/shared/charts/map.ts.
import { planned } from './planned.ts'
import type { ChartRenderer } from './types.ts'

export const renderer: ChartRenderer = planned('map')
