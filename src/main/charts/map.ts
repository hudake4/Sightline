// Map query. Wells: `x` (region names or codes) or `lat` + `lon` (numbers), and `y` (measure, optional; with `spec.agg`).
//
// Choropleth: the region field's distinct values are matched to the bundled maps (src/shared/geo), the map most rows
// belong to is chosen, and the measure is aggregated per *region* in SQL (so 'USA' and 'United States' make one region
// and averages stay true). Rows:
//   { x: region, y, path: [values] } one per region that has data; `path` lists the field's values that matched it
//   { x: null, y, path: [value] }    values that matched no region (most rows first, up to MAX_UNMATCHED_ROWS)
// Points: one row per distinct location { x: null, y, n, v: [lat, lon], c? }, largest first, up to MAX_POINTS (`n` is the
// rows at that location, `c` its color value). When there are more locations than that, they are grouped into the
// finest grid of cells that fits (CELL_STEPS), and each row is a cell at its centre.
// `stats` says what was left out (see MapStats), so the chart can report it instead of dropping data silently.
import type { ChartResult, ChartRow, ColumnInfo } from '../../shared/types.ts'
import { chooseScope, matchOn } from '../../shared/geo/match.ts'
import type { ChartQuery, QueryContext } from './types.ts'

/** Most distinct region values matched; a field with more is not a list of regions (the rest count as unmatched). */
export const MAX_REGION_VALUES = 20000
/** Unmatched values returned for the note and the Table view. */
export const MAX_UNMATCHED_ROWS = 50
/** Most point locations drawn. */
export const MAX_POINTS = 5000

/**
 * Keys of `ChartResult.stats` for a map.
 * Choropleth: `scope` (0 world, 1 US states), `regions`, `unmatchedValues`, `unmatchedRows`, `blankRows`, and `coded`
 * (1 when the region field is a text-as-number code, whose values are labels and cannot be filtered on directly).
 * Points: `points`, `missingRows` (latitude or longitude empty), `outOfRangeRows` (|lat| > 90 or |lon| > 180),
 * `swappedRows` (out of range, but in range with latitude and longitude swapped), and `cell` (the grid step in degrees,
 * present only when the locations were grouped into cells).
 */
export type MapStats = Record<string, number | null>

const full = (n: unknown): string => Number(n).toLocaleString('en-US')

export const query: ChartQuery = async (ctx) => {
  const [region] = ctx.well('x')
  if (region) return choropleth(ctx, region)
  const [lat] = ctx.well('lat')
  const [lon] = ctx.well('lon')
  if (lat && lon) return points(ctx, lat, lon)
  throw new Error('A map needs a country or state field, or a latitude and longitude pair')
}

