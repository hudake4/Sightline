import type { Agg, ChartSpec, ChartType, ColumnInfo } from '../types.ts'
import { geoRole, suggestMapWells } from '../geo/detect.ts'
import type { ChartDef } from './types.ts'
import { wellFields, withWell } from './wells.ts'

const AGG_TITLE: Record<Agg, string> = { sum: 'Sum', avg: 'Average', median: 'Median', min: 'Min', max: 'Max', count: 'Count', countd: 'Distinct count' }

const has = (spec: ChartSpec, columns: ColumnInfo[], id: string): boolean => wellFields(spec, id).some((f) => columns.some((c) => c.name === f))

/** Choropleth by a region field (country / state names), or points from a latitude / longitude pair. */
export const map: ChartDef = {
  type: 'map',
  label: 'Map',
  status: 'ready',
  wells: [
    { id: 'x', label: 'Region · country or state', accepts: 'dimension', min: 0, max: 1 },
    { id: 'lat', label: 'Latitude', accepts: 'numeric', min: 0, max: 1 },
    { id: 'lon', label: 'Longitude', accepts: 'numeric', min: 0, max: 1 },
    { id: 'y', label: 'Value · measure', accepts: 'measure', min: 0, max: 1, emptyLabel: 'Count of records' },
    // Splits latitude / longitude points into colored series; a region field draws a choropleth, which ignores it.
    { id: 'color', label: 'Color points by', accepts: 'dimension', min: 0, max: 1 }
  ],
  agg: true,
  timeBin: false,
  drill: true,
  prompt: 'Choose a country or state field, or a latitude and longitude pair.',
  hint: 'Regions match by name or ISO / postal code (US states, DC and territories included); values that match no region are counted under the map and listed in the Table view. Latitude / longitude points are placed anywhere in the world, with US state borders drawn; with more locations than fit, nearby ones are grouped into cells so every row still counts. Scroll to zoom, drag to pan.',
  truncatedNote: ' · largest 5,000 locations shown',
  title: (spec) => {
    const value = !spec.y || spec.agg === 'count' ? 'Count of records' : `${AGG_TITLE[spec.agg]} of ${spec.y}`
    if (spec.x) return `${value} by ${spec.x}`
    const [lat] = wellFields(spec, 'lat')
    const [lon] = wellFields(spec, 'lon')
    return lat && lon ? `${value} at ${lat}, ${lon}` : 'Map'
  },
  isReady: (spec, columns) => has(spec, columns, 'x') || (has(spec, columns, 'lat') && has(spec, columns, 'lon'))
}

// --- Display settings --------------------------------------------------------------------------------------------------
// Kept in `spec.options` (cosmetic: they never re-run the query). Anything else a saved file holds reads as the default.

/** How latitude / longitude points are drawn: one mark per location, or a smoothed density surface. */
export const MAP_STYLES = [
  { value: 'points', label: 'Points' },
  { value: 'heat', label: 'Heatmap' }
] as const
export type MapStyle = (typeof MAP_STYLES)[number]['value']

/** How a choropleth's values are spread over its colors. */
export const MAP_SCALES = [
  { value: 'linear', label: 'Linear' },
  { value: 'log', label: 'Logarithmic' },
  { value: 'quantile', label: 'Quantiles' }
] as const
export type MapScale = (typeof MAP_SCALES)[number]['value']

type WithOptions = Pick<ChartSpec, 'options'>

export const mapStyle = (spec: WithOptions): MapStyle => (spec.options?.mapStyle === 'heat' ? 'heat' : 'points')
export const mapScale = (spec: WithOptions): MapScale => MAP_SCALES.find((s) => s.value === spec.options?.mapScale)?.value ?? 'linear'
export const mapReversed = (spec: WithOptions): boolean => spec.options?.mapReverse === true

/** True when the map draws a choropleth (a region field is set; it takes precedence over latitude / longitude). */
export const mapIsChoropleth = (spec: Pick<ChartSpec, 'x'>): boolean => !!spec.x

/** The options with one setting changed; a setting back at its default is removed, and so is an empty list. */
export function withMapOption(options: ChartSpec['options'], key: 'mapStyle' | 'mapScale' | 'mapReverse', value: string | boolean | undefined): ChartSpec['options'] {
  const { [key]: _old, ...rest } = options ?? {}
  const isDefault = value === undefined || value === false || value === 'points' || value === 'linear'
  const next = isDefault ? rest : { ...rest, [key]: value }
  return Object.keys(next).length > 0 ? next : undefined
}

/**
 * What choosing the map changes: when X is not already a field named like a country or state (X carries over from
 * other charts, e.g. a sales region such as 'West'), a field whose name looks geographic takes its place: a country or
 * state field, else a latitude / longitude pair (which clears X, since a region would take precedence). `{}` when
 * nothing looks geographic. Explore spreads this into the chart-type change, like the calendar's date default.
 */
export function mapDefaults(chart: ChartType, spec: ChartSpec, columns: ColumnInfo[]): Partial<ChartSpec> {
  if (chart !== 'map') return {}
  const role = spec.x ? geoRole(spec.x) : null
  if (role === 'country' || role === 'state') return {}
  const s = suggestMapWells(columns)
  if (!s) return {}
  if ('x' in s) return { x: s.x }
  const keep = (id: string): string | undefined => wellFields(spec, id).find((f) => columns.some((c) => c.name === f))
  const lat = keep('lat') ?? s.lat
  const lon = keep('lon') ?? s.lon
  // A coordinate carried over as the measure ('Sum of latitude') would size the points by position: count instead.
  const measure = spec.y === lat || spec.y === lon ? { y: undefined, agg: 'count' as const } : {}
  return { x: undefined, ...measure, wells: withWell(withWell({ wells: spec.wells }, 'lat', [lat]), 'lon', [lon]).wells }
}
