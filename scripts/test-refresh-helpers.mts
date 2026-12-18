// Refresh a dataset from disk (#50): the pure helpers (shared/refresh.ts). No database, no Electron.
// node --experimental-strip-types scripts/test-refresh-helpers.mts
import assert from 'node:assert/strict'
import { register } from 'node:module'

// The sources import each other without extensions (bundler style); teach plain node to find the .ts files.
register(
  'data:text/javascript,' +
    encodeURIComponent(`export async function resolve(s, c, next) {
      try { return await next(s, c) } catch (e) { if (s.startsWith('.')) return next(s + '.ts', c); throw e }
    }`)
)

const r = await import('../src/shared/refresh.ts')
const { joinKey } = await import('../src/shared/join.ts')
type ColumnInfo = import('../src/shared/types.ts').ColumnInfo
type DatasetInfo = import('../src/shared/types.ts').DatasetInfo
type ChartSpec = import('../src/shared/types.ts').ChartSpec

let checks = 0
const test = (name: string, fn: () => void): void => {
  fn()
  checks++
  console.log('ok  ', name)
}

const col = (name: string, type = 'VARCHAR', extra: Partial<ColumnInfo> = {}): ColumnInfo => ({
  name,
  type,
  kind: /INT|DOUBLE|DECIMAL/.test(type) ? 'numeric' : 'text',
  ...extra
})
const ds = (over: Partial<DatasetInfo> = {}): DatasetInfo => ({ id: 'ds1', name: 'orders.csv', path: 'C:\\data\\orders.csv', rowCount: 10, columns: [], ...over })
const spec = (over: Partial<ChartSpec> = {}): ChartSpec => ({ datasetId: 'ds1', chart: 'bar', timeBin: 'month', agg: 'sum', filters: [], limit: 30, ...over })

// ---- diffColumns -----------------------------------------------------------------------------------------------------
test('diffColumns reports added, removed and retyped columns', () => {
  const before = [col('region'), col('sales', 'DOUBLE'), col('qty', 'BIGINT'), col('note')]
  const after = [col('region'), col('sales', 'DOUBLE'), col('qty', 'VARCHAR'), col('channel')]
  assert.deepEqual(r.diffColumns(before, after), {
    added: ['channel'],
    removed: ['note'],
    retyped: [{ name: 'qty', from: 'BIGINT', to: 'VARCHAR' }]
  })
})
test('diffColumns ignores calculated fields and derived codes', () => {
  const before = [col('region'), col('region #', 'INTEGER', { coded: { source: 'region', labels: ['A', 'B'] } }), col('Margin', 'DOUBLE', { calculated: true })]
  const after = [col('region')]
  const d = r.diffColumns(before, after)
  assert.equal(r.hasColumnChanges(d), false)
})
test('diffColumns on identical columns is empty', () => {
  const cols = [col('a'), col('b', 'DOUBLE')]
  assert.deepEqual(r.diffColumns(cols, cols), { added: [], removed: [], retyped: [] })
})

// ---- refreshSource: what to re-read, and the seam for datasets that are not plain files ---------------------------------
test('refreshSource: a CSV is its path, no sheet', () => {
  assert.deepEqual(r.refreshSource(ds()), { ok: true, path: 'C:\\data\\orders.csv' })
})
test('refreshSource: Excel keeps worksheet and header row', () => {
  const x = r.refreshSource(ds({ path: 'C:\\data\\book.xlsx', sheet: 'Q1', headerRow: 3 }))
  assert.deepEqual(x, { ok: true, path: 'C:\\data\\book.xlsx', sheet: { name: 'Q1', headerRow: 3 } })
  assert.deepEqual(r.refreshSource(ds({ sheet: 'Q1', headerRow: 0 })), { ok: true, path: 'C:\\data\\orders.csv', sheet: { name: 'Q1' } }, 'a bad header row is left out')
})
test('refreshSource: a dataset opened from an https address is downloaded again (url: true)', () => {
  assert.deepEqual(r.refreshSource(ds({ path: 'https://example.com/data.csv' })), { ok: true, path: 'https://example.com/data.csv', url: true })
  assert.equal(r.canRefresh(ds({ path: 'https://example.com/data.csv' })), true)
})
test('refreshSource: joins and other schemes cannot be refreshed, with a reason', () => {
  const join = r.refreshSource(ds({ name: 'a + b', path: joinKey({ type: 'inner', left: 'a', right: 'b', keys: [{ left: 'k', right: 'k' }] }), join: { type: 'inner', left: 'a', right: 'b', keys: [{ left: 'k', right: 'k' }] } }))
  assert.equal(join.ok, false)
  assert.match((join as { error: string }).error, /snapshot/)
  const other = r.refreshSource(ds({ path: 's3://bucket/orders.csv' }))
  assert.equal(other.ok, false)
  assert.match((other as { error: string }).error, /not come from a file on this computer/)
  assert.equal(r.canRefresh(ds({ path: 'C:/data/orders.csv' })), true, 'a drive letter is not a scheme')
  assert.equal(r.canRefresh(ds({ path: '/home/me/orders.csv' })), true)
  assert.equal(r.canRefresh(ds({ path: '\\\\server\\share\\orders.csv' })), true)
  assert.equal(r.canRefresh(ds({ path: 's3://bucket/orders.csv' })), false)
})

