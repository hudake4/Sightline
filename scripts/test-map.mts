// Map chart (issue #27): region-name matching, geographic-field detection, the bundled boundaries, the query and the
// ECharts option.
// node --experimental-strip-types scripts/test-map.mts
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { register } from 'node:module'
import { fileURLToPath } from 'node:url'
import type { ChartResult, ChartSpec, ColumnInfo } from '../src/shared/types.ts'

// Some sources import each other without extensions (bundler style); teach plain node to find the .ts files.
register(
  'data:text/javascript,' +
    encodeURIComponent(`export async function resolve(s, c, next) {
      try { return await next(s, c) } catch (e) { if (s.startsWith('.')) return next(s + '.ts', c); throw e }
    }`)
)
const db = await import('../src/main/db.ts')
const { normalizeRegion, regionVariants } = await import('../src/shared/geo/normalize.ts')
const { chooseScope, matchRegion, regionNames } = await import('../src/shared/geo/match.ts')
const { geoRole, suggestMapWells } = await import('../src/shared/geo/detect.ts')
const { US_STATES, WORLD_REGIONS } = await import('../src/shared/geo/regions.ts')
const { CHART_DEFS } = await import('../src/shared/charts/index.ts')
const { mapDefaults } = await import('../src/shared/charts/map.ts')
const { fitWells, wellsReady } = await import('../src/shared/charts/wells.ts')
const { MAX_POINTS } = await import('../src/main/charts/map.ts')

const ok = (label: string): void => console.log('ok  ', label)
const root = (rel: string): string => fileURLToPath(new URL(`../${rel}`, import.meta.url))
const dir = mkdtempSync(join(tmpdir(), 'sightline-map-'))
const csv = (name: string, text: string): string => {
  const p = join(dir, name)
  writeFileSync(p, text)
  return p
}

// --- Name matching -------------------------------------------------------------------------------------------------
assert.equal(normalizeRegion("  Côte d’Ivoire "), 'cote divoire')
assert.equal(normalizeRegion('U.S.A.'), 'usa')
assert.equal(normalizeRegion('St. Kitts & Nevis'), normalizeRegion('Saint Kitts and Nevis'))
assert.equal(normalizeRegion('The Gambia'), 'gambia')
assert.equal(normalizeRegion('Cook Is.'), normalizeRegion('Cook Islands'))
assert.deepEqual(regionVariants('Korea, Republic of'), ['Republic of Korea'])
assert.deepEqual(regionVariants('Bolivia (Plurinational State of)'), ['Bolivia'])

const world = (v: string | null): string | null => matchRegion(v, 'world')
const cases: [string, string][] = [
  ['United States', 'United States'],
  ['USA', 'United States'],
  ['u.s.', 'United States'],
  ['  united states of america ', 'United States'],
  ['US', 'United States'],
  ['GBR', 'United Kingdom'],
  ['UK', 'United Kingdom'],
  ['great britain', 'United Kingdom'],
  ['DEU', 'Germany'],
  ['de', 'Germany'],
  ['GERMANY', 'Germany'],
  ["Cote d'Ivoire", "Côte d'Ivoire"],
  ['Ivory Coast', "Côte d'Ivoire"],
  ['Korea, Rep.', 'South Korea'],
  ['Korea, Republic of', 'South Korea'],
  ["Korea, Dem. People's Rep.", 'North Korea'],
  ['Russian Federation', 'Russia'],
  ['Viet Nam', 'Vietnam'],
  ['Czech Republic', 'Czechia'],
  ['Congo, Dem. Rep.', 'Democratic Republic of the Congo'],
  ['Congo (Brazzaville)', 'Republic of the Congo'],
  ['Gambia, The', 'The Gambia'],
  ['Bolivia (Plurinational State of)', 'Bolivia'],
  ['Iran, Islamic Rep.', 'Iran'],
  ['Türkiye', 'Turkey'],
  ['Burma', 'Myanmar'],
  ['Swaziland', 'Eswatini'],
  ['Cape Verde', 'Cabo Verde'],
  ['St. Lucia', 'Saint Lucia'],
  ['Hong Kong SAR, China', 'Hong Kong'],
  ['FR', 'France'],
  ['NOR', 'Norway'],
  ['XK', 'Kosovo'],
  ['TW', 'Taiwan'],
  ['Holland', 'Netherlands'],
  ['Singapore', 'Singapore']
]
for (const [value, region] of cases) assert.equal(world(value), region, `world: "${value}" -> ${region}`)
for (const miss of ['Atlantis', 'Untied States', 'England', '', '   ', 'N/A', '(null)', 'Antarctica']) assert.equal(world(miss), null, `world: "${miss}" matches nothing`)
assert.equal(world(null), null)
const us = (v: string): string | null => matchRegion(v, 'us')
for (const [value, state] of [
  ['CA', 'California'],
  ['ca', 'California'],
  ['US-NY', 'New York'],
  ['Calif.', 'California'],
  ['new york', 'New York'],
  ['Washington, D.C.', 'District of Columbia'],
  ['DC', 'District of Columbia'],
  ['Washington', 'Washington'],
  ['N.C.', 'North Carolina'],
  ['Georgia', 'Georgia']
] as const)
  assert.equal(us(value), state, `us: "${value}" -> ${state}`)
assert.equal(us('Germany'), null)

assert.equal(chooseScope([{ value: 'CA', n: 10 }, { value: 'TX', n: 5 }, { value: 'NY', n: 4 }, { value: 'WY', n: 1 }]).scope, 'us', 'postal codes are US states')
assert.equal(chooseScope([{ value: 'CA', n: 10 }, { value: 'DE', n: 5 }, { value: 'FR', n: 4 }, { value: 'JP', n: 1 }]).scope, 'world', 'ISO codes are countries')
assert.equal(chooseScope([{ value: 'Georgia', n: 3 }]).scope, 'world', 'a tie goes to the world map')
assert.equal(chooseScope([{ value: 'Georgia', n: 3 }, { value: 'Ohio', n: 1 }]).scope, 'us')
assert.equal(chooseScope([]).matches.size, 0)
ok(`name matching: ${cases.length} world spellings, US states, scope choice`)

