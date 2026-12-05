// Map query. Wells: `x` (region names) or `lat` + `lon` (numbers), and `y` (measure, optional; with `spec.agg`).
// Planned shape: choropleth rows `{ x: region, y }`, or point rows `{ x: null, y, v: [lat, lon] }` (sampled).
// GeoJSON lives in the renderer; region-name matching belongs in a shared helper so main and renderer agree.
import { planned } from './planned.ts'
import type { ChartQuery } from './types.ts'

export const query: ChartQuery = planned('map')
