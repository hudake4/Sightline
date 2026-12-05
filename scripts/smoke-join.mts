// Data-layer test for joins: node --experimental-strip-types scripts/smoke-join.mts
import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { register } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

// The app's sources import each other without extensions (the bundler resolves them); do the same here.
register(
  'data:text/javascript,' +
    encodeURIComponent(
      `export async function resolve(s, c, next) { try { return await next(s, c) } catch (e) { if (/^\\.\\.?\\//.test(s) && !/\\.\\w+$/.test(s)) return next(s + '.ts', c); throw e } }`
    )
)
const db = await import('../src/main/db.ts')
const { joinPreview, createJoin } = await import('../src/main/join.ts')
const { joinKey, parseJoinKey, sourceLabel } = await import('../src/shared/join.ts')
type JoinDef = import('../src/shared/types.ts').JoinDef

const sample = (f: string): string => fileURLToPath(new URL(`../sample-data/${f}`, import.meta.url))
const dir = mkdtempSync(join(tmpdir(), 'sightline-join-'))
const csv = (name: string, text: string): string => {
  const p = join(dir, name)
  writeFileSync(p, text)
  return p
}
const fails = async (fn: () => Promise<unknown>, pattern: RegExp, label: string): Promise<void> => {
  await assert.rejects(fn, (e: Error) => {
    assert.match(e.message, pattern, label)
    return true
  })
  console.log('ok  ', label)
}
const ok = (label: string): void => console.log('ok  ', label)

const orders = await db.importFile(sample('retail-orders.csv'))
const products = await db.importFile(sample('products.csv'))
const def = (type: JoinDef['type'], keys = [{ left: 'product', right: 'product' }]): JoinDef => ({ left: orders.path, right: products.path, keys, type })

// Expected counts straight from the sample files.
const rows = async (sql: string): Promise<number> => Number((await db.run(sql))[0].n)
const storage = await rows(`SELECT count(*)::DOUBLE n FROM read_csv('${sample('retail-orders.csv').replace(/'/g, "''")}') WHERE product = 'Storage'`)
assert.ok(storage > 0)

// --- All four join types ---------------------------------------------------------------------------
const expected = { inner: orders.rowCount - storage, left: orders.rowCount, right: orders.rowCount - storage + 2, full: orders.rowCount + 2 }
const joined: Record<string, Awaited<ReturnType<typeof createJoin>>> = {}
for (const type of ['inner', 'left', 'right', 'full'] as const) {
  const p = await joinPreview(def(type))
  assert.equal(p.leftRows, orders.rowCount)
  assert.equal(p.rightRows, 13)
  assert.equal(p.matched, orders.rowCount - storage)
  assert.equal(p.leftOnly, storage)
  assert.equal(p.rightOnly, 2)
  assert.equal(p.resultRows, expected[type], `${type} result rows`)
  assert.equal(p.leftRepeated, 0)
  // Right and full joins keep every product row, and each one repeats for all its orders.
  if (type === 'inner' || type === 'left') assert.deepEqual(p.warnings, [], `${type} has no warnings`)
  else assert.match(p.warnings.join(), /appear more than once in retail-orders\.csv, so 5,209 extra copies of products\.csv rows/)
  assert.ok(p.rows.length > 0 && p.rows.length <= 50)
  const ds = await createJoin(def(type))
  assert.equal(ds.rowCount, p.resultRows, `${type} preview count matches materialised rows`)
  // The result derives its own numeric codes for text columns; the preview lists only the joined data.
  assert.deepEqual(ds.columns.filter((c) => !c.coded).map((c) => c.name), p.columns.map((c) => c.name), `${type} preview columns match`)
  assert.equal(ds.columns.filter((c) => c.name === 'product').length, 1, 'key column appears once')
  joined[type] = ds
  ok(`${type} join: ${ds.rowCount} rows (matched ${p.matched}, left-only ${p.leftOnly}, right-only ${p.rightOnly})`)
}
const nullKeys = async (id: string): Promise<number> => (await db.chart({ datasetId: id, chart: 'bar', x: 'product', timeBin: 'none', agg: 'count', filters: [{ field: 'product', op: 'in', values: ['(null)'] }], limit: 30 })).matched
assert.equal(await nullKeys(joined.full.id), 0, 'full join coalesces the key')
assert.equal(await nullKeys(joined.right.id), 0, 'right join takes the key from the right')
const rightProducts = await db.distinctValues(joined.right.id, 'product', 50)
assert.ok(rightProducts.includes('Tablet') && !rightProducts.includes('Storage'))
ok('key columns: left/inner keep left values, right uses right values, full coalesces')

