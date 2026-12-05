// Foundation for the extended chart types (issue #27): registries, field wells, saved specs and the shared query shapes.
// node --experimental-strip-types scripts/test-chart-wells.mts
import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { register } from 'node:module'
import { fileURLToPath } from 'node:url'
import type { ChartDef } from '../src/shared/charts/types.ts'
import type { ChartSpec, ColumnInfo } from '../src/shared/types.ts'

// Some sources import each other without extensions (bundler style); teach plain node to find the .ts files.
register(
  'data:text/javascript,' +
    encodeURIComponent(`export async function resolve(s, c, next) {
      try { return await next(s, c) } catch (e) { if (s.startsWith('.')) return next(s + '.ts', c); throw e }
    }`)
)
const db = await import('../src/main/db.ts')
const { CHART_QUERIES } = await import('../src/main/charts/index.ts')
const { aggregateMeasures, pathRows, sampleMeasures } = await import('../src/main/charts/shapes.ts')
const { CHART_DEFS, CHART_TYPES, chartDef, EXTENDED_CHART_TYPES, hasColorWell, isExtendedChart, LEGACY_CHART_TYPES } = await import('../src/shared/charts/index.ts')
const { TOP_LEVEL_WELLS } = await import('../src/shared/charts/types.ts')
const { accepts, defaultTitle, fitWells, mapWells, wellFields, wellsReady, withWell } = await import('../src/shared/charts/wells.ts')
const { reconcileSpec, sanitizeSpec } = await import('../src/shared/workspace.ts')
const { pruneSpec } = await import('../src/renderer/src/lib/calcFields.ts')
const { pickFilters } = await import('../src/renderer/src/lib/sharedFilters.ts')

const ok = (label: string): void => console.log('ok  ', label)
const dir = mkdtempSync(join(tmpdir(), 'sightline-wells-'))
const csv = (name: string, text: string): string => {
  const p = join(dir, name)
  writeFileSync(p, text)
  return p
}

// --- Registries -------------------------------------------------------------------------------------------------
const EXPECTED = ['sankey', 'sunburst', 'radar', 'candlestick', 'parallel', 'scatterMatrix', 'kpi', 'map']
assert.deepEqual([...EXTENDED_CHART_TYPES].sort(), [...EXPECTED].sort(), 'every extended type has a definition')
assert.deepEqual(Object.keys(CHART_QUERIES).sort(), [...EXPECTED].sort(), 'every extended type has a query module')
assert.deepEqual(CHART_TYPES, [...LEGACY_CHART_TYPES, ...EXTENDED_CHART_TYPES])
for (const [key, def] of Object.entries(CHART_DEFS)) {
  assert.equal(def.type, key, `${key}: def.type matches its key`)
  const ids = def.wells.map((w) => w.id)
  assert.equal(new Set(ids).size, ids.length, `${key}: well ids are unique`)
  for (const w of def.wells) {
    assert.ok(w.max >= 1 && w.min >= 0 && w.min <= w.max, `${key}.${w.id}: 0 <= min <= max, max >= 1`)
    if ((TOP_LEVEL_WELLS as readonly string[]).includes(w.id)) assert.equal(w.max, 1, `${key}.${w.id}: top-level wells hold one field`)
  }
  assert.ok(def.prompt.length > 0, `${key}: has a prompt`)
}
for (const t of LEGACY_CHART_TYPES) assert.equal(chartDef(t), undefined)
assert.equal(isExtendedChart('bar'), false)
assert.equal(isExtendedChart('sankey'), true)
assert.equal(isExtendedChart('constructor' as never), false, 'prototype keys are not chart types')
assert.deepEqual([hasColorWell('bar'), hasColorWell('pie'), hasColorWell('parallel'), hasColorWell('sankey')], [true, false, true, false])
ok('registries list all eight types with consistent wells')

// --- Wells ------------------------------------------------------------------------------------------------------
const cols: ColumnInfo[] = [
  { name: 'region', type: 'VARCHAR', kind: 'text' },
  { name: 'segment', type: 'VARCHAR', kind: 'text' },
  { name: 'day', type: 'DATE', kind: 'temporal' },
  { name: 'sales', type: 'DOUBLE', kind: 'numeric' },
  { name: 'profit', type: 'DOUBLE', kind: 'numeric' },
  { name: 'qty', type: 'BIGINT', kind: 'numeric' },
  { name: 'segment code', type: 'INTEGER', kind: 'numeric', coded: { source: 'segment', labels: ['A', 'B'] } } as ColumnInfo
]
const col = (n: string): ColumnInfo => cols.find((c) => c.name === n)!
assert.deepEqual(
  (['region', 'day', 'sales', 'segment code'] as const).map((n) => [accepts(col(n), 'dimension'), accepts(col(n), 'measure'), accepts(col(n), 'temporal'), accepts(col(n), 'numeric')]),
  [
    [true, false, false, false],
    [true, false, true, false],
    [false, true, false, true],
    [true, false, false, true]
  ],
  'codes are dimensions, not measures'
)

