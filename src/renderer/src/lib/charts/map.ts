// Map renderer: a choropleth of regions ({ x: region, y, path: [values] }, plus { x: null, path: [value] } for values
// that matched no region) or points ({ v: [lat, lon], y }); see src/main/charts/map.ts.
//
// The boundaries (src/renderer/src/assets/geo, from Natural Earth) are bundled with the app but load on first use, in
// their own chunks, so they cost nothing at startup. Until a map's boundaries are registered the chart shows
// 'Loading map…'; when they arrive, the waiting chart is redrawn in place (see `waitFor`).
import * as echarts from 'echarts'
import type { EChartsOption } from 'echarts'
import { wellFields } from '../../../../shared/charts/wells.ts'
import type { ChartResult, ChartRow, ChartSpec } from '../../../../shared/types.ts'
import { colorsOf, base, escapeHtml, type ChartContext } from '../chartKit.ts'
import { compact, full, measureLabel } from '../format.ts'
import { CHROME } from '../theme.ts'
import type { ChartRenderer, ResultTableData } from './types.ts'

/** 'world' and 'us' are the bundled boundaries; 'points' is the base map under latitude / longitude points (see `pointsBase`). */
export type MapScope = 'world' | 'us' | 'points'
type BundledScope = Exclude<MapScope, 'points'>

/** The names the maps are registered under with ECharts. */
export const MAP_NAMES: Record<MapScope, string> = { world: 'sightline-world', us: 'sightline-us-states', points: 'sightline-world-with-states' }

/**
 * Alaska (shrunk) and Hawaii (enlarged, so its islands stay visible) as insets below the lower 48, in lon/lat units.
 * `top` is the inset's lower latitude edge (it extends north from there by width / aspect), so both insets must end
 * below the southern edge of Arizona/New Mexico (31.3°N) and clear of Texas' Big Bend: Alaska spans ~25–31°N,
 * Hawaii ~25–29.6°N over -113…-105.5°E.
 * The territories sit in a row below them (19–25°N, west of the Gulf coast, over empty Mexico), each enlarged so it
 * stays visible: American Samoa, Guam, the Northern Mariana Islands, the US Virgin Islands, Puerto Rico.
 */
const US_INSETS = {
  Alaska: { left: -131, top: 25, width: 15 },
  Hawaii: { left: -113, top: 25, width: 7.5 },
  'American Samoa': { left: -112, top: 19, width: 2.4 },
  Guam: { left: -108, top: 19, width: 1.6 },
  'Northern Mariana Islands': { left: -104.5, top: 19, width: 0.9 },
  'United States Virgin Islands': { left: -101.5, top: 19, width: 1.5 },
  'Puerto Rico': { left: -98, top: 19, width: 6 }
}

/** The US map's territories: the world map already draws them as countries, so the points' base map takes them from there. */
const US_TERRITORIES = new Set(['American Samoa', 'Guam', 'Northern Mariana Islands', 'United States Virgin Islands', 'Puerto Rico'])

/** Notes under the map leave this much room at the bottom. */
const NOTE_LINE = 16

// --- Boundaries --------------------------------------------------------------------------------------------------------

const registered = new Set<MapScope>()
const loading = new Map<MapScope, Promise<void>>()

interface GeoFeature {
  properties: { name: string }
  geometry: { type: 'Polygon'; coordinates: number[][][] } | { type: 'MultiPolygon'; coordinates: number[][][][] }
}
interface GeoCollection {
  type: 'FeatureCollection'
  features: GeoFeature[]
}
const sources: Partial<Record<BundledScope, GeoCollection>> = {}

/**
 * The base map under latitude / longitude points: the world's countries with the United States drawn as its 50 states
 * and DC (so US cities sit among their states), in true positions (no insets). Territories are already countries on the
 * world map. Alaska's western Aleutians are stored east of the date line as longitudes below -180 (so the state draws
 * in one piece on the choropleth); here they go back to their real side.
 */
function pointsBase(world: GeoCollection, us: GeoCollection): GeoCollection {
  const home = (ring: number[][]): number[][] => (ring.some(([x]) => x < -180) ? ring.map(([x, y]) => [x + 360, y]) : ring)
  const states = us.features
    .filter((f) => !US_TERRITORIES.has(f.properties.name))
    .map((f): GeoFeature => ({
      // 'Georgia' is a state and a country: the prefix keeps every name unique.
      properties: { name: `US: ${f.properties.name}` },
      geometry:
        f.geometry.type === 'Polygon'
          ? { type: 'Polygon', coordinates: f.geometry.coordinates.map(home) }
          : { type: 'MultiPolygon', coordinates: f.geometry.coordinates.map((poly) => poly.map(home)) }
    }))
  return { type: 'FeatureCollection', features: [...world.features.filter((f) => f.properties.name !== 'United States'), ...states] }
}