// --- Field detection by name ----------------------------------------------------------------------------------------
assert.deepEqual(
  ['Country', 'ship_country', 'ISO3', 'iso_code', 'us_state', 'Province', 'Latitude', 'pickup_lat', 'lng', 'long', 'LON', 'flat_rate', 'longest_wait', 'region', 'iso_date', 'statement'].map(geoRole),
  ['country', 'country', 'country', 'country', 'state', 'state', 'lat', 'lat', 'lon', 'lon', 'lon', null, null, null, null, null]
)
const c = (name: string, kind: ColumnInfo['kind']): ColumnInfo => ({ name, type: kind === 'numeric' ? 'DOUBLE' : 'VARCHAR', kind })
const cols = [c('region', 'text'), c('sales', 'numeric'), c('State', 'text'), c('lat', 'numeric'), c('lon', 'numeric')]
assert.deepEqual(suggestMapWells(cols), { x: 'State' })
assert.deepEqual(suggestMapWells([...cols, c('Country', 'text')]), { x: 'Country' }, 'country before state')
assert.deepEqual(suggestMapWells(cols.filter((x) => x.name !== 'State')), { lat: 'lat', lon: 'lon' })
assert.equal(suggestMapWells([c('region', 'text'), c('sales', 'numeric')]), undefined)

const spec0: ChartSpec = { datasetId: 'ds', chart: 'bar', x: 'region', y: 'sales', timeBin: 'month', agg: 'sum', filters: [], limit: 30 }
assert.deepEqual(mapDefaults('bar', spec0, cols), {}, 'other chart types are untouched')
assert.deepEqual(mapDefaults('map', spec0, cols), { x: 'State' }, 'a non-geographic X gives way to a state field')
assert.deepEqual(mapDefaults('map', { ...spec0, x: 'State' }, [...cols, c('Country', 'text')]), {}, 'a geographic X is kept')
assert.deepEqual(mapDefaults('map', spec0, cols.filter((x) => x.name !== 'State')), { x: undefined, wells: { lat: ['lat'], lon: ['lon'] } })
assert.deepEqual(mapDefaults('map', { ...spec0, y: 'lat' }, cols.filter((x) => x.name !== 'State')), { x: undefined, y: undefined, agg: 'count', wells: { lat: ['lat'], lon: ['lon'] } }, 'a coordinate as the measure gives way to a count')
assert.deepEqual(mapDefaults('map', spec0, [c('region', 'text')]), {}, 'nothing geographic: X stays')
ok('geographic fields detected by name; map defaults')

// --- Definition -----------------------------------------------------------------------------------------------------
const def = CHART_DEFS.map
assert.equal(def.status, 'ready')
const allCols = [...cols, c('Country', 'text')]
assert.equal(wellsReady({ ...spec0, chart: 'map', x: 'Country' }, def, allCols), true)
assert.equal(wellsReady({ ...spec0, chart: 'map', x: undefined, wells: { lat: ['lat'] } }, def, allCols), false)
assert.equal(wellsReady({ ...spec0, chart: 'map', x: undefined, wells: { lat: ['lat'], lon: ['lon'] } }, def, allCols), true)
assert.equal(def.title!({ ...spec0, chart: 'map', x: 'Country' }), 'Sum of sales by Country')
assert.equal(def.title!({ ...spec0, chart: 'map', x: undefined, y: undefined, agg: 'count', wells: { lat: ['lat'], lon: ['lon'] } }), 'Count of records at lat, lon')
ok('definition: ready, either/or readiness, titles')

// --- Bundled boundaries ---------------------------------------------------------------------------------------------
type FC = { type: string; features: { type: string; properties: { name: string }; geometry: { type: string; coordinates: unknown } }[] }
const worldGeo = JSON.parse(readFileSync(root('src/renderer/src/assets/geo/world.json'), 'utf8')) as FC
const usGeo = JSON.parse(readFileSync(root('src/renderer/src/assets/geo/us-states.json'), 'utf8')) as FC
for (const [label, geo, names, rows, budget] of [
  ['world', worldGeo, regionNames('world'), WORLD_REGIONS, 320],
  ['us', usGeo, regionNames('us'), US_STATES, 100]
] as const) {
  const featureNames = geo.features.map((f) => f.properties.name).sort()
  assert.deepEqual(featureNames, [...names].sort(), `${label}: one feature per gazetteer region, same names`)
  assert.equal(new Set(featureNames).size, featureNames.length, `${label}: feature names are unique`)
  assert.equal(rows.length, names.length)
  for (const f of geo.features) {
    assert.ok(f.geometry.type === 'Polygon' || f.geometry.type === 'MultiPolygon', `${label}/${f.properties.name}: polygon`)
    const polys = (f.geometry.type === 'Polygon' ? [f.geometry.coordinates] : f.geometry.coordinates) as number[][][][]
    assert.ok(polys.length > 0)
    for (const ring of polys.flat()) {
      assert.ok(ring.length >= 4, `${label}/${f.properties.name}: rings have 4+ points`)
      assert.deepEqual(ring[0], ring[ring.length - 1], `${label}/${f.properties.name}: rings are closed`)
      for (const [x, y] of ring) assert.ok(Number.isFinite(x) && Number.isFinite(y) && Math.abs(y) <= 90 && x >= -360 && x <= 180)
    }
  }
  const kb = statSync(root(`src/renderer/src/assets/geo/${label === 'us' ? 'us-states' : 'world'}.json`)).size / 1024
  assert.ok(kb < budget, `${label}: ${kb.toFixed(0)} KB is within the ${budget} KB budget`)
}
assert.equal(usGeo.features.length, 56, '50 states, DC and the 5 inhabited territories')
const TERRITORIES: [string, string[]][] = [
  ['Puerto Rico', ['PR', 'PRI', 'puerto rico', 'Commonwealth of Puerto Rico']],
  ['Guam', ['GU', 'GUM']],
  ['United States Virgin Islands', ['VI', 'US Virgin Islands', 'Virgin Islands (U.S.)']],
  ['Northern Mariana Islands', ['MP', 'N. Mariana Is.']],
  ['American Samoa', ['AS', 'ASM']]
]
for (const [name, spellings] of TERRITORIES) for (const s of spellings) assert.equal(matchRegion(s, 'us'), name, `"${s}" is ${name} on the US map`)
assert.equal(matchRegion('DC', 'us'), 'District of Columbia')
assert.equal(matchRegion('GA', 'us'), 'Georgia')
// An alias never points at two regions within one map.
for (const rows of [WORLD_REGIONS, US_STATES]) {
  const owner = new Map<string, string>()
  for (const [name, ...aliases] of rows)
    for (const a of [name, ...aliases]) {
      const k = normalizeRegion(a)
      assert.ok(!owner.has(k) || owner.get(k) === name, `"${a}" is claimed by ${owner.get(k)} and ${name}`)
      owner.set(k, name)
    }
}
ok(`boundaries: ${worldGeo.features.length} countries and ${usGeo.features.length} states match the gazetteer; valid rings; within size budgets`)

