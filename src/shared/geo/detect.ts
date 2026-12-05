// Geographic fields by name: what a column's name says it holds, and which fields a new map should start from.
// Kept apart from the gazetteer (match.ts) so the renderer can use it without bundling every region name.
import type { ColumnInfo } from '../types.ts'

/** What a column's name says it holds, if it looks geographic. */
export type GeoRole = 'country' | 'state' | 'lat' | 'lon'

/** Words of a column name: 'pickupLatitude' / 'Pickup_Latitude (deg)' -> ['pickup', 'latitude', 'deg']. */
function words(name: string): string[] {
  return name
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean)
}

/**
 * 'country', 'state', 'lat' or 'lon' when a whole word of the name says so ('Ship Country', 'iso3', 'us_state',
 * 'Province', 'pickup_latitude', 'lng', a column called just 'long'); null otherwise ('flat_rate', 'longest_wait').
 */
export function geoRole(name: string): GeoRole | null {
  const w = words(name)
  const has = (...ws: string[]): boolean => ws.some((x) => w.includes(x))
  if (has('latitude', 'lat')) return 'lat'
  if (has('longitude', 'lon', 'lng') || (w.length === 1 && w[0] === 'long')) return 'lon'
  if (has('country', 'countries', 'nation', 'nationality') || (has('iso', 'iso2', 'iso3', 'alpha2', 'alpha3') && !has('date', 'week', 'time'))) return 'country'
  if (has('state', 'states', 'province', 'provinces')) return 'state'
  return null
}

/**
 * Fields a map can start from: a country (else state) field for a choropleth, otherwise a latitude / longitude pair
 * of plain numbers. Undefined when no field's name looks geographic. Values are checked later, when the map queries.
 */
export function suggestMapWells(columns: ColumnInfo[]): { x: string } | { lat: string; lon: string } | undefined {
  const dims = columns.filter((c) => c.kind === 'text' || !!c.coded)
  const nums = columns.filter((c) => c.kind === 'numeric' && !c.coded)
  const region = dims.find((c) => geoRole(c.name) === 'country') ?? dims.find((c) => geoRole(c.name) === 'state')
  if (region) return { x: region.name }
  const lat = nums.find((c) => geoRole(c.name) === 'lat')
  const lon = nums.find((c) => geoRole(c.name) === 'lon')
  return lat && lon ? { lat: lat.name, lon: lon.name } : undefined
}