// ---- fitSpecToColumns: AC-50.5 ---------------------------------------------------------------------------------------
test('fitSpecToColumns keeps a chart whose columns all exist, untouched', () => {
  const s = spec({ x: 'region', y: 'sales', color: 'channel', filters: [{ field: 'region', op: 'in', values: ['West'] }] })
  const { spec: out, removed } = r.fitSpecToColumns(s, [col('region'), col('sales', 'DOUBLE'), col('channel')])
  assert.deepEqual(removed, [])
  assert.deepEqual(out, s)
})
test('fitSpecToColumns drops fields and filters on removed columns and lists them once', () => {
  const s = spec({ x: 'region', y: 'sales', color: 'channel', filters: [{ field: 'channel', op: 'in', values: ['Web'] }, { field: 'region', op: 'in', values: ['West'] }] })
  const { spec: out, removed } = r.fitSpecToColumns(s, [col('region')])
  assert.deepEqual(removed.sort(), ['channel', 'sales'])
  assert.equal(out.x, 'region')
  assert.equal(out.y, undefined)
  assert.equal(out.color, undefined)
  assert.equal(out.agg, 'count', 'a chart that lost its measure counts rows instead')
  assert.deepEqual(out.filters, [{ field: 'region', op: 'in', values: ['West'] }])
  assert.equal(s.y, 'sales', 'the input is not modified')
  assert.equal(out.datasetId, 'ds1')
})
test('fitSpecToColumns handles the multi-field wells of extended charts', () => {
  const s = spec({ chart: 'sunburst', wells: { levels: ['region', 'channel'], size: ['sales'] } })
  const { spec: out, removed } = r.fitSpecToColumns(s, [col('region'), col('sales', 'DOUBLE')])
  assert.deepEqual(removed, ['channel'])
  assert.deepEqual(out.wells, { levels: ['region'], size: ['sales'] })
})
test('fitSpecToColumns works on a saved spec without a dataset id (a pin)', () => {
  const { datasetId: _id, ...pin } = spec({ x: 'gone', agg: 'count' })
  const { spec: out, removed } = r.fitSpecToColumns(pin, [col('region')])
  assert.deepEqual(removed, ['gone'])
  assert.equal(out.x, undefined)
  assert.ok(!('datasetId' in out))
})
test('filtersWithout lists dashboard filters on columns that are gone', () => {
  const shared = [
    { field: 'region', op: 'in' as const, values: ['West'] },
    { field: 'old', op: 'range' as const, min: 1 }
  ]
  assert.deepEqual(r.filtersWithout(shared, [col('region')]), [shared[1]])
  assert.deepEqual(r.filtersWithout(shared, [col('region'), col('old')]), [])
})