async function choropleth(ctx: QueryContext, col: ColumnInfo): Promise<ChartResult> {
  const { run, ident, lit, and, dimExpr, num } = ctx.sql
  if (col.kind === 'numeric' && !col.coded) throw new Error(`"${col.name}" holds numbers; a map region needs country or state names or codes`)
  // Codes read as their labels; dates and booleans as text (they will not match, and are reported as such).
  const text = col.coded ? dimExpr(col, 'none') : `CAST(${ident(col.name)} AS VARCHAR)`
  const blank = `(${text} IS NULL OR trim(${text}) = '' OR ${text} = '(null)')`
  if (ctx.matched === 0) return { rows: [], truncated: false, matched: 0, stats: { scope: 0, regions: 0, unmatchedValues: 0, unmatchedRows: 0, blankRows: 0 } }
  const [counts] = await run(
    `SELECT count(*) FILTER (WHERE ${blank})::DOUBLE blank, count(*) FILTER (WHERE NOT ${blank})::DOUBLE filled, ` +
      `count(DISTINCT ${text}) FILTER (WHERE NOT ${blank})::DOUBLE distinct_values FROM ${ctx.ds.table} ${ctx.where}`
  )
  const distinct = await run(
    `SELECT ${text} v, count(*)::DOUBLE n FROM ${ctx.ds.table} ${and(ctx.where, `NOT ${blank}`)} GROUP BY 1 ORDER BY 2 DESC, 1 LIMIT ${MAX_REGION_VALUES}`
  )
  const values = distinct.map((r) => ({ value: String(r.v), n: Number(r.n) }))
  // The map is chosen from the whole column, not the filtered rows: a filter (or a click that drills into 'CA') must
  // never swap the US map for the world one because the codes that are left are shared by both.
  const everyValue = ctx.where
    ? (await run(`SELECT ${text} v, count(*)::DOUBLE n FROM ${ctx.ds.table} WHERE NOT ${blank} GROUP BY 1 ORDER BY 2 DESC, 1 LIMIT ${MAX_REGION_VALUES}`)).map((r) => ({ value: String(r.v), n: Number(r.n) }))
    : values
  const choice = matchOn(values, chooseScope(everyValue).scope)
  const stats: MapStats = { scope: choice.scope === 'us' ? 1 : 0, regions: 0, unmatchedValues: 0, unmatchedRows: 0, blankRows: Number(counts.blank), coded: col.coded ? 1 : 0 }
  if (values.length === 0) throw new Error(`"${col.name}" is empty in every row${ctx.where ? ' that passes the filters' : ''}`)
  if (choice.matches.size === 0) {
    const sample = values.slice(0, 3).map((v) => `"${v.value}"`).join(', ')
    throw new Error(`None of the values of "${col.name}" name a country or US state (e.g. ${sample}). Choose a field of country or state names or codes.`)
  }

  // Values past the distinct cap were never matched, so they count as unmatched too.
  const matchedRows = values.reduce((a, v) => a + (choice.matches.has(v.value) ? v.n : 0), 0)
  const unmatched = values.filter((v) => !choice.matches.has(v.value))
  stats.unmatchedRows = Number(counts.filled) - matchedRows
  stats.unmatchedValues = Number(counts.distinct_values) - choice.matches.size

  // Aggregate per region: a value -> region table joined on the field's text, so each region aggregates all its rows.
  const pairs = [...choice.matches].map(([v, r]) => `(${lit(v)}, ${lit(r)})`).join(', ')
  const regionRows = await run(
    `SELECT m.__sl_region x, ${ctx.yAgg} y FROM (SELECT ${text} AS __sl_key, * FROM ${ctx.ds.table} ${ctx.where}) t ` +
      `JOIN (VALUES ${pairs}) m(__sl_value, __sl_region) ON t.__sl_key = m.__sl_value GROUP BY 1 ORDER BY 2 DESC NULLS LAST, 1`
  )
  stats.regions = regionRows.length
  // Each region lists the field's values that make it up (most rows first): the Table view shows them, and a click
  // filters on them.
  const members = new Map<string, string[]>()
  for (const v of values) {
    const r = choice.matches.get(v.value)
    if (r) members.set(r, [...(members.get(r) ?? []), v.value])
  }
  const rows: ChartRow[] = regionRows.map((r) => ({ x: String(r.x), y: num(r.y), path: members.get(String(r.x)) ?? [] }))

  // The unmatched values with the most rows, measured like the regions, for the note and the Table view.
  const shown = unmatched.slice(0, MAX_UNMATCHED_ROWS)
  if (shown.length > 0) {
    const inList = shown.map((v) => lit(v.value)).join(', ')
    const miss = await run(`SELECT ${text} v, ${ctx.yAgg} y, count(*)::DOUBLE n FROM ${ctx.ds.table} ${and(ctx.where, `${text} IN (${inList})`)} GROUP BY 1 ORDER BY n DESC, 1`)
    for (const r of miss) rows.push({ x: null, path: [String(r.v)], y: num(r.y) })
  }
  return { rows, truncated: false, matched: ctx.matched, stats }
}

/**
 * Cell sizes (degrees) a crowded point map is grouped into, finest first: about 110 m up to about 1,100 km. The finest
 * one that leaves at most MAX_POINTS cells is used.
 */
export const CELL_STEPS = [0.001, 0.002, 0.005, 0.01, 0.02, 0.05, 0.1, 0.2, 0.5, 1, 2, 5, 10]