const base: ChartSpec = { datasetId: 'ds', chart: 'sankey', timeBin: 'month', agg: 'sum', filters: [], limit: 30 }
let s = withWell(base, 'levels', ['region', 'segment'])
assert.deepEqual(wellFields(s, 'levels'), ['region', 'segment'])
s = withWell(s, 'y', ['sales'])
assert.equal(s.y, 'sales', 'y is the top-level field')
assert.deepEqual(wellFields(s, 'y'), ['sales'])
assert.deepEqual(withWell(s, 'levels', []).wells, undefined, 'clearing the last well removes `wells`')
assert.deepEqual(withWell(withWell(s, 'measures', ['qty']), 'levels', []).wells, { measures: ['qty'] })

// A ready copy of a definition, so readiness can be tested before any chart is built.
const ready = (def: ChartDef): ChartDef => ({ ...def, status: 'ready' })
const sankey = ready(CHART_DEFS.sankey)
const messy: ChartSpec = { ...base, x: 'region', color: 'segment', size: 'qty', y: 'sales', wells: { levels: ['region', 'sales', 'region', 'gone', 'segment', 'day', 'segment code', 'region'], measures: ['profit'] } }
const fitted = fitWells(messy, sankey, cols)
assert.deepEqual(fitted.wells, { levels: ['region', 'segment', 'day', 'segment code'] }, 'wrong kinds, unknown fields and repeats are dropped; capped at max; other wells cleared')
assert.deepEqual([fitted.x, fitted.color, fitted.size, fitted.y], [undefined, undefined, undefined, 'sales'], 'top-level wells the chart lacks are cleared')
assert.deepEqual(messy.wells?.measures, ['profit'], 'the stored spec is untouched')
assert.equal(fitWells({ ...messy, y: undefined }, sankey, cols).agg, 'count', 'no measure means count')
assert.equal(fitWells({ ...base, chart: 'radar', agg: 'avg', wells: { measures: ['sales', 'profit', 'qty'] } }, ready(CHART_DEFS.radar), cols).agg, 'avg', 'charts without a y well keep their aggregate')
assert.equal(wellsReady(fitted, sankey, cols), true)
assert.equal(wellsReady(withWell(fitted, 'levels', ['region']), sankey, cols), false, 'below the minimum')
assert.equal(wellsReady(fitted, { ...CHART_DEFS.sankey, status: 'planned' }, cols), false, 'planned charts are never ready')
const map = ready(CHART_DEFS.map)
assert.equal(wellsReady({ ...base, chart: 'map', x: 'region' }, map, cols), true, 'map: region alone')
assert.equal(wellsReady({ ...base, chart: 'map', wells: { lat: ['sales'] } }, map, cols), false, 'map: latitude alone')
assert.equal(wellsReady({ ...base, chart: 'map', wells: { lat: ['sales'], lon: ['profit'] } }, map, cols), true, 'map: lat/lon pair')
const candle = ready(CHART_DEFS.candlestick)
assert.equal(wellsReady({ ...base, chart: 'candlestick', x: 'day', wells: { open: ['sales'], high: ['sales'], low: ['sales'] } }, candle, cols), false, 'candlestick needs all four')
assert.equal(defaultTitle(sankey, fitted), 'Sankey of region, segment, day, segment code and sales')
assert.deepEqual(mapWells({ a: ['x', 'y'], b: ['y'] }, (f) => (f === 'y' ? undefined : f)), { a: ['x'] })
ok('wells: read/write, fit, readiness (incl. either/or), titles')

