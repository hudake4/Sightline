// The read-only SQL console (#60): names for datasets, results (types, order, limits), calculated fields, saving a result
// as a dataset, exporting every row, and the workspace round trip of a saved result. Real DuckDB; the hostile cases are in
// hostile-sql.mts.
// node --experimental-strip-types --no-warnings scripts/test-sql-console.mts
import assert from 'node:assert/strict'
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises'
import { register } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

register(
  'data:text/javascript,' +
    encodeURIComponent(`export async function resolve(s, c, next) {
      try { return await next(s, c) } catch (e) { if (s.startsWith('.')) return next(s + '.ts', c); throw e }
    }`)
)

const db = await import('../src/main/db.ts')
const sql = await import('../src/main/sqlConsole.ts')
const files = await import('../src/main/workspaceFile.ts')
const { setCalculatedFields } = await import('../src/main/calcFields.ts')
const joins = await import('../src/main/join.ts')
const shared = await import('../src/shared/sql.ts')
const wsmod = await import('../src/shared/workspace.ts')
const st = await import('../src/renderer/src/lib/workspaceState.ts')
const { defaultSpec } = await import('../src/renderer/src/lib/state.ts')

let checks = 0
const ok = async (name: string, fn: () => void | Promise<void>): Promise<void> => {
  await fn()
  checks++
  console.log('ok  ', name)
}

const data = (name: string): string => fileURLToPath(new URL(`../sample-data/${name}`, import.meta.url))
const run = (q: string) => db.cancellable('test', () => sql.runSql(q))
const objects = async (): Promise<string> =>
  JSON.stringify(await db.run(`SELECT table_name FROM duckdb_tables() UNION ALL SELECT view_name FROM duckdb_views() WHERE NOT internal ORDER BY 1`))

const orders = await db.importFile(data('retail-orders.csv'))
const products = await db.importFile(data('products.csv'))
const dir = await mkdtemp(join(tmpdir(), 'sightline-sql-'))

await ok('names: a dataset is called by its file name, in lower case', () => {
  const t = shared.sqlTables([orders, products])
  assert.deepEqual(
    t.map((x) => x.alias),
    ['retail_orders', 'products']
  )
  assert.ok(t[0].columns.some((c) => c.name === 'sales'))
})

await ok('names: clashes get a number, in load order, wherever the list is held', () => {
  const list = [
    { id: 'ds3', name: 'Sales.csv' },
    { id: 'ds1', name: 'sales.xlsx' },
    { id: 'ds2', name: 'sales.csv / Q1' }
  ]
  const a = shared.sqlAliases(list)
  const b = shared.sqlAliases([...list].reverse())
  assert.deepEqual([...a], [...b].sort((x, y) => list.findIndex((l) => l.id === x[0]) - list.findIndex((l) => l.id === y[0])).sort())
  assert.equal(a.get('ds1'), 'sales')
  assert.equal(a.get('ds2'), 'sales_q1')
  assert.equal(a.get('ds3'), 'sales_2')
})

await ok('names: odd file names still give plain names that never look like an internal table', () => {
  const names = ['2023 data.csv', '', '???.csv', 'select.csv', 't_12.csv', 'ünïcödé.csv', 'a'.repeat(200) + '.csv']
  const aliases = shared.sqlAliases(names.map((name, i) => ({ id: `ds${i + 1}`, name })))
  for (const a of aliases.values()) {
    assert.ok(a.length > 0 && a.length <= 70, a)
    assert.ok(!/^t_\d/.test(a) && !a.startsWith('_') && !/^\d/.test(a), a)
  }
  assert.equal(shared.sqlRef('select'), '"select"')
  assert.equal(shared.sqlRef('retail_orders'), 'retail_orders')
  assert.equal(shared.sqlRef('my col'), '"my col"')
  assert.equal(shared.sqlRef('say "hi"'), '"say ""hi"""')
})

await ok('a query reads the data, with column names and types', async () => {
  const r = await run('SELECT region, count(*) AS n, round(sum(sales), 2) AS total, min(order_date) AS first FROM retail_orders GROUP BY 1 ORDER BY 1')
  assert.deepEqual(
    r.columns.map((c) => [c.name, c.numeric]),
    [['region', false], ['n', true], ['total', true], ['first', false]]
  )
  assert.equal(r.rows.length, 4)
  assert.equal(r.rows.reduce((s, row) => s + (row[1] as number), 0), orders.rowCount)
  assert.equal(typeof r.rows[0][1], 'number', 'a BIGINT count arrives as a number')
  assert.match(String(r.rows[0][3]), /^\d{4}-\d{2}-\d{2}$/)
  assert.equal(r.truncated, false)
  assert.ok(r.ms >= 0)
})