// --- Acceptance: a measure from orders by a dimension from products ------------------------------------
const bySupplier = await db.chart({ datasetId: joined.left.id, chart: 'bar', x: 'supplier', y: 'sales', agg: 'sum', timeBin: 'none', filters: [], limit: 30 })
console.log('     sum(sales) by supplier:', bySupplier.rows.map((r) => `${r.x}=${Math.round(r.y ?? 0)}`).join(', '))
const total = await rows(`SELECT sum(sales)::DOUBLE n FROM read_csv('${sample('retail-orders.csv').replace(/'/g, "''")}')`)
assert.ok(Math.abs(bySupplier.rows.reduce((s, r) => s + (r.y ?? 0), 0) - total) < 0.01, 'left join keeps every sale')
assert.ok(bySupplier.rows.some((r) => r.x === '(null)'), 'unmatched orders show as (null) supplier')
const prof = await db.profile(joined.left.id)
assert.equal(prof.rowCount, orders.rowCount)
assert.ok((await (await import('../src/main/insights.ts')).insights(joined.left.id)).insights.length > 0)
ok('chart, profile and insights work on the joined dataset')

// --- Name collisions -------------------------------------------------------------------------------------
const lp = await joinPreview(def('left'))
assert.deepEqual(lp.renamed, [
  { side: 'left', from: 'category', to: 'category_retail-orders' },
  { side: 'right', from: 'category', to: 'category_products' }
])
assert.ok(joined.left.columns.some((c) => c.name === 'category_products') && !joined.left.columns.some((c) => c.name === 'category'))
const self = await joinPreview({ left: orders.path, right: orders.path, keys: [{ left: 'order_id', right: 'order_id' }], type: 'inner' })
assert.ok(self.columns.some((c) => c.name === 'sales_left') && self.columns.some((c) => c.name === 'sales_right'))
// Case-insensitive clash, and a suffixed name that is already taken.
const a = await db.importFile(csv('a.csv', 'id,Region,region_b\n1,x,keep\n2,y,keep'))
const b = await db.importFile(csv('b.csv', 'id,region\n1,p\n2,q'))
const ab = await createJoin({ left: a.path, right: b.path, keys: [{ left: 'id', right: 'id' }], type: 'inner' })
assert.deepEqual(ab.columns.map((c) => c.name), ['id', 'Region_a', 'region_b', 'region_b_2'])
ok(`name collisions: ${lp.renamed.map((r) => r.to).join(', ')}; self-join _left/_right; ${ab.columns.map((c) => c.name).join(', ')}`)