// --- Query: choropleth ----------------------------------------------------------------------------------------------
const run = (spec: Partial<ChartSpec> & { datasetId: string }): Promise<ChartResult> =>
  db.chart({ chart: 'map', timeBin: 'month', agg: 'sum', filters: [], limit: 30, ...spec } as ChartSpec)
const sales = await db.importFile(
  csv(
    'countries.csv',
    [
      'country,sales,qty',
      'USA,100,1',
      'United States,300,2',
      ' united states ,50,3',
      'Germany,40,1',
      'DEU,60,1',
      "Côte d'Ivoire,10,1",
      "cote d'ivoire,5,1",
      'Atlantis,7,1',
      'Atlantis,3,1',
      'Narnia,1,1',
      ',9,1',
      '   ,2,1',
      'Japan,,1'
    ].join('\n') + '\n'
  )
)
const res = await run({ datasetId: sales.id, x: 'country', y: 'sales' })
const regionRows = res.rows.filter((r) => r.x !== null)
const byRegion = Object.fromEntries(regionRows.map((r) => [r.x, r.y]))
assert.deepEqual(byRegion, { 'United States': 450, Germany: 100, "Côte d'Ivoire": 15, Japan: null }, 'spellings of one region aggregate together')
assert.deepEqual(regionRows.map((r) => r.x), ['United States', 'Germany', "Côte d'Ivoire", 'Japan'], 'largest first, no value last')
assert.deepEqual(new Set(regionRows.find((r) => r.x === 'United States')!.path), new Set(['USA', 'United States', ' united states ']), 'each region lists its values')
const unmatched = res.rows.filter((r) => r.x === null)
assert.deepEqual(unmatched.map((r) => [r.path![0], r.y]), [['Atlantis', 10], ['Narnia', 1]], 'unmatched values are listed with their measure')
assert.deepEqual(res.stats, { scope: 0, regions: 4, unmatchedValues: 2, unmatchedRows: 3, blankRows: 2, coded: 0 })
assert.equal(res.matched, 13)
const grand = (await db.chart({ datasetId: sales.id, chart: 'bar', timeBin: 'month', agg: 'sum', y: 'sales', filters: [], limit: 30 })).rows[0].y as number
assert.equal(res.rows.reduce((a, r) => a + (r.y ?? 0), 0) + 11, grand, 'regions + unmatched + blanks add up to the total')

const avg = await run({ datasetId: sales.id, x: 'country', y: 'sales', agg: 'avg' })
assert.equal(avg.rows.find((r) => r.x === 'United States')!.y, 150, 'averages are per region, not averages of averages')
const counted = await run({ datasetId: sales.id, x: 'country' })
assert.equal(counted.rows.find((r) => r.x === 'United States')!.y, 3, 'no measure counts rows')
const filtered = await run({ datasetId: sales.id, x: 'country', y: 'sales', filters: [{ field: 'country', op: 'in', values: ['USA', 'United States'] }] })
assert.deepEqual(filtered.rows.map((r) => [r.x, r.y]), [['United States', 400]])
const none = await run({ datasetId: sales.id, x: 'country', filters: [{ field: 'country', op: 'in', values: ['nowhere'] }] })
assert.deepEqual([none.rows.length, none.matched], [0, 0], 'no rows after filters: empty result, no error')
await assert.rejects(run({ datasetId: sales.id, x: 'country', filters: [{ field: 'country', op: 'in', values: ['Atlantis', 'Narnia'] }] }), /None of the values of "country" name a country or US state \(e\.g\. "Atlantis", "Narnia"\)/)
await assert.rejects(run({ datasetId: sales.id, x: 'country', filters: [{ field: 'country', op: 'in', values: ['(null)', '   '] }] }), /"country" is empty in every row that passes the filters/)
ok(`choropleth query: ${regionRows.length} regions, ${unmatched.length} unmatched values reported, blanks counted, totals and averages true`)