await ok('values of every kind come back as plain cells', async () => {
  const r = await run(
    "SELECT 1::BIGINT a, 2.50::DECIMAL(10, 2) b, 'x' c, DATE '2024-01-02' d, [1, 2] e, {'k': 1} f, 12345678901234567890::HUGEINT g, NULL h, true i, 0.1::DOUBLE j, 1e20::DOUBLE k"
  )
  assert.deepEqual(r.rows[0].slice(0, 3), [1, 2.5, 'x'])
  assert.equal(r.rows[0][3], '2024-01-02')
  assert.equal(r.rows[0][4], '[1, 2]')
  assert.equal(r.rows[0][5], "{'k': 1}")
  assert.equal(r.rows[0][6], '12345678901234567890', 'a number too long for a double stays exact text')
  assert.deepEqual(r.rows[0].slice(7), [null, true, 0.1, 1e20])
  assert.deepEqual(r.columns.map((c) => c.numeric), [true, true, false, false, false, false, true, false, false, true, true])
})

await ok('ORDER BY decides the order of the rows', async () => {
  const q = 'SELECT order_id, sales FROM retail_orders ORDER BY sales DESC, order_id'
  const r = await run(q)
  const direct = await db.run(`SELECT order_id, sales FROM (SELECT * FROM ${db.get(orders.id).table}) ORDER BY sales DESC, order_id LIMIT 10000`)
  assert.equal(r.rows.length, Math.min(10000, orders.rowCount))
  assert.deepEqual(r.rows.slice(0, 50).map((x) => x[0]), direct.slice(0, 50).map((x) => x.order_id))
  const sales = r.rows.map((x) => x[1] as number)
  assert.ok(sales.every((v, i) => i === 0 || v <= sales[i - 1]), 'sales never go up')
  const asc = await run('SELECT sales FROM retail_orders ORDER BY sales LIMIT 100')
  assert.ok(asc.rows.every((x, i) => i === 0 || (x[0] as number) >= (asc.rows[i - 1][0] as number)))
})

await ok('limits: rows, cells and long text', async () => {
  const many = await run('SELECT * FROM range(25000)')
  assert.equal(many.rows.length, 10_000)
  assert.equal(many.truncated, true)
  const exact = await run('SELECT * FROM range(10000)')
  assert.equal(exact.rows.length, 10_000)
  assert.equal(exact.truncated, false, 'exactly the limit is not "more"')
  const text = await run("SELECT repeat('é', 25000) AS s, ['a', repeat('b', 20000)] AS l")
  assert.equal(String(text.rows[0][0]).length, 10_001)
  assert.ok(String(text.rows[0][1]).length <= 10_001)
  assert.equal(text.cutCells, 2)
})

await ok('no rows, and a column that is all null', async () => {
  const r = await run('SELECT region, NULL AS nothing FROM retail_orders WHERE 1 = 0')
  assert.equal(r.rows.length, 0)
  assert.deepEqual(r.columns.map((c) => c.name), ['region', 'nothing'])
})

await ok('errors read like DuckDB errors, not like the plumbing', async () => {
  for (const [q, pattern] of [
    ['SELECT nope FROM retail_orders', /Referenced column "nope" not found/],
    ['SELECT sales + region FROM retail_orders', /Conversion Error|Binder Error/],
    ['SELECT 1 / 0', /./],
    ["SELECT CAST('abc' AS INTEGER)", /Conversion Error/]
  ] as [string, RegExp][]) {
    const e = await run(q).then(() => null, (x: Error) => x)
    if (q === 'SELECT 1 / 0') continue // DuckDB gives NULL here
    assert.ok(e && pattern.test(e.message), `${q}: ${e?.message}`)
    assert.ok(!/LINE \d+:/.test(e!.message), 'the echo of the query is left out')
    assert.ok(!/\[superseded\]/.test(e!.message))
  }
})