// ---- staleJoins ------------------------------------------------------------------------------------------------------
test('staleJoins finds joins built from the refreshed dataset, also through another join', () => {
  const a = ds({ id: 'ds1', path: 'C:\\a.csv' })
  const b = ds({ id: 'ds2', name: 'b.csv', path: 'C:\\b.csv' })
  const c = ds({ id: 'ds5', name: 'c.csv', path: 'C:\\c.csv' })
  const defAB = { type: 'inner' as const, left: 'C:\\a.csv', right: 'C:\\b.csv', keys: [{ left: 'k', right: 'k' }] }
  const ab = ds({ id: 'ds3', name: 'a + b', path: joinKey(defAB), join: defAB })
  const defABC = { type: 'left' as const, left: joinKey(defAB), right: 'C:\\c.csv', keys: [{ left: 'k', right: 'k' }] }
  const abc = ds({ id: 'ds4', name: 'ab + c', path: joinKey(defABC), join: defABC })
  const all = [a, b, c, ab, abc]
  assert.deepEqual(r.staleJoins(a, all).map((d) => d.id).sort(), ['ds3', 'ds4'])
  assert.deepEqual(r.staleJoins(c, all).map((d) => d.id), ['ds4'])
  assert.deepEqual(r.staleJoins(ds({ path: 'C:\\unrelated.csv' }), all), [])
})
test('staleJoins tells Excel sheets of one workbook apart', () => {
  const s1 = ds({ id: 'ds1', path: 'C:\\book.xlsx', sheet: 'Q1' })
  const s2 = ds({ id: 'ds2', path: 'C:\\book.xlsx', sheet: 'Q2' })
  const def = { type: 'inner' as const, left: 'C:\\book.xlsx#Q1', right: 'C:\\x.csv', keys: [{ left: 'k', right: 'k' }] }
  const j = ds({ id: 'ds3', path: joinKey(def), join: def })
  assert.equal(r.staleJoins(s1, [s1, s2, j]).length, 1)
  assert.equal(r.staleJoins(s2, [s1, s2, j]).length, 0)
})

// ---- summarizeRefresh ------------------------------------------------------------------------------------------------
const quiet = { name: 'orders.csv', rowsBefore: 1000, rowsAfter: 1000, changes: { added: [], removed: [], retyped: [] }, calcFailures: [], uses: [], ignoredFilters: [], staleJoins: [] }
test('summarizeRefresh: nothing to report is one line', () => {
  const lines = r.summarizeRefresh(quiet)
  assert.equal(lines.length, 1)
  assert.match(lines[0], /Refreshed orders\.csv from disk: 1,000 rows\. Charts, filters, calculated fields and dashboard pins were kept\./)
})
test('summarizeRefresh: a dataset downloaded again says so', () => {
  assert.match(r.summarizeRefresh({ ...quiet, fromUrl: true })[0], /^Refreshed orders\.csv by downloading it again: 1,000 rows\./)
})
test('summarizeRefresh: row counts, column changes, calculated fields, charts, filters and joins each get a line', () => {
  const lines = r.summarizeRefresh({
    ...quiet,
    rowsAfter: 1250,
    changes: { added: ['channel'], removed: ['note', 'sales'], retyped: [{ name: 'qty', from: 'BIGINT', to: 'VARCHAR' }] },
    calcFailures: [{ name: 'Margin', error: 'Unknown field [cost]' }],
    uses: [
      { where: 'The Explore chart', removed: ['sales'] },
      { where: 'Dashboard "Sales by region"', removed: ['sales', 'note'] }
    ],
    ignoredFilters: ['note'],
    staleJoins: ['orders + products (inner join)']
  })
  assert.equal(lines.length, 6)
  assert.match(lines[0], /1,000 → 1,250 rows/)
  assert.equal(lines[1], 'Columns changed: added "channel"; removed "note", "sales"; changed type of "qty" (BIGINT → VARCHAR).')
  assert.equal(lines[2], 'Calculated field "Margin" no longer works and was removed: Unknown field [cost]')
  assert.match(lines[3], /^Charts that used removed columns: The Explore chart \("sales"\); Dashboard "Sales by region" \("sales", "note"\)\./)
  assert.match(lines[4], /Dashboard filters on removed columns are ignored: "note"\./)
  assert.match(lines[5], /snapshots and are now out of date: "orders \+ products \(inner join\)"/)
  assert.match(lines[5], /Close the join and create it again/)
})

console.log(`\n${checks} checks passed`)
