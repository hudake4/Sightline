// Data-layer test for the bubble and density charts: node --experimental-strip-types scripts/smoke-plots.mts
import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { register } from 'node:module'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

// The sources import each other without extensions (bundler style); teach plain node to find the .ts files.
register(
  'data:text/javascript,' +
    encodeURIComponent(`export async function resolve(s, c, next) {
      try { return await next(s, c) } catch (e) { if (s.startsWith('.')) return next(s + '.ts', c); throw e }
    }`)
)
const db = await import('../src/main/db.ts')
const { pruneSpec } = await import('../src/renderer/src/lib/calcFields.ts')
const { pickFilters } = await import('../src/renderer/src/lib/sharedFilters.ts')
const { reconcileSpec, sanitizeSpec } = await import('../src/shared/workspace.ts')
type ChartSpec = import('../src/shared/types.ts').ChartSpec
type ChartRow = import('../src/shared/types.ts').ChartRow

const dir = mkdtempSync(join(tmpdir(), 'sightline-plots-'))
const csv = (name: string, text: string): string => {
  const p = join(dir, name)
  writeFileSync(p, text)
  return p
}
const ok = (label: string): void => console.log('ok  ', label)
const fails = async (fn: () => Promise<unknown>, pattern: RegExp, label: string): Promise<void> => {
  await assert.rejects(fn, (e: Error) => {
    assert.match(e.message, pattern, label)
    return true
  })
  ok(label)
}

const orders = await db.importFile(fileURLToPath(new URL('../sample-data/retail-orders.csv', import.meta.url)))
const base = { datasetId: orders.id, timeBin: 'month', agg: 'sum', filters: [], limit: 30 } as const
const region = { field: 'region', op: 'in', values: ['West'] } as const

// --- Bubble ---------------------------------------------------------------------------------------------
const bubble = await db.chart({ ...base, chart: 'bubble', x: 'sales', y: 'profit', size: 'quantity' })
assert.equal(bubble.rows.length, 5000, 'sampled to 5,000 points like scatter')
assert.equal(bubble.truncated, true)
assert.equal(bubble.matched, orders.rowCount)
assert.ok(bubble.rows.every((r) => typeof r.s === 'number' && Number.isFinite(r.s) && r.c === undefined))
assert.ok(new Set(bubble.rows.map((r) => r.s)).size > 1, 'size varies')
const colored = await db.chart({ ...base, chart: 'bubble', x: 'sales', y: 'profit', size: 'quantity', color: 'category' })
assert.deepEqual([...new Set(colored.rows.map((r) => r.c))].sort(), ['Furniture', 'Office Supplies', 'Technology'])
const west = await db.chart({ ...base, chart: 'bubble', x: 'sales', y: 'profit', size: 'quantity', filters: [region] })
assert.ok(west.matched > 0 && west.matched < orders.rowCount, 'filters apply')
// Small data: nothing is sampled, and rows missing any of the three numbers are left out.
const tiny = await db.importFile(csv('bubbles.csv', 'a,b,c,g\n1,2,10,x\n2,4,,x\n3,,30,y\n,8,40,y\n5,10,50,y\n'))
const small = await db.chart({ ...base, datasetId: tiny.id, chart: 'bubble', x: 'a', y: 'b', size: 'c', color: 'g' })
assert.equal(small.truncated, false)
assert.deepEqual(small.rows.map((r) => [r.x, r.y, r.s, r.c]).sort(), [[1, 2, 10, 'x'], [5, 10, 50, 'y']])
await fails(() => db.chart({ ...base, chart: 'bubble', x: 'sales', y: 'profit' }), /needs a numeric Size field/, 'bubble without a size field is refused')
await fails(() => db.chart({ ...base, chart: 'bubble', x: 'sales', y: 'profit', size: 'region' }), /needs a numeric Size field/, 'bubble with a text size is refused')
await fails(() => db.chart({ ...base, chart: 'bubble', x: 'sales', y: 'profit', size: 'nope' }), /Unknown size field/, 'bubble with an unknown size is refused')
await fails(() => db.chart({ ...base, chart: 'bubble', x: 'region', y: 'profit', size: 'quantity' }), /bubble chart needs numeric X and Y/, 'bubble with a text X is refused')
const plain = await db.chart({ ...base, chart: 'scatter', x: 'sales', y: 'profit' })
assert.ok(plain.rows.every((r) => r.s === undefined), 'scatter is unchanged')
ok(`bubble: ${bubble.rows.length} sampled points, ${new Set(colored.rows.map((r) => r.c)).size} colors, null sizes dropped`)

