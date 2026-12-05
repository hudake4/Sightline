// Tests the shared-filter merge logic and runs it against DuckDB on the sample data.
// Usage: node --experimental-strip-types scripts/test-shared-filters.mts
import assert from 'node:assert/strict'
import { fileURLToPath } from 'node:url'
import { addFilters, mergeFilters, parseSharedFilters, pickFilters, sharedKey, withFilters } from '../src/renderer/src/lib/sharedFilters.ts'
import * as db from '../src/main/db.ts'

const region = { field: 'region', op: 'in', values: ['West'] } as const
const year = { field: 'order_date', op: 'range', min: '2022-01-01', max: '2022-12-31' } as const
const fields = ['region', 'category', 'sales', 'order_date']

// merge: shared filters come first, the card's own after
let m = mergeFilters([region], [{ field: 'category', op: 'in', values: ['Furniture'] }], fields)
assert.deepEqual(m.effective.map((f) => f.field), ['region', 'category'])
assert.equal(m.inherited.length, 1)

// precedence: the card's filter on the same field wins, whatever the operator
m = mergeFilters([region, year], [{ field: 'region', op: 'in', values: ['East'] }], fields)
assert.deepEqual(m.effective.map((f) => f.field), ['order_date', 'region'])
assert.deepEqual(m.effective.find((f) => f.field === 'region')?.values, ['East'])
assert.deepEqual(m.overridden, [region])
m = mergeFilters([region], [{ field: 'region', op: 'range', min: 'A', max: 'B' }], fields)
assert.deepEqual(m.effective.map((f) => f.op), ['range'])

// fields missing from the card's dataset are ignored, not passed on
m = mergeFilters([region, { field: 'nope', op: 'in', values: ['x'] }], [], fields)
assert.deepEqual(m.effective, [region])
assert.equal(m.ignored.length, 1)

// opting out leaves only the card's own filters
m = mergeFilters([region], [year], fields, false)
assert.deepEqual(m.effective, [year])
assert.equal(m.inherited.length, 0)

// inputs are not mutated
const shared = [region]
mergeFilters(shared, [], fields)
assert.deepEqual(shared, [region])

// sharedKey: sheets of one workbook share a path but not their shared filters
assert.equal(sharedKey({ path: 'C:\\data\\orders.csv' }), 'C:\\data\\orders.csv')
assert.notEqual(sharedKey({ path: 'C:\\data\\book.xlsx', sheet: 'Sales' }), sharedKey({ path: 'C:\\data\\book.xlsx', sheet: 'Costs' }))
assert.notEqual(sharedKey({ path: 'C:\\data\\book.xlsx', sheet: 'Sales' }), sharedKey({ path: 'C:\\data\\book.xlsx' }))
{
  const sales = sharedKey({ path: 'book.xlsx', sheet: 'Sales' })
  const costs = sharedKey({ path: 'book.xlsx', sheet: 'Costs' })
  const all = withFilters(withFilters({}, sales, [region]), costs, [year])
  assert.deepEqual(all[sales], [region])
  assert.deepEqual(all[costs], [year])
  assert.deepEqual(withFilters(all, sales, []), { [costs]: [year] })
}

// addFilters / withFilters
assert.deepEqual(addFilters([region], [{ field: 'region', op: 'in', values: ['East'] }]).map((f) => f.values), [['East']])
assert.equal(addFilters([region], [year]).length, 2)
assert.deepEqual(withFilters({ 'a.csv': [region], 'b.csv': [year] }, 'a.csv', []), { 'b.csv': [year] })
assert.deepEqual(withFilters({}, 'a.csv', [region]), { 'a.csv': [region] })

// click-to-filter creates the same filters as Explore's drill
const cols = [
  { name: 'region', type: 'VARCHAR', kind: 'text' },
  { name: 'order_date', type: 'DATE', kind: 'temporal' },
  { name: 'sales', type: 'DOUBLE', kind: 'numeric' }
] as const
assert.deepEqual(pickFilters({ chart: 'bar', x: 'region', color: undefined, timeBin: 'month' }, [...cols], { x: 'West' }), [{ field: 'region', op: 'in', values: ['West'], bin: undefined }])
assert.equal(pickFilters({ chart: 'line', x: 'order_date', color: 'region', timeBin: 'year' }, [...cols], { x: '2022', series: 'East' })[0].bin, 'year')
assert.equal(pickFilters({ chart: 'line', x: 'order_date', color: 'region', timeBin: 'year' }, [...cols], { x: '2022', series: 'East' })[1].field, 'region')
assert.equal(pickFilters({ chart: 'line', x: 'order_date', color: 'region', timeBin: 'year' }, [...cols], { x: '2022', series: 'Other' }).length, 1)
assert.deepEqual(pickFilters({ chart: 'histogram', x: 'sales', color: undefined, timeBin: 'month' }, [...cols], { x: 0, x2: 100 }), [{ field: 'sales', op: 'range', min: 0, max: 100 }])
// a calendar cell is one day, whatever the time bin says
assert.deepEqual(pickFilters({ chart: 'calendar', x: 'order_date', color: undefined, timeBin: 'year' }, [...cols], { x: '2022-03-04' }), [{ field: 'order_date', op: 'in', values: ['2022-03-04'], bin: 'day' }])
assert.deepEqual(pickFilters({ chart: 'scatter', x: 'sales', color: undefined, timeBin: 'month' }, [...cols], { x: 5 }), [])

// storage parsing drops junk and keeps well-formed entries
assert.deepEqual(parseSharedFilters(null), {})
assert.deepEqual(parseSharedFilters([region]), {})
assert.deepEqual(parseSharedFilters({ 'a.csv': [region, { op: 'in' }, 'x'], 'b.csv': 'nope', 'c.csv': [] }), { 'a.csv': [region] })
assert.deepEqual(parseSharedFilters(JSON.parse(JSON.stringify({ 'a.csv': [region, year] }))), { 'a.csv': [region, year] })
console.log('merge logic: ok')

// the acceptance case on real data: one region filter changes every pinned chart; clearing restores them
const ds = await db.importFile(fileURLToPath(new URL('../sample-data/retail-orders.csv', import.meta.url)))
const names = ds.columns.map((c) => c.name)
const base = { datasetId: ds.id, timeBin: 'month' as const, agg: 'sum' as const, limit: 30 }
const pins = [
  { ...base, chart: 'bar' as const, x: 'category', y: 'sales', filters: [] },
  { ...base, chart: 'line' as const, x: 'order_date', y: 'profit', filters: [] },
  { ...base, chart: 'pie' as const, x: 'segment', y: 'sales', filters: [{ field: 'category', op: 'in' as const, values: ['Furniture'] }] }
]
const matched = async (sharedFilters: (typeof region)[]): Promise<number[]> =>
  Promise.all(pins.map(async (p) => (await db.chart({ ...p, filters: mergeFilters([...sharedFilters], p.filters, names).effective })).matched))

const before = await matched([])
const west = await matched([region])
const cleared = await matched([])
console.log('matched rows  all:', before.join(','), ' West:', west.join(','), ' cleared:', cleared.join(','))
assert.ok(west.every((n, i) => n < before[i] && n > 0), 'region filter should narrow every pinned chart')
assert.deepEqual(cleared, before, 'clearing the filter should restore every chart')
// a shared filter on a field this dataset lacks must not error
const stray = await matched([{ field: 'no_such_field', op: 'in', values: ['x'] } as never])
assert.deepEqual(stray, before)
console.log('data layer: ok')
process.exit(0)