/** Registers a map's GeoJSON with ECharts (done by `loadMap`; tests call it with the file's contents). */
export function registerGeo(scope: BundledScope, geoJson: object): void {
  // Insets are only for the choropleth's own map; points use their own base map, so they land where they belong.
  echarts.registerMap(MAP_NAMES[scope], geoJson as never, scope === 'us' ? US_INSETS : undefined)
  registered.add(scope)
  sources[scope] = geoJson as GeoCollection
  if (sources.world && sources.us) {
    echarts.registerMap(MAP_NAMES.points, pointsBase(sources.world, sources.us) as never)
    registered.add('points')
  }
}

/** Loads and registers a map's boundaries once; later calls share the same promise. */
export function loadMap(scope: MapScope): Promise<void> {
  let p = loading.get(scope)
  if (!p) {
    // The points' base map is built from both boundary files, as the second of them registers.
    if (scope === 'points') p = Promise.all([loadMap('world'), loadMap('us')]).then(() => undefined)
    else {
      const raw = scope === 'us' ? import('../../assets/geo/us-states.json?raw') : import('../../assets/geo/world.json?raw')
      p = raw.then((m) => registerGeo(scope, JSON.parse(m.default) as object))
    }
    // A failed load (it should not happen: the file is bundled) can be retried by the next draw.
    p.catch(() => loading.delete(scope))
    loading.set(scope, p)
  }
  return p
}

let waitSeq = 0

/**
 * A placeholder while a map loads. Its graphic id marks the chart, so once the boundaries are registered the chart
 * still showing that placeholder (found through ECharts' own instance registry) is redrawn with the real option.
 * If the chart was redrawn or closed meanwhile, there is nothing to do.
 */
function waitFor(scope: MapScope, spec: ChartSpec, res: ChartResult, ctx: ChartContext): EChartsOption {
  const id = `sightline-map-loading-${++waitSeq}`
  const redraw = (text?: string): void => {
    for (const el of document.querySelectorAll<HTMLElement>('[_echarts_instance_]')) {
      const inst = echarts.getInstanceByDom(el)
      const graphic = inst?.getOption()?.graphic as { elements?: { id?: string }[] }[] | undefined
      if (!inst || !graphic?.some((g) => g.elements?.some((e) => e.id === id))) continue
      inst.setOption(text ? message(ctx, text) : renderer.option(spec, res, ctx), true)
    }
  }
  loadMap(scope).then(
    () => redraw(),
    () => redraw('The map could not be loaded.')
  )
  return message(ctx, 'Loading map…', id)
}

function message(ctx: ChartContext, text: string, id?: string): EChartsOption {
  const c = CHROME[ctx.dark ? 'dark' : 'light']
  return { graphic: [{ type: 'text', id, left: 'center', top: 'middle', silent: true, style: { text, fill: c.muted, fontSize: 13 } }] }
}

// --- Reading the result ------------------------------------------------------------------------------------------------

const stat = (res: ChartResult, key: string): number => res.stats?.[key] ?? 0
const isPoints = (res: ChartResult): boolean => res.stats?.points !== undefined || res.rows.some((r) => r.v !== undefined)
const plural = (n: number, one: string, many = `${one}s`): string => `${full(n)} ${n === 1 ? one : many}`

/** Lines under the map saying what could not be drawn, so nothing disappears silently. */
function notes(spec: ChartSpec, res: ChartResult): string[] {
  const out: string[] = []
  if (isPoints(res)) {
    const range = stat(res, 'outOfRangeRows')
    const missing = stat(res, 'missingRows')
    if (range > 0) {
      const swapped = stat(res, 'swappedRows') === range ? ' (latitude and longitude look swapped)' : ''
      out.push(`${plural(range, 'row')} with latitude or longitude out of range not shown${swapped}`)
    }
    if (missing > 0) out.push(`${plural(missing, 'row')} without both latitude and longitude not shown`)
    return out
  }
  const values = stat(res, 'unmatchedValues')
  if (values > 0) {
    const names = res.rows.filter((r) => r.x === null && r.path).slice(0, 3).map((r) => `“${r.path![0]}”`)
    const more = values > names.length ? ', …' : ''
    out.push(`${plural(values, 'value')} (${plural(stat(res, 'unmatchedRows'), 'row')}) matched no ${stat(res, 'scope') === 1 ? 'US state' : 'country'}: ${names.join(', ')}${more} · listed in the Table view`)
  }
  const blank = stat(res, 'blankRows')
  if (blank > 0) out.push(`${plural(blank, 'row')} with no ${spec.x ?? 'region'} not shown`)
  return out
}