// --- Density --------------------------------------------------------------------------------------------
const area = (rows: ChartRow[]): number => {
  let sum = 0
  for (let i = 1; i < rows.length; i++) sum += (((rows[i].y ?? 0) + (rows[i - 1].y ?? 0)) / 2) * ((rows[i].x as number) - (rows[i - 1].x as number))
  return sum
}
const bySeries = (rows: ChartRow[]): Map<string, ChartRow[]> => {
  const m = new Map<string, ChartRow[]>()
  for (const r of rows) m.set(r.c ?? '', [...(m.get(r.c ?? '') ?? []), r])
  return m
}
const dens = await db.chart({ ...base, chart: 'density', x: 'sales' })
assert.equal(dens.rows.length, 128, 'fixed grid of 128 points')
assert.equal(dens.truncated, false)
assert.equal(dens.matched, orders.rowCount)
assert.ok(dens.rows.every((r) => r.c === undefined && (r.y as number) >= 0))
assert.ok(dens.rows.every((r, i) => i === 0 || (r.x as number) > (dens.rows[i - 1].x as number)), 'grid increases')
assert.ok(Math.abs(area(dens.rows) - 1) < 0.02, `curve integrates to 1 (got ${area(dens.rows)})`)
const split = await db.chart({ ...base, chart: 'density', x: 'sales', color: 'category' })
const series = bySeries(split.rows)
assert.deepEqual([...series.keys()].sort(), ['Furniture', 'Office Supplies', 'Technology'])
for (const [name, rows] of series) {
  assert.equal(rows.length, 128, `${name} has 128 points`)
  assert.ok(Math.abs(area(rows) - 1) < 0.02, `${name} integrates to 1`)
  assert.deepEqual(rows.map((r) => r.x), series.values().next().value!.map((r) => r.x), 'series share one grid')
}
const filtered = await db.chart({ ...base, chart: 'density', x: 'sales', filters: [region] })
assert.ok(filtered.matched < orders.rowCount && filtered.rows.length === 128 && Math.abs(area(filtered.rows) - 1) < 0.02, 'filters apply')
const none = await db.chart({ ...base, chart: 'density', x: 'sales', filters: [{ field: 'region', op: 'in', values: ['Nowhere'] }] })
assert.deepEqual([none.rows.length, none.matched], [0, 0], 'no rows, no curve')
await fails(() => db.chart({ ...base, chart: 'density' }), /needs a numeric X field/, 'density without a field is refused')
await fails(() => db.chart({ ...base, chart: 'density', x: 'region' }), /needs a numeric X field/, 'density of a text field is refused')

// The binned estimate matches a brute-force Gaussian KDE over every row.
let seed = 7
const rand = (): number => (seed = (seed * 16807) % 2147483647) / 2147483647
const normal = (): number => Math.sqrt(-2 * Math.log(rand())) * Math.cos(2 * Math.PI * rand())
const values = { a: Array.from({ length: 400 }, () => 10 + 2 * normal()), b: Array.from({ length: 150 }, () => 20 + 3 * normal()) }
const kde = await db.importFile(csv('kde.csv', 'v,g\n' + Object.entries(values).flatMap(([g, vs]) => vs.map((v) => `${v},${g}`)).join('\n')))
const got = bySeries((await db.chart({ ...base, datasetId: kde.id, chart: 'density', x: 'v', color: 'g' })).rows)
const quantile = (sorted: number[], p: number): number => {
  const k = (sorted.length - 1) * p
  return sorted[Math.floor(k)] + (sorted[Math.ceil(k)] - sorted[Math.floor(k)]) * (k - Math.floor(k))
}
for (const [g, vs] of Object.entries(values)) {
  const n = vs.length
  const mean = vs.reduce((s, v) => s + v, 0) / n
  const sd = Math.sqrt(vs.reduce((s, v) => s + (v - mean) ** 2, 0) / (n - 1))
  const sorted = [...vs].sort((p, q) => p - q)
  const h = 0.9 * Math.min(sd, (quantile(sorted, 0.75) - quantile(sorted, 0.25)) / 1.34) * n ** -0.2
  let worst = 0
  let peak = 0
  for (const r of got.get(g)!) {
    const exact = vs.reduce((s, v) => s + Math.exp(-0.5 * ((r.x as number) - v) ** 2 / h ** 2), 0) / (n * h * Math.sqrt(2 * Math.PI))
    worst = Math.max(worst, Math.abs(exact - (r.y as number)))
    peak = Math.max(peak, exact)
  }
  assert.ok(worst < peak * 0.01, `${g}: binned KDE within 1% of exact (worst ${worst}, peak ${peak})`)
}
ok('binned density matches a brute-force Gaussian KDE')