// --- Saved specs stay backward compatible ---------------------------------------------------------------------
const legacy = { chart: 'bar', x: 'region', y: 'sales', agg: 'sum', timeBin: 'month', limit: 30, filters: [] }
assert.deepEqual(sanitizeSpec(legacy), legacy, 'a spec saved before wells existed round-trips unchanged')
const saved = sanitizeSpec({ ...legacy, chart: 'sunburst', wells: { levels: ['region', 7, 'segment'], bad: 'x', empty: [] }, options: { period: 'year', n: 3, on: true, nan: NaN, obj: {} } })
assert.deepEqual(saved?.wells, { levels: ['region', 'segment'] }, 'only text fields survive in wells')
assert.deepEqual(saved?.options, { period: 'year', n: 3, on: true }, 'options keep plain settings')
assert.equal(sanitizeSpec({ ...legacy, wells: 'junk', options: [1] })?.wells, undefined)
assert.equal(sanitizeSpec({ ...legacy, wells: 'junk', options: [1] })?.options, undefined)
for (const t of EXPECTED) assert.equal(sanitizeSpec({ chart: t, filters: [] })?.chart, t, `${t} specs load`)
// A hostile saved file: '__proto__' / inherited names as well ids must not reach the sanitised spec's prototype or resolve to inherited values.
const hostile = sanitizeSpec(JSON.parse('{"chart":"sunburst","filters":[],"wells":{"__proto__":["a"],"constructor":["b"],"levels":["region"]}}'))
assert.ok(hostile, 'a spec with hostile well ids still loads')
assert.equal(Object.getPrototypeOf(hostile.wells ?? {}), Object.prototype, "'__proto__' does not become the wells' prototype")
assert.deepEqual(wellFields({ wells: { levels: ['region'] } }, 'toString'), [], 'inherited names are not wells')
assert.deepEqual(wellFields(hostile, 'levels'), ['region'])
const rec = reconcileSpec({ ...legacy, chart: 'radar', wells: { measures: ['sales', 'gone', 'profit'], other: ['gone'] } } as never, [{ name: 'region' }, { name: 'sales' }, { name: 'profit' }])
assert.deepEqual([(rec.spec as ChartSpec).wells, rec.dropped], [{ measures: ['sales', 'profit'] }, ['gone']])
const ds = { id: 'ds', name: 'd', path: 'd.csv', rowCount: 0, columns: [...cols, { name: 'margin', type: 'DOUBLE', kind: 'numeric' as const }] }
const pruned = pruneSpec({ ...base, chart: 'radar', wells: { measures: ['sales', 'old', 'nothing'] } }, ds, ['old', 'margin'])
assert.deepEqual(pruned.wells, { measures: ['sales', 'margin'] }, 'calculated-field renames follow into wells')
assert.equal(pruneSpec({ ...base, wells: { measures: ['nothing'] } }, ds).wells, undefined)
assert.equal('wells' in pruneSpec({ ...base }, ds), false, 'legacy specs gain no wells key')
const explicit = [{ field: 'region', op: 'in' as const, values: ['West'] }]
assert.deepEqual(pickFilters({ chart: 'sankey', x: undefined, color: undefined, timeBin: 'month' }, cols, { filters: explicit }), explicit)
ok('saved specs: legacy unchanged, wells/options sanitized, reconciled and pruned')

// --- Queries ------------------------------------------------------------------------------------------------------
const orders = await db.importFile(fileURLToPath(new URL('../sample-data/retail-orders.csv', import.meta.url)))
const q: ChartSpec = { datasetId: orders.id, chart: 'sankey', timeBin: 'month', agg: 'sum', filters: [], limit: 30 }
for (const t of EXPECTED.filter((t) => CHART_DEFS[t as keyof typeof CHART_DEFS].status === 'planned')) {
  await assert.rejects(db.chart({ ...q, chart: t as ChartSpec['chart'] }), /not available yet/, `${t} refuses until built`)
}
assert.ok((await db.chart({ ...q, chart: 'bar', x: 'region', y: 'sales' })).rows.length > 0, 'legacy charts still run')
ok('planned types refuse with a readable message; legacy charts unaffected')

const total = async (spec: ChartSpec): Promise<number> => (await db.chart({ ...spec, chart: 'bar', x: undefined })).rows[0].y as number
const ctx = await db.chartContext({ ...q, y: 'sales', wells: { levels: ['region', 'category'] } })
const levels = ctx.well('levels')
assert.deepEqual(levels.map((c) => c.name), ['region', 'category'])
await assert.rejects(db.chartContext({ ...q, wells: { levels: ['nope'] } }).then((c) => c.well('levels')), /Unknown levels field "nope"/)
const paths = await pathRows(ctx, levels)
const regions = new Set(paths.rows.map((r) => r.path![0]))
const categories = new Set(paths.rows.map((r) => r.path![1]))
assert.equal(paths.rows.length, regions.size * categories.size, 'one row per combination')
assert.equal(paths.truncated, false)
assert.ok(paths.rows.every((r, i) => i === 0 || (r.y as number) <= (paths.rows[i - 1].y as number)), 'largest first')
const sum = paths.rows.reduce((a, r) => a + (r.y as number), 0)
assert.ok(Math.abs(sum - (await total({ ...q, y: 'sales' }))) < 1e-6 * sum, 'path totals add up to the grand total')
const folded = await pathRows(ctx, levels, 2)
assert.equal(folded.truncated, true)
assert.ok(folded.rows.every((r) => r.path!.length === 2))
assert.ok(new Set(folded.rows.map((r) => r.path![0])).size <= 3 && folded.rows.some((r) => r.path![0] === 'Other'), 'past 2 values fold into Other')
assert.ok(Math.abs(folded.rows.reduce((a, r) => a + (r.y as number), 0) - sum) < 1e-6 * sum, 'folding keeps the total')
const counted = await pathRows(await db.chartContext({ ...q, wells: { levels: ['region', 'segment'] } }), [db.get(orders.id).columns.find((c) => c.name === 'region')!])
assert.equal(counted.rows.reduce((a, r) => a + (r.y as number), 0), orders.rowCount, 'no measure counts rows')
const dated = await pathRows(await db.chartContext({ ...q, timeBin: 'year' }), [db.get(orders.id).columns.find((c) => c.name === 'order_date')!])
assert.ok(dated.rows.every((r) => /^\d{4}-01-01$/.test(r.path![0])), 'dates are binned by the time bin')
ok(`pathRows: ${paths.rows.length} combinations, folding and totals`)