function noteGraphic(lines: string[], ctx: ChartContext): EChartsOption['graphic'] {
  const c = CHROME[ctx.dark ? 'dark' : 'light']
  return lines.map((text, i) => ({
    type: 'text',
    left: 8,
    bottom: 8 + (lines.length - 1 - i) * NOTE_LINE,
    silent: true,
    style: { text, fill: c.ink2, fontSize: 11, width: 640, overflow: 'truncate' }
  }))
}

// --- Options -----------------------------------------------------------------------------------------------------------

function choropleth(spec: ChartSpec, res: ChartResult, ctx: ChartContext): EChartsOption {
  const scope: MapScope = stat(res, 'scope') === 1 ? 'us' : 'world'
  if (!registered.has(scope)) return waitFor(scope, spec, res, ctx)
  const theme = ctx.dark ? 'dark' : 'light'
  const c = CHROME[theme]
  const regions = res.rows.filter((r): r is ChartRow & { x: string } => typeof r.x === 'string')
  const byName = new Map(regions.map((r) => [r.x, r]))
  const values = regions.map((r) => r.y).filter((v): v is number => v !== null && Number.isFinite(v))
  let min = values.length ? Math.min(...values) : 0
  let max = values.length ? Math.max(...values) : 1
  if (min === max) [min, max] = min > 0 ? [0, max] : min < 0 ? [min, 0] : [0, 1]
  const lines = notes(spec, res)
  const label = measureLabel(spec)
  const b = base(spec, ctx, 1)
  return {
    ...b,
    tooltip: {
      ...(b.tooltip as object),
      trigger: 'item',
      formatter: (p: unknown) => {
        const { name } = p as { name: string }
        const row = byName.get(name)
        const from = row?.path?.filter((v) => v !== name) ?? []
        const value = row ? full(row.y) : 'No data'
        const src = from.length ? `<br/><span style="color:${c.muted}">from ${from.slice(0, 4).map((v) => escapeHtml(v)).join(', ')}${from.length > 4 ? ', …' : ''}</span>` : ''
        return `<b>${escapeHtml(name)}</b><br/>${escapeHtml(label)}: ${value}${src}`
      }
    },
    visualMap: {
      type: 'continuous',
      min,
      max,
      seriesIndex: 0,
      orient: 'horizontal',
      right: 12,
      bottom: 8 + lines.length * NOTE_LINE,
      itemWidth: 10,
      itemHeight: 140,
      calculable: false,
      text: [compact(max), compact(min)],
      textGap: 6,
      textStyle: { color: c.muted, fontSize: 11 },
      inRange: { color: colorsOf(ctx).sequential }
    },
    series: [
      {
        type: 'map',
        map: MAP_NAMES[scope],
        roam: true,
        // With all four edges set, ECharts stretches the map to fill the box (squashing it on a wide chart) unless told to
        // keep its proportions. The boundaries are plain lon/lat, where a degree of longitude is cos(lat) ≈ 0.8 as long as
        // a degree of latitude across the lower 48, hence the aspect scale (ECharts' default is 0.75).
        preserveAspect: 'contain',
        ...(scope === 'us' ? { aspectScale: 0.8 } : {}),
        scaleLimit: { min: 0.8, max: 40 },
        top: 12,
        bottom: 40 + lines.length * NOTE_LINE,
        left: 8,
        right: 8,
        selectedMode: false,
        // No dot at each region's centre: the fill already carries the value.
        showLegendSymbol: false,
        label: { show: false },
        itemStyle: { areaColor: noData(ctx), borderColor: c.surface, borderWidth: 0.6 },
        emphasis: { label: { show: false }, itemStyle: { areaColor: colorsOf(ctx).categorical[3], borderColor: c.ink, borderWidth: 0.8 } },
        data: regions.filter((r) => r.y !== null).map((r) => ({ name: r.x, value: r.y as number }))
      }
    ],
    graphic: noteGraphic(lines, ctx)
  } as EChartsOption
}

/** Land with no data: a quiet fill that stays distinct from the lightest step of the ramp. */
const noData = (ctx: ChartContext): string => (ctx.dark ? '#2c2c2a' : '#e8e7e1')

/** The part of the world the points cover, padded; undefined when they span most of it. */
export function pointBounds(rows: ChartRow[]): [[number, number], [number, number]] | undefined {
  const pts = rows.flatMap((r) => (r.v && r.v[0] !== null && r.v[1] !== null ? [[r.v[1], r.v[0]] as [number, number]] : []))
  if (pts.length === 0) return undefined
  let [x0, x1, y0, y1] = [Infinity, -Infinity, Infinity, -Infinity]
  for (const [x, y] of pts) [x0, x1, y0, y1] = [Math.min(x0, x), Math.max(x1, x), Math.min(y0, y), Math.max(y1, y)]
  if (x1 - x0 > 200 || y1 - y0 > 110) return undefined
  // Pad by a fifth of the extent, at least 3°, so a single point or a city still shows its surroundings.
  const px = Math.max((x1 - x0) * 0.2, 3)
  const py = Math.max((y1 - y0) * 0.2, 3)
  return [
    [Math.max(x0 - px, -180), Math.min(y1 + py, 85)],
    [Math.min(x1 + px, 180), Math.max(y0 - py, -85)]
  ]
}