// Degenerate data still gives a curve.
const odd = await db.importFile(csv('odd.csv', 'k,v,g\n1,5,a\n2,5,a\n3,5,a\n4,9,b\n5,,b\n'))
const oddRows = bySeries((await db.chart({ ...base, datasetId: odd.id, chart: 'density', x: 'v', color: 'g' })).rows)
assert.deepEqual([...oddRows.keys()], ['a', 'b'], 'constant and single-value series are drawn')
for (const rows of oddRows.values()) assert.ok(rows.every((r) => Number.isFinite(r.y) && Number.isFinite(r.x)) && Math.abs(area(rows) - 1) < 0.02)
ok('constant, single-value and null data give finite curves')

// Hostile column names are escaped.
const evil = await db.importFile(csv('evil.csv', '"x""; DROP TABLE t_1; --","y\'z","s ""q"""\n1,2,3\n2,3,4\n3,5,9\n'))
const [ex, ey, es] = evil.columns.map((c) => c.name)
assert.equal((await db.chart({ ...base, datasetId: evil.id, chart: 'density', x: ex })).rows.length, 128)
assert.equal((await db.chart({ ...base, datasetId: evil.id, chart: 'bubble', x: ex, y: ey, size: es })).rows.length, 3)
assert.equal((await db.preview(orders.id, 1)).length, 1, 'tables still there')
ok('hostile field names are escaped')

// --- Specs: saved in workspaces, kept valid, not drillable -----------------------------------------------------
const saved = sanitizeSpec({ chart: 'bubble', x: 'sales', y: 'profit', size: 'quantity', color: 'region', filters: [] })
assert.equal(saved?.chart, 'bubble')
assert.equal(saved?.size, 'quantity')
assert.equal(sanitizeSpec({ chart: 'density', x: 'sales', size: 7, filters: [] })?.size, undefined, 'non-text size is dropped')
assert.equal(sanitizeSpec({ chart: 'density', x: 'sales', filters: [] })?.chart, 'density')
assert.equal(sanitizeSpec({ chart: 'bubble', opacity: 0.3, filters: [] })?.opacity, 0.3, 'opacity is kept')
for (const opacity of [0, 5, '0.5', null]) assert.equal(sanitizeSpec({ chart: 'bubble', opacity, filters: [] })?.opacity, undefined, `opacity ${JSON.stringify(opacity)} is dropped`)
const rec = reconcileSpec(saved!, [{ name: 'sales' }, { name: 'profit' }, { name: 'region' }])
assert.deepEqual(rec.dropped, ['quantity'])
assert.equal(rec.spec.size, undefined)
const spec: ChartSpec = { ...base, chart: 'bubble', x: 'sales', y: 'profit', size: 'quantity', filters: [] }
assert.equal(pruneSpec(spec, { ...orders, columns: orders.columns.filter((c) => c.name !== 'quantity') }).size, undefined, 'size field that vanished is dropped')
assert.equal(pruneSpec(spec, { ...orders, columns: [...orders.columns, { name: 'qty', type: 'BIGINT', kind: 'numeric' }] }, ['quantity', 'qty']).size, 'qty', 'size follows a rename')
for (const chart of ['bubble', 'density'] as const) assert.deepEqual(pickFilters({ chart, x: 'sales', color: undefined, timeBin: 'month' }, [...orders.columns], { x: 5 }), [])
ok('workspace round-trip, field pruning and drill-down')

console.log('all plot checks passed')
process.exit(0)
