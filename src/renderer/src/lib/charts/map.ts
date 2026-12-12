// Map renderer: a choropleth of regions ({ x: region, y, path: [values] }, plus { x: null, path: [value] } for values
// that matched no region) or points ({ v: [lat, lon], y, n, c? }); see src/main/charts/map.ts.
// A choropleth's colors follow a linear, logarithmic or quantile scale, optionally reversed. Points are one scatter series
// per value of the color field, or a density heatmap; both are display settings in `spec.options`
// (see src/shared/charts/map.ts) and never re-run the query.
//
// The boundaries (src/renderer/src/assets/geo, from Natural Earth) are bundled with the app but load on first use, in
// their own chunks, so they cost nothing at startup. Until a map's boundaries are registered the chart shows
// 'Loading map…'; when they arrive, the waiting chart is redrawn in place (see `waitFor`).
import * as echarts from 'echarts'
import type { EChartsOption } from 'echarts'
import { mapReversed, mapScale, mapStyle } from '../../../../shared/charts/map.ts'
import { wellFields } from '../../../../shared/charts/wells.ts'
import type { ChartResult, ChartRow, ChartSpec } from '../../../../shared/types.ts'
import { colorsOf, base, escapeHtml, groups, rampColor, type ChartContext } from '../chartKit.ts'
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

/** A grid step in degrees as a size on the ground: a degree of latitude is about 111 km. */
export function cellSize(degrees: number): string {
  const km = degrees * 111
  const ground = km < 1 ? `${Math.round(km * 100) * 10} m` : `${km < 10 ? Math.round(km * 10) / 10 : Math.round(km)} km`
  return `${degrees}° (about ${ground})`
}

/** Lines under the map saying what could not be drawn, so nothing disappears silently. */
function notes(spec: ChartSpec, res: ChartResult): string[] {
  const out: string[] = []
  if (isPoints(res)) {
    const cell = stat(res, 'cell')
    if (cell > 0) out.push(`Locations grouped into cells of ${cellSize(cell)} so every row counts`)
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
    // Above the map, which a zoomed-in map paints over the whole chart.
    z: 100,
    silent: true,
    style: { text, fill: c.ink2, fontSize: 11, width: 640, overflow: 'truncate' }
  }))
}

// --- Options -----------------------------------------------------------------------------------------------------------

/** Signed log: log10 of large values, but 0 at zero and mirrored below it, so zeros and negatives still have a place. */
export const symlog = (v: number): number => Math.sign(v) * Math.log10(1 + Math.abs(v))
export const unsymlog = (t: number): number => Math.sign(t) * (10 ** Math.abs(t) - 1)

/**
 * Class edges `[min, ..., max]` that put about the same number of values in each of `classes` classes. Edges never repeat,
 * so values that pile up on one number give fewer classes (a class is [edge, next edge), the last one closed).
 */
export function quantileEdges(values: number[], classes: number): number[] {
  const v = values.filter(Number.isFinite).sort((a, b) => a - b)
  if (v.length === 0) return []
  const edges = [v[0]]
  for (let i = 1; i < classes; i++) {
    const e = v[Math.min(v.length - 1, Math.floor((i * v.length) / classes))]
    if (e > edges[edges.length - 1]) edges.push(e)
  }
  if (v[v.length - 1] > edges[edges.length - 1]) edges.push(v[v.length - 1])
  return edges
}