const states = await db.importFile(csv('states.csv', 'state,profit\nCA,10\nCalifornia,5\nTX,3\nNY,2\nGeorgia,1\nnot a state,4\n'))
const st = await run({ datasetId: states.id, x: 'state', y: 'profit' })
assert.equal(st.stats?.scope, 1, 'postal codes and names pick the US map')
assert.deepEqual(st.rows.filter((r) => r.x !== null).map((r) => [r.x, r.y]), [['California', 15], ['Texas', 3], ['New York', 2], ['Georgia', 1]])
assert.deepEqual([st.stats?.unmatchedValues, st.stats?.unmatchedRows], [1, 1])
// A filter (or a click that drills into one state) must not swap the US map for the world map: CA, IN, PA... are country codes too.
const drilled = await run({ datasetId: states.id, x: 'state', y: 'profit', filters: [{ field: 'state', op: 'in', values: ['CA'] }] })
assert.equal(drilled.stats?.scope, 1, 'drilling into CA keeps the US map')
assert.deepEqual(drilled.rows.map((r) => [r.x, r.y]), [['California', 10]], 'CA stays California, not Canada')
const codes = await db.importFile(csv('codes.csv', 'state,v\nCA,1\nIN,2\nPA,3\nTX,4\nNY,5\n'))
const two = await run({ datasetId: codes.id, x: 'state', y: 'v', filters: [{ field: 'state', op: 'in', values: ['IN', 'PA'] }] })
assert.deepEqual(two.rows.map((r) => r.x).sort(), ['Indiana', 'Pennsylvania'], 'IN and PA stay Indiana and Pennsylvania, not India and Panama')
assert.equal(matchRegion('Islands', 'world'), null, 'a lone "Islands" is not Iceland')
assert.equal(matchRegion('Saint', 'world'), null, 'a lone "Saint" is not São Tomé')
assert.equal(matchRegion('Cayman Islands', 'world'), 'Cayman Islands', 'the island abbreviations still work inside a name')
ok('the chosen map is stable under filters and drill-down; lone words do not match country codes')

const products = await db.importFile(fileURLToPath(new URL('../sample-data/retail-orders.csv', import.meta.url)))
await assert.rejects(run({ datasetId: products.id, x: 'region' }), /None of the values of "region" name a country or US state/, 'a non-geographic field says so')

const evil = await db.importFile(csv('evil.csv', `"c""; DROP TABLE x; --","v'al"\nFrance,1\nO'Neill Land,2\nfrance,3\n`))
const [ec, ev] = db.get(evil.id).columns
const er = await run({ datasetId: evil.id, x: ec.name, y: ev.name })
assert.deepEqual(er.rows.map((r) => [r.x, r.y]), [['France', 4], [null, 2]], 'hostile field names and quotes in values are escaped')
ok('choropleth query: US states, non-geographic and hostile fields')