const measureCols = ['sales', 'profit', 'quantity'].map((n) => db.get(orders.id).columns.find((c) => c.name === n)!)
const regionCol = db.get(orders.id).columns.find((c) => c.name === 'region')!
const avgCtx = await db.chartContext({ ...q, agg: 'avg' })
const per = await aggregateMeasures(avgCtx, measureCols, { by: regionCol, top: 2 })
assert.equal(per.rows.length, 2)
assert.equal(per.truncated, true)
const bar = await db.chart({ ...q, chart: 'bar', x: 'region', y: 'profit', agg: 'avg' })
for (const r of per.rows) {
  assert.equal(r.v!.length, 3)
  const expected = bar.rows.find((b) => b.x === r.x)!.y as number
  assert.ok(Math.abs((r.v![1] as number) - expected) < 1e-9, `avg profit for ${r.x} matches the bar chart`)
}
const all = await aggregateMeasures(avgCtx, measureCols)
assert.deepEqual([all.rows.length, all.rows[0].x], [1, 'All'])
const none = await aggregateMeasures(await db.chartContext({ ...q, filters: [{ field: 'region', op: 'in', values: ['Nowhere'] }] }), measureCols)
assert.equal(none.rows.length, 0, 'no rows, no aggregate row')
ok('aggregateMeasures: per category (top N) and overall')

const sampled = await sampleMeasures(ctx, measureCols, { sample: 100, color: db.get(orders.id).columns.find((c) => c.name === 'category')! })
assert.deepEqual([sampled.rows.length, sampled.truncated], [100, true])
assert.ok(sampled.rows.every((r) => r.v!.length === 3 && r.v!.every((v) => typeof v === 'number') && typeof r.c === 'string'))
const tiny = await db.importFile(csv('tiny.csv', 'a,b,g\n1,2,x\n2,,x\n,4,y\n5,6,y\n'))
const tinyCols = db.get(tiny.id).columns
const tinyRows = await sampleMeasures(await db.chartContext({ ...q, datasetId: tiny.id }), tinyCols.filter((c) => c.name === 'a' || c.name === 'b'), { sample: 50 })
assert.equal(tinyRows.truncated, false)
assert.deepEqual(tinyRows.rows.map((r) => r.v).sort(), [[1, 2], [5, 6]], 'rows missing a measure are left out')
await assert.rejects(sampleMeasures(await db.chartContext({ ...q, datasetId: tiny.id }), tinyCols, { sample: 5 }), /must be numeric/)
ok('sampleMeasures: sampling, color split, nulls dropped, text refused')

// Hostile field names are quoted in every shape.
const evil = await db.importFile(csv('evil.csv', '"x""; DROP TABLE t_1; --","y\'z",g\n1,2,a\n3,4,b\n'))
const [ex, ey, eg] = db.get(evil.id).columns
const eCtx = await db.chartContext({ ...q, datasetId: evil.id, wells: { levels: [eg.name, ex.name] } })
assert.equal((await pathRows(eCtx, [eg, ey])).rows.length, 2)
assert.equal((await aggregateMeasures(eCtx, [ex, ey], { by: eg })).rows.length, 2)
assert.equal((await sampleMeasures(eCtx, [ex, ey], { sample: 10, color: eg })).rows.length, 2)
assert.equal((await db.preview(orders.id, 1)).length, 1, 'tables still there')
ok('hostile field names are escaped')

console.log('all chart-well checks passed')
process.exit(0)