/** Classes of a quantile choropleth. */
const QUANTILE_CLASSES = 5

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
  // How values spread over the colors: a log scale compresses a few huge regions so the rest stay distinguishable, and
  // quantiles give every color about the same number of regions. Quantiles need at least two classes to mean anything.
  const edges = mapScale(spec) === 'quantile' ? quantileEdges(values, QUANTILE_CLASSES) : []
  const classed = edges.length >= 3
  const log = mapScale(spec) === 'log'
  const toScale = log ? symlog : (v: number): number => v
  const fromScale = log ? unsymlog : (v: number): number => v
  const ramp = mapReversed(spec) ? [...colorsOf(ctx).sequential].reverse() : colorsOf(ctx).sequential
  const legendAt = { orient: 'horizontal' as const, right: 12, bottom: 8 + lines.length * NOTE_LINE, textStyle: { color: c.muted, fontSize: 11 } }
  const visualMap = classed
    ? {
        type: 'piecewise',
        seriesIndex: 0,
        ...legendAt,
        itemWidth: 18,
        itemHeight: 10,
        itemGap: 10,
        textGap: 4,
        // A class can be switched off by clicking it, which fades its regions to the no-data fill.
        pieces: edges.slice(0, -1).map((lo, i) => ({
          ...(i === edges.length - 2 ? { gte: lo, lte: edges[i + 1] } : { gte: lo, lt: edges[i + 1] }),
          color: rampColor(ramp, (i / (edges.length - 2)) * (ramp.length - 1)),
          label: `${compact(lo)} – ${compact(edges[i + 1])}`
        })),
        outOfRange: { color: [noData(ctx)] }
      }
    : {
        type: 'continuous',
        min: toScale(min),
        max: toScale(max),
        seriesIndex: 0,
        ...legendAt,
        itemWidth: 10,
        itemHeight: 140,
        // Dragging the handles keeps only the regions in that range; the rest fall back to the no-data fill.
        calculable: true,
        formatter: (v: number | string) => compact(fromScale(Number(v))),
        textGap: 6,
        inRange: { color: ramp },
        outOfRange: { color: [noData(ctx)] }
      }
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
    visualMap,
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
        data: regions.filter((r) => r.y !== null).map((r) => ({ name: r.x, value: toScale(r.y as number) }))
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
  const heat = mapStyle(spec) === 'heat'
  // One series per value of the color field (a heatmap has one surface, so it ignores the split).
  const gs = heat ? [] : groups(rows, ctx, ctx.colorLabels)
  const b = base(spec, ctx, gs.length)
  // The legend sits above the map when there is one.
  const top0 = gs.length >= 2 ? 36 : 12
  // Rows behind a mark are worth a line of their own unless the measure already is that count.
  const showRows = !!spec.y && spec.agg !== 'count'
  const geo = {
    map: MAP_NAMES.points,
    roam: true,
    // Keep the map's proportions instead of stretching it to the box (a wide, short chart turned a city into a thin strip).
    preserveAspect: 'contain',
    scaleLimit: { min: 0.5, max: 80 },
    boundingCoords: pointBounds(rows),
    top: top0,
    bottom: 12 + lines.length * NOTE_LINE,
    left: 8,
    right: 8,
    silent: true,
    label: { show: false },
    itemStyle: { areaColor: noData(ctx), borderColor: ctx.dark ? '#4a4945' : c.surface, borderWidth: 0.6 }
  }
  if (heat) {
    // Weight by the measure when it can be (non-negative), else by the rows at each location. The colors top out at the
    // density of the busy areas (see `heatMax`), so they are not all painted in the top color.
    const byValue = ys.length > 0 && ys.every((v) => v >= 0) && top > 0
    const weights = rows.map((r) => (byValue ? (r.y ?? 0) : (r.n ?? 1)))
    const mark = rows.length > 400 ? { pointSize: 6, blurSize: 10 } : { pointSize: 14, blurSize: 22 }
    const cap = heatMax(rows.map((r, i): [number, number, number] => [r.v![1] as number, r.v![0] as number, weights[i]]), geo.boundingCoords, ctx.width, mark.pointSize + mark.blurSize)
    const ramp = colorsOf(ctx).sequential
    return {
      ...b,
      // A density surface has no marks to point at.
      tooltip: { ...(b.tooltip as object), show: false },
      visualMap: {
        type: 'continuous',
        min: 0,
        max: cap,
        seriesIndex: 0,
        orient: 'horizontal',
        right: 12,
        bottom: 8 + lines.length * NOTE_LINE,
        itemWidth: 10,
        itemHeight: 140,
        calculable: false,
        text: ['More', 'Less'],
        textGap: 6,
        textStyle: { color: c.muted, fontSize: 11 },
        // Fades in from nothing, so sparse areas stay the land's own color.
        inRange: { color: [withAlpha(ramp[1], 0), ...ramp.slice(1)] }
      },
      geo,
      series: [
        {
          type: 'heatmap',
          coordinateSystem: 'geo',
          data: rows.map((r, i) => [r.v![1], r.v![0], weights[i]]),
          ...mark
        }
      ],
      graphic: noteGraphic(lines, ctx)
    } as EChartsOption
  }
  return {
    ...b,
    tooltip: {
      ...(b.tooltip as object),
      trigger: 'item',
      formatter: (p: unknown) => {
        const { value, seriesName } = p as { value: [number, number, number | null, number | undefined]; seriesName: string }
        const [lon, lat, y, n] = value
        const head = gs.length > 1 ? `<b>${escapeHtml(seriesName)}</b><br/>` : ''
        const count = showRows && n !== undefined ? `<br/>Rows: ${full(n)}` : ''
        return `${head}${escapeHtml(latName)}: ${full(lat)}<br/>${escapeHtml(lonName)}: ${full(lon)}<br/><b>${escapeHtml(label)}: ${full(y)}</b>${count}`
      }
    },
    geo,
    series: gs.map((g) => ({
      type: 'scatter' as const,
      coordinateSystem: 'geo' as const,
      name: g.name || 'Locations',
      // The muted 'Other' goes under the named values (above the map, which is at z 2), or it paints over their colors.
      z: g.name === 'Other' ? 2.5 : 3,
      data: g.rows.map((r) => [r.v![1], r.v![0], r.y, r.n]),
      symbolSize: (v: [number, number, number | null]) => size(v[2]),
      itemStyle: { color: g.color, opacity: small ? 0.55 : 0.75, borderColor: c.surface, borderWidth: small ? 0 : 0.6 },
      emphasis: { itemStyle: { opacity: 1, borderColor: c.ink } },
      // Not `large`: ECharts' large mode ignores a symbolSize callback and then draws nothing at all, and there are at
      // most MAX_POINTS (5,000) points, which the ordinary renderer handles.
      large: false
    })),
    graphic: noteGraphic(lines, ctx)
  } as EChartsOption
}