// --- Query: points --------------------------------------------------------------------------------------------------
const pts = await db.importFile(
  csv('points.csv', ['place,lat,lon,amount', 'a,40.7,-74.0,5', 'a2,40.7,-74.0,7', 'b,51.5,-0.1,3', 'c,95,10,1', 'd,-74,140.5,2', 'e,,10,1', 'f,10,,1', 'g,45,200,1', 'h,-33.9,151.2,4'].join('\n') + '\n')
)
const pr = await run({ datasetId: pts.id, wells: { lat: ['lat'], lon: ['lon'] }, y: 'amount' })
assert.deepEqual(pr.rows.map((r) => [r.v, r.y]), [[[40.7, -74], 12], [[-33.9, 151.2], 4], [[51.5, -0.1], 3], [[-74, 140.5], 2]], 'locations aggregate; out-of-range and missing rows left out')
assert.deepEqual(pr.stats, { points: 4, missingRows: 2, outOfRangeRows: 2, swappedRows: 1 })
assert.equal(pr.truncated, false)
const swappedCsv = await db.importFile(csv('swapped.csv', 'lat,lon\n151.2,-33.9\n140,10\n'))
await assert.rejects(run({ datasetId: swappedCsv.id, wells: { lat: ['lat'], lon: ['lon'] } }), /latitude and longitude \(2 out of range\)\. Latitude and longitude may be the wrong way round/)
assert.equal((await run({ datasetId: swappedCsv.id, wells: { lat: ['lon'], lon: ['lat'] } })).rows.length, 2, 'swapping the wells fixes it')
const many = await db.importFile(csv('many.csv', 'lat,lon\n' + Array.from({ length: MAX_POINTS + 10 }, (_, i) => `${(i % 170) - 85},${Math.floor(i / 170) - 170}`).join('\n') + '\n'))
const mr = await run({ datasetId: many.id, wells: { lat: ['lat'], lon: ['lon'] } })
// More locations than MAX_POINTS (5,010 distinct) are grouped into the finest grid that fits, so every row still counts.
assert.deepEqual([mr.rows.length <= MAX_POINTS, mr.truncated, mr.stats?.cell], [true, false, 2], 'crowded points are grouped into cells, not cut off')
assert.equal(mr.rows.reduce((a, r) => a + (r.n ?? 0), 0), MAX_POINTS + 10, 'every row is in some cell')
assert.equal(mr.rows.reduce((a, r) => a + (r.y ?? 0), 0), MAX_POINTS + 10, 'a count measure adds up to the rows')
assert.ok(mr.rows.every((r) => Math.abs(r.v![0]!) <= 90 && Math.abs(r.v![1]!) <= 180), 'cell centres stay on the globe')
assert.equal(mr.stats?.points, mr.rows.length)
const few = await run({ datasetId: pts.id, wells: { lat: ['lat'], lon: ['lon'] } })
assert.equal(few.stats?.cell, undefined, 'a map that fits is not grouped')
const manyAvg = await db.importFile(csv('many-avg.csv', 'lat,lon,v\n' + Array.from({ length: MAX_POINTS + 10 }, (_, i) => `${(i % 170) - 85},${Math.floor(i / 170) - 170},${i % 2 ? 10 : 20}`).join('\n') + '\n'))
const sumCells = await run({ datasetId: manyAvg.id, wells: { lat: ['lat'], lon: ['lon'] }, y: 'v', agg: 'sum' })
assert.equal(sumCells.rows.reduce((a, r) => a + (r.y ?? 0), 0), (MAX_POINTS + 10) / 2 * 30, 'a sum over the cells equals the sum over the rows')
const avgCells = await run({ datasetId: manyAvg.id, wells: { lat: ['lat'], lon: ['lon'] }, y: 'v', agg: 'avg' })
assert.ok(avgCells.rows.every((r) => r.y !== null && r.y >= 10 && r.y <= 20), 'an average is per cell, not an average of averages')
// A color field splits each location into one row per value (top 7 + Other), exact or grouped.
const colored = await db.importFile(csv('colored.csv', ['kind,lat,lon,amount', 'a,40.7,-74.0,5', 'b,40.7,-74.0,7', 'a,51.5,-0.1,3', 'a,51.5,-0.1,1', 'b,-33.9,151.2,4'].join('\n') + '\n'))
const cr = await run({ datasetId: colored.id, wells: { lat: ['lat'], lon: ['lon'] }, color: 'kind', y: 'amount' })
assert.deepEqual(
  cr.rows.map((r) => [r.v, r.c, r.y, r.n]),
  [[[40.7, -74], 'b', 7, 1], [[40.7, -74], 'a', 5, 1], [[-33.9, 151.2], 'b', 4, 1], [[51.5, -0.1], 'a', 4, 2]],
  'one row per location and color value, with the rows behind it'
)
const uncoloured = await run({ datasetId: colored.id, wells: { lat: ['lat'], lon: ['lon'] }, y: 'amount' })
assert.ok(uncoloured.rows.every((r) => r.c === undefined), 'no color field, no color values')
const manyColored = await db.importFile(csv('many-colored.csv', 'k,lat,lon\n' + Array.from({ length: MAX_POINTS + 10 }, (_, i) => `${i % 3 ? 'p' : 'q'},${(i % 170) - 85},${Math.floor(i / 170) - 170}`).join('\n') + '\n'))
const mc = await run({ datasetId: manyColored.id, wells: { lat: ['lat'], lon: ['lon'] }, color: 'k' })
assert.ok(mc.stats?.cell && mc.rows.length <= MAX_POINTS && !mc.truncated, 'colored points are grouped too')
assert.equal(mc.rows.reduce((a, r) => a + (r.n ?? 0), 0), MAX_POINTS + 10)
assert.deepEqual([...new Set(mc.rows.map((r) => r.c))].sort(), ['p', 'q'])
// Even the coarsest grid (10°) can overflow once colors multiply the cells: the largest rows are kept, as before.
const flood = await db.importFile(
  csv(
    'flood.csv',
    'k,lat,lon\n' +
      Array.from({ length: 648 * 9 }, (_, i) => `k${i % 9},${-85 + (Math.floor(i / 9) % 18) * 10},${-175 + (Math.floor(i / 9 / 18) % 36) * 10}`).join('\n') +
      '\n'
  )
)
const fl = await run({ datasetId: flood.id, wells: { lat: ['lat'], lon: ['lon'] }, color: 'k' })
assert.deepEqual([fl.rows.length, fl.truncated, fl.stats?.cell], [MAX_POINTS, true, 10], 'beyond the coarsest grid the rows are cut')
const textLat = await db.importFile(csv('textlat.csv', 'lat,lon\nnorth,1\n'))
await assert.rejects(run({ datasetId: textLat.id, wells: { lat: ['lat'], lon: ['lon'] } }), /Latitude must be a number field/)
// US cities and territories: every one lands (none is range-checked away), including east of the date line (Guam, Attu).
const usCities = await db.importFile(
  csv(
    'us-cities.csv',
    ['city,state,lat,lon,n', 'New York,NY,40.71,-74.01,5', 'Honolulu,HI,21.31,-157.86,4', 'Anchorage,AK,61.22,-149.9,3', 'Attu,AK,52.85,173.17,1', 'San Juan,PR,18.47,-66.11,6', 'Charlotte Amalie,VI,18.34,-64.93,2', 'Hagatna,GU,13.48,144.75,2', 'Saipan,MP,15.18,145.75,1', 'Pago Pago,AS,-14.28,-170.7,1'].join('\n') + '\n'
  )
)
const uc = await run({ datasetId: usCities.id, wells: { lat: ['lat'], lon: ['lon'] }, y: 'n' })
assert.equal(uc.rows.length, 9, 'every US city, territory included, is located')
assert.deepEqual(uc.stats, { points: 9, missingRows: 0, outOfRangeRows: 0, swappedRows: 0 })
// ...and a state column that includes territories draws them on the US map instead of leaving them unmatched.
const ucr = await run({ datasetId: usCities.id, x: 'state', y: 'n' })
assert.equal(ucr.stats?.scope, 1, 'a column of states and territories picks the US map')
assert.deepEqual(ucr.stats?.unmatchedValues, 0)
assert.deepEqual(ucr.rows.map((r) => r.x).sort(), ['Alaska', 'American Samoa', 'Guam', 'Hawaii', 'New York', 'Northern Mariana Islands', 'Puerto Rico', 'United States Virgin Islands'])
ok('point query: aggregation by location, range checks, swap hint, cap, refusals, US cities and territories')