// --- Fan-out ------------------------------------------------------------------------------------------
const f1 = await db.importFile(csv('facts.csv', 'id,amount\n1,10\n2,20\n3,30\n4,40'))
const f2 = await db.importFile(csv('lookup.csv', 'id,label\n1,one\n1,uno\n2,two\n2,dos\n2,zwei\n5,five'))
const fan = await joinPreview({ left: f1.path, right: f2.path, keys: [{ left: 'id', right: 'id' }], type: 'left' })
assert.equal(fan.matched, 5)
assert.equal(fan.leftOnly, 2)
assert.equal(fan.rightOnly, 1)
assert.equal(fan.resultRows, 7)
assert.equal(fan.leftRepeated, 3)
assert.equal(fan.warnings.length, 1)
assert.match(fan.warnings[0], /2 key values appear more than once in lookup\.csv, so 3 extra copies of facts\.csv rows/)
const fanRight = await joinPreview({ left: f2.path, right: f1.path, keys: [{ left: 'id', right: 'id' }], type: 'right' })
assert.equal(fanRight.rightRepeated, 3)
assert.match(fanRight.warnings[0] ?? '', /extra copies of facts\.csv rows/)
assert.deepEqual((await joinPreview({ left: f2.path, right: f1.path, keys: [{ left: 'id', right: 'id' }], type: 'left' })).warnings, [], 'many-to-one lookup is not a warning')
const none = await joinPreview({ left: f1.path, right: f2.path, keys: [{ left: 'amount', right: 'id' }], type: 'inner' })
assert.equal(none.resultRows, 0)
assert.match(none.warnings[0], /No rows match/)
await fails(() => createJoin({ left: f1.path, right: f2.path, keys: [{ left: 'amount', right: 'id' }], type: 'inner' }), /no key values match/, 'empty inner join is refused, with a warning in preview')
ok(`fan-out: ${fan.warnings[0]}`)