/** A #rrggbb color as rgba() with the given opacity. */
function withAlpha(hex: string, a: number): string {
  const [r, g, b] = [1, 3, 5].map((k) => parseInt(hex.slice(k, k + 2), 16))
  return `rgba(${r},${g},${b},${a})`
}

/** The 98th percentile of the values once there are enough of them (so one outlier does not set the scale), else the largest. */
function highest(values: number[]): number {
  const v = values.filter(Number.isFinite).sort((a, b) => a - b)
  if (v.length === 0) return 0
  return v.length >= 50 ? v[Math.min(v.length - 1, Math.floor(v.length * 0.98))] : v[v.length - 1]
}

/**
 * Where the heat colors top out. A heatmap adds up the marks that overlap, so topping out at one mark's weight paints
 * every busy area in the top color. Instead, each point's neighbourhood (everything within a mark's reach at the map's
 * first view: `radius` px, on a map `width` px wide showing `bounds`, or the world) is summed, and the top is where
 * the busy areas are (only part of the sum lands on one pixel, as marks fade toward their edges). A mark's opacity is
 * its weight over this top and the canvas drops opacities below 1/255, so the top stays within 8 marks' weight: the
 * lightest places stay visible, and busier ones still tell apart.
 */
export function heatMax(points: [number, number, number][], bounds: ReturnType<typeof pointBounds>, width = 640, radius = 16): number {
  const single = highest(points.map((p) => p[2]))
  if (single <= 0) return 1
  const [spanX, spanY] = bounds ? [bounds[1][0] - bounds[0][0], bounds[0][1] - bounds[1][1]] : [360, 170]
  const box = Math.max(width - 16, 100)
  const reach = Math.max(radius / Math.min(box / spanX, (box * 0.6) / spanY), 1e-6)
  const at = (x: number, y: number): [number, number] => [Math.floor(x / reach), Math.floor(y / reach)]
  const sums = new Map<string, number>()
  for (const [x, y, w] of points) {
    const k = at(x, y).join()
    sums.set(k, (sums.get(k) ?? 0) + w)
  }
  const dense =
    highest(
      points.map(([x, y]) => {
        const [i, j] = at(x, y)
        let s = 0
        for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) s += sums.get(`${i + dx},${j + dy}`) ?? 0
        return s
      })
    ) * HEAT_SHARE
  return Math.min(Math.max(dense, single), single * HEAT_OVERLAP)
}

/** The share of a neighbourhood's weight that lands on one pixel: a mark's edges fade, and the box it is summed over is square. */
const HEAT_SHARE = 0.35
/** How many marks' weight the top of the heat scale may be. */
const HEAT_OVERLAP = 8

// --- Table and drill ---------------------------------------------------------------------------------------------------

function table(spec: ChartSpec, res: ChartResult): ResultTableData {
  const label = measureLabel(spec)
  if (isPoints(res)) {
    const [lat = 'Latitude'] = wellFields(spec, 'lat')
    const [lon = 'Longitude'] = wellFields(spec, 'lon')
    // Grouped cells are drawn at their centre; the colors and the rows behind each mark have columns when they exist.
    const cells = stat(res, 'cell') > 0
    const colored = res.rows.some((r) => r.c !== undefined)
    const counted = !!spec.y && spec.agg !== 'count'
    return {
      columns: [
        { label: cells ? `${lat} (cell centre)` : lat, numeric: true },
        { label: cells ? `${lon} (cell centre)` : lon, numeric: true },
        ...(colored ? [{ label: spec.color ?? 'Color' }] : []),
        ...(counted ? [{ label: 'Rows', numeric: true }] : []),
        { label, numeric: true }
      ],
      rows: res.rows.map((r) => [r.v?.[0] ?? null, r.v?.[1] ?? null, ...(colored ? [r.c ?? null] : []), ...(counted ? [r.n ?? null] : []), r.y])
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