// --- Renderer -------------------------------------------------------------------------------------------------------
const echarts = await import('echarts')
const { renderer, registerGeo, pointBounds, MAP_NAMES, cellSize, heatMax, quantileEdges, symlog, unsymlog } = await import('../src/renderer/src/lib/charts/map.ts')
const { mapIsChoropleth, mapReversed, mapScale, mapStyle, withMapOption } = await import('../src/shared/charts/map.ts')
registerGeo('world', worldGeo)
registerGeo('us', usGeo)
const specOf = (s: Partial<ChartSpec>): ChartSpec => ({ datasetId: sales.id, chart: 'map', timeBin: 'month', agg: 'sum', filters: [], limit: 30, ...s })
for (const dark of [false, true]) {
  const o = renderer.option(specOf({ x: 'country', y: 'sales' }), res, { dark }) as Record<string, any>
  assert.equal(o.series[0].type, 'map')
  assert.equal(o.series[0].map, MAP_NAMES.world)
  assert.deepEqual(o.series[0].data.map((d: { name: string }) => d.name), ['United States', 'Germany', "Côte d'Ivoire"], 'regions without a value are not colored')
  assert.deepEqual([o.visualMap.min, o.visualMap.max], [15, 450])
  const text = o.graphic.map((g: { style: { text: string } }) => g.style.text).join('\n')
  assert.match(text, /2 values \(3 rows\) matched no country: “Atlantis”, “Narnia” · listed in the Table view/)
  assert.match(text, /2 rows with no country not shown/)
  const tip = o.tooltip.formatter({ name: 'United States' }) as string
  assert.match(tip, /<b>United States<\/b><br\/>Sum of sales: 450/)
  assert.match(tip, /from .*USA/)
  assert.match(o.tooltip.formatter({ name: 'Peru' }), /No data/)
}
const usOpt = renderer.option(specOf({ x: 'state', y: 'profit' }), st, { dark: false }) as Record<string, any>
assert.equal(usOpt.series[0].map, MAP_NAMES.us)
assert.match(usOpt.graphic[0].style.text, /matched no US state: “not a state”/)
const evilTip = (renderer.option(specOf({ x: ec.name }), { ...er, rows: [{ x: 'France', y: 1, path: ['<img src=x onerror=alert(1)>'] }] }, { dark: false }) as Record<string, any>).tooltip.formatter({ name: 'France' })
assert.ok(!evilTip.includes('<img'), 'data in tooltips is escaped')
assert.deepEqual(renderer.pick!({ componentType: 'series', seriesType: 'map', dataIndex: 0, name: 'United States' }, res, specOf({ x: 'country' })), {
  filters: [{ field: 'country', op: 'in', values: regionRows[0].path }]
})
assert.equal(renderer.pick!({ componentType: 'series', seriesType: 'map', dataIndex: 0, name: 'Peru' }, res, specOf({ x: 'country' })), null)
assert.equal(renderer.pick!({ componentType: 'series', seriesType: 'map', dataIndex: 0, name: 'United States' }, { ...res, stats: { ...res.stats, coded: 1 } }, specOf({ x: 'country' })), null, 'code fields do not drill')
const tbl = renderer.table!(specOf({ x: 'country', y: 'sales' }), res)
assert.deepEqual(tbl.columns.map((c) => c.label), ['Map country', 'country', 'Sum of sales'])
assert.deepEqual(tbl.rows.at(-1), ['(no match)', 'Narnia', 1])

const po = renderer.option(specOf({ wells: { lat: ['lat'], lon: ['lon'] }, y: 'amount' }), pr, { dark: true }) as Record<string, any>
assert.equal(po.geo.map, MAP_NAMES.points)
// The points' base map: countries, with the United States drawn as its states, and each territory drawn once, in place.
const base = (echarts.getMap(MAP_NAMES.points) as unknown as { geoJson: FC }).geoJson.features.map((f) => f.properties.name)
assert.equal(new Set(base).size, base.length, 'base map names are unique')
assert.ok(!base.includes('United States') && base.includes('US: Georgia') && base.includes('Georgia') && base.includes('US: Texas'), 'US states replace the US outline; Georgia the country stays')
assert.equal(base.length, worldGeo.features.length - 1 + 51, 'world minus the US outline, plus 50 states and DC')
for (const [name] of TERRITORIES) assert.equal(base.filter((n) => n === name).length, 1, `${name} appears once`)
assert.equal(base.filter((n) => n.startsWith('US: ')).length, 51)
assert.equal(po.series[0].coordinateSystem, 'geo')
assert.deepEqual(po.series[0].data[0], [-74, 40.7, 12, 2], 'points are [lon, lat, value, rows]')
assert.equal(po.series.length, 1, 'no color field: one series')
assert.equal(po.legend.show, false)
assert.ok(po.series[0].symbolSize([0, 0, 12]) > po.series[0].symbolSize([0, 0, 2]), 'larger values draw larger points')
assert.match(po.graphic.map((g: { style: { text: string } }) => g.style.text).join('\n'), /2 rows with latitude or longitude out of range not shown\n2 rows without both latitude and longitude not shown/)
assert.equal(po.geo.boundingCoords, undefined, 'points spread over the world show the whole world')
assert.deepEqual(pointBounds([{ x: null, y: 1, v: [40.7, -74] }])!.flat().map((n) => Math.round(n * 10) / 10), [-77, 43.7, -71, 37.7], 'one point: 3° around it')
assert.equal(renderer.table!(specOf({ wells: { lat: ['lat'], lon: ['lon'] } }), pr).columns[0].label, 'lat')
const empty = renderer.option(specOf({ x: 'country' }), { rows: [], truncated: false, matched: 0, stats: { scope: 0 } }, { dark: false }) as Record<string, any>
assert.deepEqual([empty.series[0].data.length, empty.visualMap.min, empty.visualMap.max], [0, 0, 1], 'an empty result still draws the map')
ok('renderer: choropleth and point options in both themes, notes, tooltips escaped, drill, table')

// --- Points: color field, density, grouped cells -----------------------------------------------------------------------
const pointSpec = (s: Partial<ChartSpec> = {}): ChartSpec => specOf({ wells: { lat: ['lat'], lon: ['lon'] }, y: 'amount', ...s })
const cro = renderer.option(pointSpec({ color: 'kind' }), cr, { dark: false }) as Record<string, any>
assert.deepEqual(cro.series.map((s: { name: string }) => s.name), ['a', 'b'], 'one series per color value, in name order')
assert.notEqual(cro.series[0].itemStyle.color, cro.series[1].itemStyle.color)
assert.equal(cro.legend.show, undefined, 'two or more series get a legend')
assert.equal(cro.geo.top, 36, 'the map leaves room for the legend')
assert.deepEqual(cro.series.map((s: { data: unknown[] }) => s.data.length), [2, 2])
const crTip = cro.tooltip.formatter({ value: [-0.1, 51.5, 4, 2], seriesName: 'a' }) as string
assert.match(crTip, /<b>a<\/b><br\/>lat: 51\.5<br\/>lon: -0\.1<br\/><b>Sum of amount: 4<\/b><br\/>Rows: 2/)
assert.ok(!(renderer.option(pointSpec({ color: 'kind', agg: 'count', y: undefined }), cr, { dark: false }) as Record<string, any>).tooltip.formatter({ value: [0, 0, 2, 2], seriesName: 'a' }).includes('Rows:'), 'a count is not repeated as Rows')
assert.ok((renderer.option(pointSpec({ color: 'kind' }), { ...cr, rows: [{ ...cr.rows[0], c: '<img src=x>' }, cr.rows[1]] }, { dark: false }) as Record<string, any>).tooltip.formatter({ value: [0, 0, 1, 1], seriesName: '<img src=x>' }).indexOf('<img') < 0, 'color values in tooltips are escaped')
const crTable = renderer.table!(pointSpec({ color: 'kind' }), cr)
assert.deepEqual(crTable.columns.map((c) => c.label), ['lat', 'lon', 'kind', 'Rows', 'Sum of amount'])
assert.deepEqual(crTable.rows[0], [40.7, -74, 'b', 1, 7])
assert.deepEqual(renderer.table!(pointSpec(), pr).columns.map((c) => c.label), ['lat', 'lon', 'Rows', 'Sum of amount'], 'a measure other than a count shows the rows behind each point')

