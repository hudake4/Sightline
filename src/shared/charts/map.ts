import type { ChartSpec, ColumnInfo } from '../types.ts'
import type { ChartDef } from './types.ts'
import { wellFields } from './wells.ts'

const has = (spec: ChartSpec, columns: ColumnInfo[], id: string): boolean => wellFields(spec, id).some((f) => columns.some((c) => c.name === f))

/** Choropleth by a region field (country / state names), or points from a latitude / longitude pair. */
export const map: ChartDef = {
  type: 'map',
  label: 'Map',
  status: 'planned',
  wells: [
    { id: 'x', label: 'Region · country or state', accepts: 'dimension', min: 0, max: 1 },
    { id: 'lat', label: 'Latitude', accepts: 'numeric', min: 0, max: 1 },
    { id: 'lon', label: 'Longitude', accepts: 'numeric', min: 0, max: 1 },
    { id: 'y', label: 'Value · measure', accepts: 'measure', min: 0, max: 1, emptyLabel: 'Count of records' }
  ],
  agg: true,
  timeBin: false,
  drill: false,
  prompt: 'Choose a country or state field, or a latitude and longitude pair.',
  isReady: (spec, columns) => has(spec, columns, 'x') || (has(spec, columns, 'lat') && has(spec, columns, 'lon'))
}