function points(spec: ChartSpec, res: ChartResult, ctx: ChartContext): EChartsOption {
  if (!registered.has('points')) return waitFor('points', spec, res, ctx)
  const theme = ctx.dark ? 'dark' : 'light'
  const c = CHROME[theme]
  const rows = res.rows.filter((r) => r.v && r.v[0] !== null && r.v[1] !== null)
  const ys = rows.map((r) => r.y).filter((v): v is number => v !== null && Number.isFinite(v))
  const top = ys.length ? Math.max(...ys) : 0
  // Area grows with the value when every value is positive (as on the bubble chart); otherwise one size for all.
  const sized = ys.length > 0 && ys.every((v) => v >= 0) && top > Math.min(...ys)
  const small = rows.length > 1500
  const size = (y: number | null): number => (sized && y !== null ? Math.max(3, Math.sqrt(y / top) * (small ? 14 : 22)) : small ? 4 : 8)
  const lines = notes(spec, res)
  const label = measureLabel(spec)
  const [latName = 'Latitude'] = wellFields(spec, 'lat')
  const [lonName = 'Longitude'] = wellFields(spec, 'lon')
  const b = base(spec, ctx, 1)
  return {
    ...b,
    tooltip: {
      ...(b.tooltip as object),
      trigger: 'item',
      formatter: (p: unknown) => {
        const [lon, lat, y] = (p as { value: [number, number, number | null] }).value
        return `${escapeHtml(latName)}: ${full(lat)}<br/>${escapeHtml(lonName)}: ${full(lon)}<br/><b>${escapeHtml(label)}: ${full(y)}</b>`
      }
    },
    geo: {
      map: MAP_NAMES.points,
      roam: true,
      scaleLimit: { min: 0.5, max: 80 },
      boundingCoords: pointBounds(rows),
      top: 12,
      bottom: 12 + lines.length * NOTE_LINE,
      left: 8,
      right: 8,
      silent: true,
      label: { show: false },
      itemStyle: { areaColor: noData(ctx), borderColor: ctx.dark ? '#4a4945' : c.surface, borderWidth: 0.6 }
    },
    series: [
      {
        type: 'scatter',
        coordinateSystem: 'geo',
        data: rows.map((r) => [r.v![1], r.v![0], r.y]),
        symbolSize: (v: [number, number, number | null]) => size(v[2]),
        itemStyle: { color: colorsOf(ctx).categorical[0], opacity: small ? 0.55 : 0.75, borderColor: c.surface, borderWidth: small ? 0 : 0.6 },
        emphasis: { itemStyle: { opacity: 1, borderColor: c.ink } },
        // Not `large`: ECharts' large mode ignores a symbolSize callback and then draws nothing at all, and there are at
        // most MAX_POINTS (5,000) points, which the ordinary renderer handles.
        large: false
      }
    ],
    graphic: noteGraphic(lines, ctx)
  } as EChartsOption
}

// --- Table and drill ---------------------------------------------------------------------------------------------------

function table(spec: ChartSpec, res: ChartResult): ResultTableData {
  const label = measureLabel(spec)
  if (isPoints(res)) {
    const [lat = 'Latitude'] = wellFields(spec, 'lat')
    const [lon = 'Longitude'] = wellFields(spec, 'lon')
    return {
      columns: [{ label: lat, numeric: true }, { label: lon, numeric: true }, { label, numeric: true }],
      rows: res.rows.map((r) => [r.v?.[0] ?? null, r.v?.[1] ?? null, r.y])
    }
  }
  const region = stat(res, 'scope') === 1 ? 'US state' : 'Country'
  return {
    columns: [{ label: `Map ${region.toLowerCase()}` }, { label: spec.x ?? 'Values' }, { label, numeric: true }],
    rows: res.rows.map((r) => [r.x === null ? '(no match)' : String(r.x), (r.path ?? []).join(', '), r.y])
  }
}

export const renderer: ChartRenderer = {
  option: (spec, res, ctx) => (isPoints(res) ? points(spec, res, ctx) : choropleth(spec, res, ctx)),
  // A region filters on the field's values that make it up ('USA' and 'United States' alike). Code fields carry
  // numbers rather than these labels, and points have no single value to filter on, so neither drills.
  pick: (click, res, spec) => {
    if (click.seriesType !== 'map' || !spec.x || isPoints(res) || stat(res, 'coded') === 1) return null
    const row = res.rows.find((r) => r.x === click.name)
    return row?.path?.length ? { filters: [{ field: spec.x, op: 'in', values: [...row.path] }] } : null
  },
  table
}