const heat = renderer.option(pointSpec({ options: { mapStyle: 'heat' } }), pr, { dark: false }) as Record<string, any>
assert.deepEqual([heat.series.length, heat.series[0].type, heat.series[0].coordinateSystem], [1, 'heatmap', 'geo'])
assert.deepEqual(heat.series[0].data[0], [-74, 40.7, 12], 'heat points are [lon, lat, weight]')
assert.equal(heat.tooltip.show, false)
assert.equal(heat.visualMap.seriesIndex, 0)
assert.match(heat.visualMap.inRange.color[0], /^rgba\(\d+,\d+,\d+,0\)$/, 'the heat fades in from nothing')
const heatColored = renderer.option(pointSpec({ options: { mapStyle: 'heat' }, color: 'kind' }), cr, { dark: true }) as Record<string, any>
assert.equal(heatColored.series.length, 1, 'a heatmap is one surface, whatever the color field')
const heatCount = renderer.option(pointSpec({ options: { mapStyle: 'heat' }, y: undefined, agg: 'count' }), { ...pr, rows: pr.rows.map((r) => ({ ...r, y: -1 })) }, { dark: false }) as Record<string, any>
assert.deepEqual(heatCount.series[0].data.map((d: number[]) => d[2]), pr.rows.map((r) => r.n), 'negative values cannot be heat: weight by the rows instead')
assert.equal((renderer.option(pointSpec({ options: { mapStyle: 'bogus' as never } }), pr, { dark: false }) as Record<string, any>).series[0].type, 'scatter', 'an unknown style reads as points')
// The colors top out at the density of the busy areas, not at the largest single weight (marks add up where they overlap).
const spreadOut: [number, number, number][] = [[0, 0, 4], [50, 50, 4]]
assert.equal(heatMax(spreadOut, undefined, 640, 16), 4, 'marks that do not overlap: the top is one mark')
assert.equal(heatMax([], undefined), 1)
assert.equal(heatMax([[0, 0, 0], [1, 1, 0]], undefined), 1, 'nothing to show: a scale that still exists')
const crowd: [number, number, number][] = [...Array.from({ length: 100 }, (): [number, number, number] => [10, 10, 1]), [-120, -40, 1]]
assert.equal(heatMax(crowd, undefined, 640, 16), 8, 'marks piled on one spot add up, to at most 8 marks (a mark any fainter would not draw)')
const pair: [number, number, number][] = [[10, 10, 1], [10, 10.001, 1], [10.002, 10, 1]]
assert.equal(heatMax(pair, undefined, 640, 16), 3 * 0.35, 'a few overlapping marks raise the top a little above one mark (never below it)')
assert.equal(heatMax([[10, 10, 1], [10, 10.001, 1]], undefined, 640, 16), 1, 'two marks on top of each other do not lower the top below one mark')
const lone: [number, number, number][] = [...Array.from({ length: 99 }, (_, i): [number, number, number] => [-170 + i * 3.4, 0, 1]), [100, 60, 1000]]
const city = pointBounds([{ x: null, y: 1, v: [41.6, -88] }, { x: null, y: 1, v: [42.1, -87.5] }])
assert.equal(heatMax(lone, city, 640, 16), 1, 'with enough points, one outlier does not set the top of the scale')
const strip = Array.from({ length: 50 }, (_, i): [number, number, number] => [-95 + i * 0.3, 41.9, 1])
assert.ok(heatMax(strip, city, 640, 16) < heatMax(strip, undefined, 640, 16), 'zoomed in, the same points are further apart on screen, so fewer overlap')
const gridded = { ...pr, stats: { ...pr.stats!, cell: 0.05 } }
const gNotes = (renderer.option(pointSpec(), gridded, { dark: false }) as Record<string, any>).graphic.map((g: { style: { text: string } }) => g.style.text).join('\n')
assert.match(gNotes, /Locations grouped into cells of 0\.05° \(about 5\.6 km\) so every row counts/)
assert.deepEqual(renderer.table!(pointSpec(), gridded).columns.slice(0, 2).map((c) => c.label), ['lat (cell centre)', 'lon (cell centre)'])
assert.deepEqual([0.001, 0.01, 0.5, 10].map(cellSize), ['0.001° (about 110 m)', '0.01° (about 1.1 km)', '0.5° (about 56 km)', '10° (about 1110 km)'])
ok('renderer: color series and legend, heatmap, grouped-cell note, table columns')