async function points(ctx: QueryContext, latCol: ColumnInfo, lonCol: ColumnInfo): Promise<ChartResult> {
  const { run, ident, and, num, colorExpr } = ctx.sql
  for (const [c, what] of [
    [latCol, 'Latitude'],
    [lonCol, 'Longitude']
  ] as const) {
    if (c.kind !== 'numeric' || c.coded) throw new Error(`${what} must be a number field; "${c.name}" is not`)
  }
  const lat = `CAST(${ident(latCol.name)} AS DOUBLE)`
  const lon = `CAST(${ident(lonCol.name)} AS DOUBLE)`
  const present = `${lat} IS NOT NULL AND ${lon} IS NOT NULL AND isfinite(${lat}) AND isfinite(${lon})`
  const inRange = `abs(${lat}) <= 90 AND abs(${lon}) <= 180`
  const [c] = await run(
    `SELECT count(*) FILTER (WHERE NOT (${present}))::DOUBLE missing, ` +
      `count(*) FILTER (WHERE ${present} AND NOT (${inRange}))::DOUBLE out_of_range, ` +
      `count(*) FILTER (WHERE ${present} AND NOT (${inRange}) AND abs(${lon}) <= 90 AND abs(${lat}) <= 180)::DOUBLE swapped ` +
      `FROM ${ctx.ds.table} ${ctx.where}`
  )
  const w = and(ctx.where, `${present} AND ${inRange}`)
  // The color field splits each location into one row per value (the top 7 values, the rest 'Other').
  const [colorCol] = ctx.well('color')
  const cs = colorCol ? await colorExpr(colorCol, ctx.where, 'count(*)', true) : undefined
  // Positions of the result columns: lat, lon, [c], y, n. Grouping and ordering use them, as a field may be named `y`.
  const group = cs ? '1, 2, 3' : '1, 2'
  const order = `${cs ? 4 : 3} DESC NULLS LAST, ${group}`
  const select = (latSql: string, lonSql: string): string =>
    `SELECT ${latSql} lat, ${lonSql} lon, ${cs ? `${cs} c, ` : ''}${ctx.yAgg} y, count(*)::DOUBLE n FROM ${ctx.ds.table} ${w} GROUP BY ${group} ORDER BY ${order} LIMIT ${MAX_POINTS + 1}`
  let located = await run(select(`round(${lat}, 6)`, `round(${lon}, 6)`))
  const [missing, outOfRange, swapped] = [Number(c.missing), Number(c.out_of_range), Number(c.swapped)]
  if (located.length === 0 && ctx.matched > 0) {
    const why = [missing > 0 ? `${full(missing)} without both values` : '', outOfRange > 0 ? `${full(outOfRange)} out of range` : ''].filter(Boolean).join(', ')
    const swap = swapped > 0 && swapped === outOfRange ? ' Latitude and longitude may be the wrong way round.' : ''
    throw new Error(`No row has a usable latitude and longitude (${why}).${swap}`)
  }

  // More locations than can be drawn: group them into the finest grid that fits, so every row is still counted
  // (a map that kept only the 5,000 largest locations hid most of a big dataset). A cell is drawn at its centre.
  let cell = 0
  if (located.length > MAX_POINTS) {
    const key = (s: number): string => `(floor(la / ${s}), floor(lo / ${s})${cs ? ', c' : ''})`
    const [cells] = await run(
      `SELECT ${CELL_STEPS.map((s, i) => `count(DISTINCT ${key(s)})::DOUBLE n${i}`).join(', ')} ` +
        `FROM (SELECT ${lat} la, ${lon} lo${cs ? `, ${cs} c` : ''} FROM ${ctx.ds.table} ${w}) p`
    )
    // Even the coarsest grid can overflow when a color field multiplies the cells; the rows are then cut as before.
    cell = CELL_STEPS.find((_, i) => Number(cells[`n${i}`]) <= MAX_POINTS) ?? CELL_STEPS[CELL_STEPS.length - 1]
    const centre = (v: string, s: number, limit: number): string => `least(${limit}, greatest(-${limit}, round((floor(${v} / ${s}) + 0.5) * ${s}, 6)))`
    located = await run(select(centre(lat, cell, 90), centre(lon, cell, 180)))
  }
  const rows: ChartRow[] = located.slice(0, MAX_POINTS).map((r) => ({ x: null, y: num(r.y), v: [num(r.lat), num(r.lon)], n: Number(r.n), ...(cs ? { c: String(r.c) } : {}) }))
  const stats: MapStats = { points: rows.length, missingRows: missing, outOfRangeRows: outOfRange, swappedRows: swapped, ...(cell > 0 ? { cell } : {}) }
  return { rows, truncated: located.length > MAX_POINTS, matched: ctx.matched, stats }
}