await ok('calculated fields are columns of the dataset; the codes of text columns are not', async () => {
  const res = await setCalculatedFields(orders.id, [{ name: 'margin', expression: 'profit / sales' }])
  assert.ok(res.ok)
  const info = res.ok ? res.dataset : orders
  const r = await run('SELECT * FROM retail_orders LIMIT 3')
  assert.deepEqual(r.columns.map((c) => c.name), info.columns.filter((c) => !c.coded).map((c) => c.name))
  assert.ok(r.columns.some((c) => c.name === 'margin'))
  assert.ok(!r.columns.some((c) => / #$/.test(c.name)))
  const m = await run('SELECT round(avg(margin), 3) FROM retail_orders')
  assert.equal(typeof m.rows[0][0], 'number')
  await setCalculatedFields(orders.id, [])
})

await ok('two datasets with the same name are told apart', async () => {
  const again = await db.importFile(data('retail-orders.csv'))
  const r = await run('SELECT (SELECT count(*) FROM retail_orders) a, (SELECT count(*) FROM retail_orders_2) b')
  assert.deepEqual(r.rows[0], [orders.rowCount, orders.rowCount])
  await db.closeDataset(again.id)
  const gone = await run('SELECT count(*) FROM retail_orders_2').then(() => null, (e: Error) => e)
  assert.match(gone?.message ?? '', /There is no table "retail_orders_2"/)
})

const before = await objects()

await ok('save as dataset: the whole result, with the query kept', async () => {
  const q = 'SELECT region, segment, sum(sales) AS sales, count(*) AS orders FROM retail_orders GROUP BY 1, 2 ORDER BY 1, 2 -- by region and segment\n;'
  const ds = await sql.saveSql(q, '  By region\nand segment  ')
  assert.equal(ds.name, 'By region and segment')
  assert.equal(ds.sql?.query, q)
  assert.equal(ds.path, shared.sqlKey('By region and segment', q))
  assert.deepEqual(shared.parseSqlKey(ds.path), { name: 'By region and segment', query: q })
  assert.deepEqual(ds.columns.map((c) => [c.name, c.kind]).filter(([n]) => n !== 'region #' && n !== 'segment #'), [['region', 'text'], ['segment', 'text'], ['sales', 'numeric'], ['orders', 'numeric']])
  const expected = await run('SELECT count(*) FROM (SELECT 1 FROM retail_orders GROUP BY region, segment)')
  assert.equal(ds.rowCount, expected.rows[0][0])
  // It is a dataset like any other: charts, the Data tab and queries work on it.
  const chart = await db.chart({ datasetId: ds.id, chart: 'bar', x: 'region', y: 'sales', agg: 'sum', timeBin: 'month', filters: [], limit: 10 })
  assert.equal(chart.rows.length, 4)
  const page = await db.dataPage({ datasetId: ds.id, offset: 0, limit: 5, sort: null, search: '' })
  assert.equal(page.total, ds.rowCount)
  const viaName = await run('SELECT count(*) FROM by_region_and_segment')
  assert.equal(viaName.rows[0][0], ds.rowCount)
  // The same name and query give the dataset that is loaded; another name is another dataset.
  assert.equal((await sql.saveSql(q, 'By region and segment')).id, ds.id)
  const other = await sql.saveSql(q, 'Other name')
  assert.notEqual(other.id, ds.id)
  await db.closeDataset(other.id)
  await db.closeDataset(ds.id)
})

await ok('save as dataset: the default name, and a failing query leaves nothing behind', async () => {
  const ds = await sql.saveSql('SELECT 1 AS one', '   ')
  assert.equal(ds.name, shared.SQL_DEFAULT_NAME)
  assert.equal(ds.rowCount, 1)
  await db.closeDataset(ds.id)
  for (const q of ['SELECT nope FROM retail_orders', "SELECT CAST('x' AS INTEGER) FROM retail_orders", 'SELECT * FROM retail_orders WHERE sales > (SELECT sales FROM retail_orders)']) {
    const e = await sql.saveSql(q, 'Broken').then(() => null, (x: Error) => x)
    assert.ok(e, q)
  }
  // DuckDB renames the second of two columns with the same name; that is a result like any other.
  const twin = await sql.saveSql('SELECT 1 AS a, 2 AS a', 'Twins')
  assert.equal(new Set(twin.columns.map((c) => c.name.toLowerCase())).size, 2, 'column names stay unique')
  await db.closeDataset(twin.id)
  assert.equal(await objects(), before, 'no table or view is left')
  assert.equal(db.loadedDatasets().filter((d) => d.name === 'Broken').length, 0)
})

await ok('closing the dataset a result was made from does not break the result', async () => {
  const extra = await db.importFile(data('products.csv'))
  const ds = await sql.saveSql('SELECT product, unit_cost FROM products_2', 'Costs').then(
    (d) => d,
    async () => sql.saveSql('SELECT product, unit_cost FROM products', 'Costs')
  )
  await db.closeDataset(extra.id)
  const r = await run(`SELECT count(*) FROM costs`)
  assert.equal(r.rows[0][0], ds.rowCount)
  await db.closeDataset(ds.id)
})

await ok('export: CSV has every row, formulas are defused, numbers are not touched', async () => {
  const file = join(dir, 'out.csv')
  const out = await sql.exportSql(file, 'csv', `SELECT '=1+1' AS "=bad", -5 AS neg, 'a,"b"' AS t, NULL AS nothing, '' AS empty, DATE '2024-03-04' AS d, 12345678901234567890::HUGEINT AS big`)
  assert.equal(out.rows, 1)
  const text = await readFile(file, 'utf8')
  assert.equal(text.charCodeAt(0), 0xfeff, 'starts with a byte order mark, which Excel needs')
  assert.deepEqual(text.slice(1).split('\n'), [`'=bad,neg,t,nothing,empty,d,big`, `'=1+1,-5,"a,""b""",,"",2024-03-04,12345678901234567890`, ''])
  const all = join(dir, 'all.csv')
  const big = await sql.exportSql(all, 'csv', 'SELECT i, i * 2 AS twice, repeat(\'x\', 50) AS pad FROM range(60000) t(i)')
  assert.equal(big.rows, 60_000, 'not cut at the 10,000 rows the window shows')
  assert.equal((await readFile(all, 'utf8')).split('\n').length, 60_002)
  const empty = join(dir, 'empty.csv')
  assert.equal((await sql.exportSql(empty, 'csv', 'SELECT 1 AS a WHERE false')).rows, 0)
  assert.equal(await readFile(empty, 'utf8'), '﻿a\n')
})

await ok('export: Excel workbook with typed cells', async () => {
  const file = join(dir, 'out.xlsx')
  const out = await sql.exportSql(file, 'xlsx', `SELECT 'alpha' AS name, 12.5 AS amount, DATE '2024-03-04' AS day, true AS flag, '=1+1' AS text, region FROM retail_orders LIMIT 3`)
  assert.equal(out.rows, 3)
  const { default: ExcelJS } = await import('exceljs')
  const book = new ExcelJS.Workbook()
  await book.xlsx.readFile(file)
  const sheet = book.worksheets[0]
  assert.equal(sheet.rowCount, 4)
  assert.deepEqual((sheet.getRow(1).values as unknown[]).slice(1), ['name', 'amount', 'day', 'flag', 'text', 'region'])
  const row = sheet.getRow(2)
  assert.equal(row.getCell(1).value, 'alpha')
  assert.equal(row.getCell(2).value, 12.5)
  assert.equal(row.getCell(4).value, true)
  assert.equal(row.getCell(5).value, '=1+1', 'text stays a string cell; Excel never evaluates it')
  assert.equal(typeof row.getCell(5).value, 'string')
  assert.ok(row.getCell(3).value instanceof Date)
})

await ok('export: nothing but the files asked for is written, and a bad path leaves nothing', async () => {
  const e = await sql.exportSql(join(dir, 'no-such-folder', 'x.csv'), 'csv', 'SELECT 1').then(() => null, (x: Error) => x)
  assert.match(e?.message ?? '', /folder doesn't exist|Couldn't write/)
  const names = (await readdir(dir)).sort()
  assert.deepEqual(names, ['all.csv', 'empty.csv', 'out.csv', 'out.xlsx'])
  assert.equal(await objects(), before)
})

// ---- the workspace -----------------------------------------------------------------------------------------------------------
const q1 = 'SELECT region, sum(sales) AS sales FROM retail_orders GROUP BY 1'
const sales = await sql.saveSql(q1, 'Sales by region')
const joined = await joins.createJoin({ left: orders.path, right: products.path, keys: [{ left: 'product', right: 'product' }], type: 'left' })
const overJoin = await sql.saveSql(`SELECT count(*) AS n FROM ${shared.sqlAliases(db.loadedDatasets()).get(joined.id)}`, 'Joined count')

await ok('workspace: a saved result is stored as its query, never as rows', () => {
  const state = {
    datasets: [orders, products, sales],
    specs: Object.fromEntries([orders, products, sales].map((d) => [d.id, defaultSpec(d)])),
    calcs: {},
    cleaning: {},
    pins: [],
    unresolved: [],
    tab: 'sql' as const,
    activeId: sales.id,
    base: null
  }
  const w = st.toWorkspace(state)
  const entry = w.datasets[2]
  assert.deepEqual(entry.source, { kind: 'sql', name: 'Sales by region', query: q1 })
  assert.equal(w.activeTab, 'sql')
  assert.equal(st.refOf(entry), sales.path)
  const parsed = wsmod.validateWorkspace(JSON.parse(JSON.stringify(w)))
  assert.equal(parsed.warnings.length, 0)
  assert.deepEqual(parsed.workspace.datasets[2].source, entry.source)
})

await ok('workspace: damaged or unknown query sources are skipped or kept, not fatal', () => {
  const base = { format: 'sightline-workspace', version: 1, pins: [] }
  const bad = wsmod.validateWorkspace({ ...base, datasets: [{ id: 'd1', source: { kind: 'sql', name: 'x' } }, { id: 'd2', source: { kind: 'sql', query: 'SELECT 1', name: 'y' } }] })
  assert.deepEqual(bad.workspace.datasets.map((d) => d.id), ['d2'])
  assert.match(bad.warnings[0], /its query is missing/)
})

await ok('workspace: opening rebuilds results, also when they come before what they read or read a join', async () => {
  const w = {
    format: 'sightline-workspace',
    version: 1,
    pins: [],
    datasets: [
      { id: 'd1', source: { kind: 'sql', name: 'Joined count', query: overJoin.sql!.query } },
      { id: 'd2', source: { kind: 'sql', name: 'Sales by region', query: q1 } },
      { id: 'd3', source: { kind: 'file', path: data('retail-orders.csv') } },
      { id: 'd4', source: { kind: 'file', path: data('products.csv') } },
      { id: 'd5', source: wsmod.joinSourceOf({ left: orders.path, right: products.path, keys: [{ left: 'product', right: 'product' }], type: 'left' }) },
      { id: 'd6', source: { kind: 'sql', name: 'Needs a file nobody has', query: 'SELECT * FROM not_loaded' } }
    ]
  } as unknown as Parameters<typeof files.loadEntries>[0]
  // A fresh database: close everything first.
  for (const d of db.loadedDatasets()) await db.closeDataset(d.id)
  const entries = await files.loadEntries(w, { d3: true, d4: true })
  assert.deepEqual(entries.map((e) => [e.id, e.status]), [['d1', 'loaded'], ['d2', 'loaded'], ['d3', 'loaded'], ['d4', 'loaded'], ['d5', 'loaded'], ['d6', 'error']])
  assert.equal(entries[1].dataset?.path, sales.path, 'the same name and query give the same key, so pins find it again')
  assert.equal(entries[0].dataset?.rowCount, 1)
  assert.match(entries[5].message ?? '', /There is no table "not_loaded"/)
  const result = await run('SELECT * FROM sales_by_region ORDER BY 1')
  assert.equal(result.rows.length, 4)
})

await ok('workspace: a restored session names the result and its pins by the same key', () => {
  const opened = {
    file: null,
    restored: false,
    warnings: [],
    workspace: wsmod.validateWorkspace({
      format: 'sightline-workspace',
      version: 1,
      datasets: [{ id: 'd1', source: { kind: 'sql', name: 'Sales by region', query: q1 } }],
      pins: [{ id: 'p1', title: 'Chart', dataset: 'd1', spec: defaultSpec(sales) }]
    }).workspace,
    entries: [{ id: 'd1', status: 'loaded' as const, dataset: sales }]
  }
  const { state } = st.fromOpened(opened, defaultSpec)
  assert.equal(state.datasets[0].path, sales.path)
  const pin = state.pins[0] as unknown as { path: string }
  assert.equal(pin.path, sales.path)
  // Waiting (not loaded yet): the entry finds the dataset again when it is built.
  const waiting = st.fromOpened({ ...opened, entries: [{ id: 'd1', status: 'error' as const, message: 'x' }] }, defaultSpec).state
  assert.equal(waiting.unresolved.length, 1)
  assert.equal(st.findWaiting(sales, waiting.unresolved)?.entry.id, 'd1')
})

await rm(dir, { recursive: true, force: true })
console.log(`\nall ${checks} checks passed`)
process.exit(0)