// --- Region map: color scales ------------------------------------------------------------------------------------------
const skewed: ChartResult = {
  rows: [['China', 1e6], ['India', 9e5], ['France', 100], ['Germany', 90], ['Spain', 50], ['Italy', 40], ['Peru', 10], ['Chile', 0]].map(([x, y]) => ({ x: x as string, y: y as number, path: [x as string] })),
  truncated: false,
  matched: 8,
  stats: { scope: 0, regions: 8, unmatchedValues: 0, unmatchedRows: 0, blankRows: 0, coded: 0 }
}
const scaleOpt = (options?: ChartSpec['options']): Record<string, any> => renderer.option(specOf({ x: 'country', y: 'sales', options }), skewed, { dark: false }) as Record<string, any>
const lin = scaleOpt()
assert.deepEqual([lin.visualMap.type, lin.visualMap.min, lin.visualMap.max, lin.visualMap.calculable], ['continuous', 0, 1e6, true], 'linear by default; the legend can be dragged to filter')
assert.equal(lin.series[0].data[0].value, 1e6)
const lg = scaleOpt({ mapScale: 'log' })
assert.deepEqual([lg.visualMap.min, lg.visualMap.max], [symlog(0), symlog(1e6)])
assert.equal(lg.series[0].data.find((d: { name: string }) => d.name === 'Chile').value, 0, 'zero stays at the bottom of a log scale')
assert.equal(lg.visualMap.formatter(lg.visualMap.max), '1M', 'the legend names real values, not logs')
assert.match(lg.tooltip.formatter({ name: 'China' }), /Sum of sales: 1,000,000/, 'tooltips show the real value')
assert.ok(lg.series[0].data[2].value / lg.series[0].data[0].value > lin.series[0].data[2].value / lin.series[0].data[0].value, 'a log scale lifts the small regions')
assert.ok(Math.abs(unsymlog(symlog(1234.5)) - 1234.5) < 1e-9 && Math.abs(unsymlog(symlog(-7)) + 7) < 1e-9, 'symlog round-trips, negatives included')
assert.equal(symlog(0), 0)
const q = scaleOpt({ mapScale: 'quantile' })
assert.equal(q.visualMap.type, 'piecewise')
assert.equal(q.visualMap.pieces.length, 5, 'regions are put into classes of about equal size')
assert.deepEqual(q.visualMap.pieces.map((p: { label: string }) => p.label), ['0 – 10', '10 – 50', '50 – 90', '90 – 900K', '900K – 1M'])
assert.deepEqual([q.visualMap.pieces[0].gte, q.visualMap.pieces[0].lt, q.visualMap.pieces[4].gte, q.visualMap.pieces[4].lte], [0, 10, 9e5, 1e6], 'classes are half-open, the last one closed')
assert.equal(q.series[0].data[0].value, 1e6, 'quantile classes keep the real values')
assert.deepEqual(q.visualMap.pieces.map((p: { color: string }) => p.color), [...new Set(q.visualMap.pieces.map((p: { color: string }) => p.color))], 'each class has its own color')
assert.deepEqual(quantileEdges([5, 5, 5, 5], 5), [5], 'identical values make no classes')
assert.deepEqual(quantileEdges([1, 2, 3, 4, 5, 6, 7, 8, 9, 10], 5), [1, 3, 5, 7, 9, 10])
assert.deepEqual(quantileEdges([1, 1, 1, 1, 100], 5), [1, 100], 'values that pile up give fewer classes')
const flat = renderer.option(specOf({ x: 'country', y: 'sales', options: { mapScale: 'quantile' } }), { ...skewed, rows: skewed.rows.slice(0, 2).map((r) => ({ ...r, y: 7 })) }, { dark: false }) as Record<string, any>
assert.equal(flat.visualMap.type, 'continuous', 'too few distinct values for classes fall back to a gradient')
const rev = scaleOpt({ mapReverse: true })
assert.deepEqual(rev.visualMap.inRange.color, [...lin.visualMap.inRange.color].reverse(), 'colors can be reversed')
const revQ = scaleOpt({ mapScale: 'quantile', mapReverse: true })
assert.deepEqual(revQ.visualMap.pieces.map((p: { color: string }) => p.color), [...q.visualMap.pieces.map((p: { color: string }) => p.color)].reverse())
assert.equal(scaleOpt({ mapScale: 'bogus' as never }).visualMap.type, 'continuous', 'an unknown scale reads as linear')
for (const o of [lin, lg, q]) assert.deepEqual(o.visualMap.outOfRange.color, [o.series[0].itemStyle.areaColor], 'regions filtered out by the legend fall back to the no-data fill')
const mapOpts = { mapStyle: 'heat', other: 1 } as const
assert.deepEqual([mapStyle({ options: mapOpts }), mapStyle({}), mapScale({ options: { mapScale: 'log' } }), mapScale({ options: { mapScale: 5 } }), mapReversed({ options: { mapReverse: true } }), mapReversed({ options: { mapReverse: 'yes' } })], ['heat', 'points', 'log', 'linear', true, false])
assert.deepEqual(withMapOption(undefined, 'mapStyle', 'heat'), { mapStyle: 'heat' })
assert.equal(withMapOption({ mapStyle: 'heat' }, 'mapStyle', 'points'), undefined, 'a setting back at its default is dropped, and so is an empty list')
assert.deepEqual(withMapOption({ mapStyle: 'heat', mapReverse: true }, 'mapReverse', false), { mapStyle: 'heat' })
assert.deepEqual(withMapOption({ mapScale: 'log' }, 'mapScale', 'quantile'), { mapScale: 'quantile' })
assert.equal(mapIsChoropleth({ x: 'country' }), true)
assert.equal(mapIsChoropleth({}), false)
assert.deepEqual(def.wells.find((w) => w.id === 'color'), { id: 'color', label: 'Color points by', accepts: 'dimension', min: 0, max: 1 })
const withColor = fitWells({ ...spec0, chart: 'map', x: undefined, color: 'region', wells: { lat: ['lat'], lon: ['lon'] } }, def, [...allCols])
assert.equal(withColor.color, 'region', 'the map keeps a color field')
assert.equal(fitWells({ ...spec0, chart: 'map', color: 'sales' }, def, allCols).color, undefined, 'a measure cannot color')
ok('region map: linear, logarithmic and quantile scales, reversed colors, legend filter; display settings read safely')

console.log('all map checks passed')
process.exit(0)