// --- Key type mismatch --------------------------------------------------------------------------------
const mismatch = def('inner', [{ left: 'product', right: 'product_code' }])
await fails(() => joinPreview(mismatch), /Key types don't match: "product" in retail-orders\.csv holds text \(VARCHAR\) but "product_code" in products\.csv holds numbers/, 'type mismatch in preview')
await fails(() => createJoin(mismatch), /Key types don't match/, 'type mismatch on create')
await fails(() => joinPreview(def('inner', [{ left: 'order_date', right: 'unit_cost' }])), /holds dates .* holds numbers/, 'date vs number mismatch')

// --- Multi-column keys --------------------------------------------------------------------------------
const multi = await joinPreview(def('inner', [{ left: 'product', right: 'product' }, { left: 'category', right: 'category' }]))
assert.equal(multi.matched, orders.rowCount - storage)
assert.ok(multi.columns.some((c) => c.name === 'category') && multi.renamed.length === 0)
await fails(() => joinPreview(def('inner', [{ left: 'product', right: 'product' }, { left: 'product', right: 'category' }])), /only be used once/, 'repeated key column refused')

// --- Hostile identifiers and input --------------------------------------------------------------------
const evilName = `o'brien"; DROP TABLE t_1; --.csv`.replace(/["]/g, '') // Windows forbids " in file names
const evil = await db.importFile(
  csv(evilName, `"k""; DROP TABLE t_1; --","x'); DROP TABLE t_2; --","sales","a""b"\nPhone,1,5,q\nDesk,2,6,r`)
)
const evilCols = evil.columns.map((c) => c.name)
const ej = await createJoin({ left: orders.path, right: evil.path, keys: [{ left: 'product', right: evilCols[0] }], type: 'left' })
assert.ok(ej.columns.some((c) => c.name === evilCols[1]) && ej.columns.some((c) => c.name === 'a"b'))
assert.ok(ej.columns.some((c) => c.name.startsWith('sales_o\'brien')), 'hostile dataset name used as suffix')
const evilChart = await db.chart({ datasetId: ej.id, chart: 'bar', x: evilCols[1], y: `sales_${evilName.replace(/\.csv$/, '')}`, agg: 'sum', timeBin: 'none', filters: [], limit: 30 })
assert.ok(evilChart.rows.length > 0)
await fails(() => joinPreview(def('inner', [{ left: 'product"; DROP TABLE t_1; --', right: 'product' }])), /has no column/, 'unknown key column refused')
await fails(() => joinPreview({ ...def('inner'), type: 'inner; DROP TABLE t_1' as JoinDef['type'] }), /Invalid join type/, 'invalid join type refused')
await fails(() => joinPreview({ ...def('inner'), right: "x'); DROP TABLE t_2; --" }), /is not loaded/, 'unknown dataset refused')
await fails(() => joinPreview({ ...def('inner'), keys: [] }), /at least one key/, 'empty keys refused')
await fails(() => joinPreview({ ...def('inner'), keys: [{ left: 1, right: {} }] as unknown as JoinDef['keys'] }), /has no column/, 'non-string keys refused')
await fails(() => joinPreview(null as unknown as JoinDef), /Invalid join/, 'missing definition refused')
assert.equal((await db.preview(orders.id, 1)).length, 1, 'orders table still there')
assert.equal((await db.preview(products.id, 1)).length, 1, 'products table still there')
ok('hostile column names, dataset names and definitions are escaped or refused')

// --- Identity derives from the definition ----------------------------------------------------------------
const key = joinKey(def('left'))
assert.equal(joined.left.path, key)
assert.deepEqual(joined.left.join, def('left'))
assert.deepEqual(parseJoinKey(key), def('left'))
assert.equal(sourceLabel(key), 'retail-orders + products (left join)')
assert.equal((await createJoin(def('left'))).id, joined.left.id, 'same definition returns the loaded dataset')
await db.closeDataset(joined.left.id)
const again = await createJoin(def('left'))
assert.notEqual(again.id, joined.left.id)
assert.equal(again.path, key, 're-created join has the same key')
// Nested: a join of a join refers to it by its key.
const nested = await joinPreview({ left: again.path, right: f1.path, keys: [{ left: 'quantity', right: 'id' }], type: 'inner' })
assert.ok(nested.matched > 0)
assert.equal(sourceLabel(joinKey({ left: again.path, right: f1.path, keys: [], type: 'inner' })), 'retail-orders + products (left join) + facts (inner join)')
ok(`stable key: ${key}`)

// --- Sheets of one Excel workbook share a path but are separate join sources --------------------------------
const ExcelJS = (await import('exceljs')).default
const book = new ExcelJS.Workbook()
book.addWorksheet('Sales').addRows([['k', 'amount'], ['a', 10], ['b', 20], ['c', 30]])
book.addWorksheet('Costs').addRows([['k', 'cost'], ['a', 1], ['b', 2], ['d', 4]])
const xlsx = join(dir, 'book.xlsx')
await book.xlsx.writeFile(xlsx)
const sales = await db.importFile(xlsx, { name: 'Sales' })
const costs = await db.importFile(xlsx, { name: 'Costs' })
const { sourceKey, stem } = await import('../src/shared/join.ts')
assert.equal(sales.path, costs.path, 'the two sheets share a path')
assert.notEqual(sourceKey(sales), sourceKey(costs), 'but not a source key')
const sheetDef: JoinDef = { left: sourceKey(sales), right: sourceKey(costs), keys: [{ left: 'k', right: 'k' }], type: 'inner' }
const sheetJoin = await createJoin(sheetDef)
assert.equal(sheetJoin.rowCount, 2, 'only a and b match')
assert.deepEqual(sheetJoin.columns.map((c) => c.name), ['k', 'amount', 'cost'], 'the left side is Sales and the right side is Costs, not the first sheet twice')
assert.equal(sourceLabel(sourceKey(sales)), 'book.xlsx / Sales')
assert.equal(sourceLabel(sourceKey(costs)), 'book.xlsx / Costs')
assert.equal(stem('book.xlsx / Sales'), 'book / Sales')
assert.equal(stem('orders.csv'), 'orders')
assert.equal(sheetJoin.name, 'book / Sales + book / Costs (inner join)')
assert.equal((await createJoin(sheetDef)).id, sheetJoin.id, 'the same sheet join returns the loaded dataset')
assert.equal(sheetJoin.path, joinKey(sheetDef))
ok('sheets of one workbook are separate join sources')

console.log('all join checks passed')
process.exit(0)
