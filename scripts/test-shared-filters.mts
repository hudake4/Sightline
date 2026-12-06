// Tests the shared-filter merge logic and runs it against DuckDB on the sample data.
// Usage: node --experimental-strip-types scripts/test-shared-filters.mts
import assert from 'node:assert/strict'
import { register } from 'node:module'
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

// workspace round trip: the filters are saved in the file by dataset id and come back keyed for the dashboard,
// including a worksheet of a workbook and a file that is not loaded; an old workspace has none
register(
  'data:text/javascript,' +
    encodeURIComponent(`export async function resolve(s, c, next) {
      try { return await next(s, c) } catch (e) { if (s.startsWith('.')) return next(s + '.ts', c); throw e }
    }`)
)
{
  const st = await import('../src/renderer/src/lib/workspaceState.ts')
  const { parseWorkspace, serializeWorkspace } = await import('../src/shared/workspace.ts')
  const { defaultSpec } = await import('../src/renderer/src/lib/state.ts')
  const col = (name: string, kind: string) => ({ name, type: 'VARCHAR', kind })
  const info = (id: string, path: string, sheet?: string) => ({ id, name: path, path, sheet, sheetIndex: sheet === undefined ? undefined : 0, rows: 1, columns: [col('region', 'text'), col('order_date', 'temporal')] }) as never as import('../src/shared/types').DatasetInfo
  const sales = info('r1', 'C:\\data\\book.xlsx', 'Sales')
  const costs = info('r2', 'C:\\data\\book.xlsx', 'Costs')
  const orders = info('r3', 'C:\\data\\orders.csv')
  const filters = { [sharedKey(sales)]: [region], [sharedKey(costs)]: [year], [sharedKey(orders)]: [region, year] }
  const session = (datasets: ReturnType<typeof info>[], sharedFilters: typeof filters) =>
    ({ datasets, specs: Object.fromEntries(datasets.map((d) => [d.id, { ...defaultSpec(d), datasetId: d.id }])), calcs: {}, pins: [], sharedFilters, unresolved: [], tab: 'dashboard', activeId: null, base: null }) as never as import('../src/renderer/src/lib/workspaceState.ts').SessionState

  const out = st.toWorkspace(session([sales, costs, orders], filters))
  assert.deepEqual(out.sharedFilters, { d1: [region], d2: [year], d3: [region, year] })
  const file = JSON.parse(serializeWorkspace(out))
  assert.equal(JSON.stringify(file.sharedFilters).includes('C:'), false, 'saved by dataset id, not by path')

  // another machine: same entries, files at other paths
  const moved = [info('x1', 'D:\\work\\book.xlsx', 'Sales'), info('x2', 'D:\\work\\book.xlsx', 'Costs'), info('x3', 'D:\\work\\orders.csv')]
  const opened = { file: null, restored: false, workspace: parseWorkspace(JSON.stringify(file)).workspace, warnings: [], entries: out.datasets.map((d, i) => ({ id: d.id, status: 'loaded', dataset: moved[i] })) }
  const back = st.fromOpened(opened as never, defaultSpec).state
  assert.deepEqual(back.sharedFilters, { [sharedKey(moved[0])]: [region], [sharedKey(moved[1])]: [year], [sharedKey(moved[2])]: [region, year] })
  assert.equal(st.snapshot(st.toWorkspace(back)), st.snapshot(st.toWorkspace(session(moved, back.sharedFilters))))

  // a file that is not loaded keeps its filters through a save
  const pending = { ...opened, entries: opened.entries.map((e, i) => (i === 2 ? { id: e.id, status: 'missing' } : e)) }
  const waiting = st.fromOpened(pending as never, defaultSpec).state
  assert.equal(waiting.unresolved.length, 1)
  assert.deepEqual(st.toWorkspace(waiting).sharedFilters, out.sharedFilters)

  // closing a dataset hides its filters from the file, reopening it brings them back from memory
  assert.deepEqual(st.toWorkspace(session([sales], filters)).sharedFilters, { d1: [region] })

  // an old workspace (no filters in the file) opens without them; nothing is written back for it
  const old = parseWorkspace(JSON.stringify({ format: 'sightline-workspace', version: 1, datasets: [{ id: 'd1', source: { kind: 'file', path: 'C:\\data\\orders.csv' } }], pins: [] }))
  assert.equal(old.warnings.length, 0)
  const oldState = st.fromOpened({ file: null, restored: false, workspace: old.workspace, warnings: [], entries: [{ id: 'd1', status: 'loaded', dataset: orders }] } as never, defaultSpec).state
  assert.deepEqual(oldState.sharedFilters, {})
  assert.equal('sharedFilters' in st.toWorkspace(oldState), false)
}
console.log('workspace round trip: ok')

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
