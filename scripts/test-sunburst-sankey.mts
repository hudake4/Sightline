// Sunburst and Sankey (issue #27): their queries (path rows, folding, errors) and the option builders (tree, flow, theme).
// node --experimental-strip-types scripts/test-sunburst-sankey.mts
import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { register } from 'node:module'
import { fileURLToPath } from 'node:url'
import type { ChartResult, ChartRow, ChartSpec } from '../src/shared/types.ts'

// Some sources import each other without extensions (bundler style); teach plain node to find the .ts files.
register(
  'data:text/javascript,' +
    encodeURIComponent(`export async function resolve(s, c, next) {
      try { return await next(s, c) } catch (e) { if (s.startsWith('.')) return next(s + '.ts', c); throw e }
    }`)
)
const db = await import('../src/main/db.ts')
const { chartDef } = await import('../src/shared/charts/index.ts')
const { fitWells, wellsReady } = await import('../src/shared/charts/wells.ts')
const { buildTree, renderer: sunburst, textOn } = await import('../src/renderer/src/lib/charts/sunburst.ts')
const { buildFlow, renderer: sankey } = await import('../src/renderer/src/lib/charts/sankey.ts')
const { defaultTable } = await import('../src/renderer/src/lib/charts/table.ts')
const { CATEGORICAL, CHROME } = await import('../src/renderer/src/lib/theme.ts')

const ok = (label: string): void => console.log('ok  ', label)
const dir = mkdtempSync(join(tmpdir(), 'sightline-sunburst-sankey-'))
const csv = (name: string, text: string): string => {
  const p = join(dir, name)
  writeFileSync(p, text)
  return p
}
const sum = (rows: ChartRow[]): number => rows.reduce((a, r) => a + (r.y ?? 0), 0)
const near = (a: number, b: number): boolean => Math.abs(a - b) <= 1e-6 * Math.max(1, Math.abs(b))

// --- Definitions ----------------------------------------------------------------------------------------------------
for (const t of ['sunburst', 'sankey'] as const) {
  const def = chartDef(t)!
  assert.equal(def.status, 'ready', `${t} is ready`)
  assert.deepEqual(def.wells.map((w) => [w.id, w.accepts, w.min, w.max]), [['levels', 'dimension', 2, 4], ['y', 'measure', 0, 1]])
  assert.ok(def.agg && def.hint && def.truncatedNote)
}
const orders = await db.importFile(fileURLToPath(new URL('../sample-data/retail-orders.csv', import.meta.url)))
const cols = db.get(orders.id).columns
const base: ChartSpec = { datasetId: orders.id, chart: 'sunburst', timeBin: 'month', agg: 'sum', filters: [], limit: 30, y: 'sales' }
const spec = (chart: 'sunburst' | 'sankey', levels: string[], extra: Partial<ChartSpec> = {}): ChartSpec => ({ ...base, chart, wells: { levels }, ...extra })
const fitted = fitWells(spec('sankey', ['region', 'segment', 'sales']), chartDef('sankey')!, cols)
assert.deepEqual(fitted.wells, { levels: ['region', 'segment'] }, 'a measure cannot be a ring or step')
assert.equal(wellsReady(fitted, chartDef('sankey')!, cols), true)
assert.equal(wellsReady(spec('sunburst', ['region']), chartDef('sunburst')!, cols), false, 'one level is not enough')
ok('definitions: ready, wells, readiness')

// --- Queries ------------------------------------------------------------------------------------------------------
const grand = (await db.chart({ ...base, chart: 'bar', x: undefined })).rows[0].y as number
for (const t of ['sunburst', 'sankey'] as const) {
  const res = await db.chart(spec(t, ['region', 'segment', 'category']))
  assert.ok(res.rows.length > 1 && res.rows.every((r) => r.path!.length === 3 && typeof r.y === 'number'), `${t}: one path per combination`)
  assert.equal(res.truncated, false, `${t}: nothing folded at default limits`)
  assert.equal(res.matched, orders.rowCount)
  assert.ok(near(sum(res.rows), grand), `${t}: leaves add up to the grand total`)

  const counted = await db.chart(spec(t, ['region', 'category'], { y: undefined }))
  assert.equal(sum(counted.rows), orders.rowCount, `${t}: no measure counts records`)

  // A small limit folds every level into Other and keeps the total.
  const small = await db.chart(spec(t, ['product', 'category'], { limit: 3 }))
  assert.equal(small.truncated, true)
  assert.ok(new Set(small.rows.map((r) => r.path![0])).size <= 4 && small.rows.some((r) => r.path![0] === 'Other'), `${t}: past the limit folds into Other`)
  assert.ok(near(sum(small.rows), grand), `${t}: folding keeps the total`)

  // Filters apply, and an empty match gives no rows rather than an error.
  const west = await db.chart(spec(t, ['region', 'segment'], { filters: [{ field: 'region', op: 'in', values: ['West'] }] }))
  assert.deepEqual([...new Set(west.rows.map((r) => r.path![0]))], ['West'])
  const none = await db.chart(spec(t, ['region', 'segment'], { filters: [{ field: 'region', op: 'in', values: ['Nowhere'] }] }))
  assert.deepEqual([none.rows.length, none.matched], [0, 0])

  // Four levels stay under the shape's row cap, and dates are binned by the time bin.
  const four = await db.chart(spec(t, ['region', 'segment', 'category', 'product']))
  assert.ok(four.rows.length > 0 && four.rows.every((r) => r.path!.length === 4))
  const byYear = await db.chart(spec(t, ['order_date', 'region'], { timeBin: 'year' }))
  assert.ok(byYear.rows.every((r) => /^\d{4}-01-01$/.test(r.path![0])), `${t}: dates follow the time bin`)

  await assert.rejects(db.chart(spec(t, ['region'])), /at least two category fields/, `${t}: one level is refused`)
  for (const agg of ['avg', 'median', 'min', 'max', 'countd'] as const) {
    await assert.rejects(db.chart(spec(t, ['region', 'segment'], { agg })), /Sum or Count/, `${t}: ${agg} is refused`)
  }
  await assert.rejects(db.chart(spec(t, ['region', 'nope'])), /Unknown levels field "nope"/)
}
ok('queries: paths, totals, folding, filters, dates, errors')

const messy = await db.importFile(csv('messy.csv', 'a,b,n\nx,p,5\nx,,3\n,p,2\ny,q,-4\ny,p,\nz,q,0\n'))
const m = (extra: Partial<ChartSpec>): ChartSpec => ({ datasetId: messy.id, chart: 'sunburst', timeBin: 'month', agg: 'sum', filters: [], limit: 30, wells: { levels: ['a', 'b'] }, ...extra })
const mres = await db.chart(m({ y: 'n' }))
assert.ok(mres.rows.some((r) => r.path![0] === '(null)') && mres.rows.some((r) => r.path![1] === '(null)'), 'nulls become (null) values')
ok('nulls: kept as (null) in the query')

// --- Sunburst renderer --------------------------------------------------------------------------------------------
const tree = buildTree([
  { x: null, y: 5, path: ['x', 'p'] },
  { x: null, y: 3, path: ['x', 'q'] },
  { x: null, y: 4, path: ['y', 'p'] },
  { x: null, y: 6, path: ['Other', 'p'] },
  { x: null, y: -2, path: ['y', 'q'] },
  { x: null, y: null, path: ['z', 'p'] },
  { x: null, y: 0, path: ['z', 'q'] },
  { x: null, y: 1, path: ['', 'p'] }
])
assert.deepEqual(tree.map((n) => [n.name, n.value]), [['x', 8], ['y', 4], ['(blank)', 1], ['Other', 6]], 'parents sum children; Other last; non-positive values dropped')
assert.deepEqual(tree[0].children!.map((n) => [n.name, n.value]), [['p', 5], ['q', 3]])
assert.equal(buildTree([]).length, 0)
assert.equal(buildTree([{ x: null, y: 3, path: ['only'] }])[0].children, undefined, 'a single level is a flat ring')
assert.equal(textOn('#ffffff'), '#0b0b0b')
assert.equal(textOn('#104281'), '#ffffff')

const sres = await db.chart(spec('sunburst', ['region', 'segment', 'category']))
const regionTotals = new Map<string, number>()
for (const r of sres.rows) regionTotals.set(r.path![0], (regionTotals.get(r.path![0]) ?? 0) + (r.y as number))
for (const dark of [false, true]) {
  const opt = sunburst.option(spec('sunburst', ['region', 'segment', 'category']), sres, { dark }) as { series: { type: string; data: { name: string; value: number; itemStyle: { color: string }; children?: unknown[] }[] }[] }
  const [s] = opt.series
  assert.equal(s.type, 'sunburst')
  assert.deepEqual(s.data.map((n) => n.name).sort(), [...regionTotals.keys()].sort())
  for (const n of s.data) assert.ok(near(n.value, regionTotals.get(n.name)!), `${n.name}: ring total`)
  const palette = CATEGORICAL[dark ? 'dark' : 'light']
  assert.deepEqual(s.data.map((n) => n.itemStyle.color), s.data.map((_, i) => palette[i % palette.length]), 'top ring uses the themed palette, largest first')
  assert.ok(s.data[0].children!.length > 0)
}
const light = sunburst.option(spec('sunburst', ['region', 'segment']), sres, { dark: false })
const dark = sunburst.option(spec('sunburst', ['region', 'segment']), sres, { dark: true })
assert.notDeepEqual(light, dark, 'light and dark differ')
// Rows that cannot be drawn (zero or negative sizes) are counted in a note instead of vanishing silently.
const withNegatives = { ...sres, rows: [...sres.rows, { x: null, path: ['West', 'Loss'], y: -5 }, { x: null, path: ['East', 'Loss'], y: 0 }] }
for (const r of [sunburst, sankey]) {
  const noteOf = (res: typeof sres) => (r.option(spec(r === sunburst ? 'sunburst' : 'sankey', ['region', 'segment']), res, { dark: false }) as { graphic?: { style: { text: string } } }).graphic
  assert.equal(noteOf(sres), undefined, 'no note when every row is drawn')
  assert.match(noteOf(withNegatives)!.style.text, /^2 paths have a zero or negative value/)
}
// Folded Other is muted in the theme's own grey.
const folded = await db.chart(spec('sunburst', ['product', 'category'], { limit: 3 }))
const foldedOpt = sunburst.option(spec('sunburst', ['product', 'category']), folded, { dark: false }) as { series: { data: { name: string; itemStyle: { color: string } }[] }[] }
assert.equal(foldedOpt.series[0].data.find((n) => n.name === 'Other')!.itemStyle.color, CHROME.light.other)
// Empty / all non-positive results say so instead of drawing nothing.
for (const rows of [[], [{ x: null, y: -1, path: ['a', 'b'] }]] as ChartRow[][]) {
  const o = sunburst.option(spec('sunburst', ['region', 'segment']), { rows, truncated: false, matched: rows.length }, { dark: false }) as { graphic?: unknown; series?: unknown }
  assert.ok(o.graphic && !o.series, 'a message in place of the chart')
}
// Tooltips escape data strings.
const evilRes: ChartResult = { rows: [{ x: null, y: 4, path: ['<img src=x onerror=alert(1)>', 'b'] }], truncated: false, matched: 1 }
const evilOpt = sunburst.option(spec('sunburst', ['region', 'segment']), evilRes, { dark: false }) as { tooltip: { formatter: (p: unknown) => string } }
const tip = evilOpt.tooltip.formatter({ value: 4, treePathInfo: [{ name: '' }, { name: '<img src=x onerror=alert(1)>' }] })
assert.ok(!tip.includes('<img') && tip.includes('&lt;img'), 'tooltip text is escaped')
ok('sunburst: tree, theme, Other, empty data, escaping')

// --- Sankey renderer ------------------------------------------------------------------------------------------------
const flow = buildFlow([
  { x: null, y: 5, path: ['x', 'p', 'm'] },
  { x: null, y: 3, path: ['x', 'p', 'n'] },
  { x: null, y: 4, path: ['y', 'p', 'm'] },
  { x: null, y: 2, path: ['p', 'x', 'm'] },
  { x: null, y: -9, path: ['y', 'q', 'm'] },
  { x: null, y: null, path: ['y', 'q', 'n'] },
  { x: null, y: 1, path: ['', 'q', 'n'] }
])
assert.equal(flow.steps, 3)
assert.equal(flow.total, 15, 'total is the flow leaving the first step')
const link = (s: string, t: string): number | undefined => flow.links.find((l) => l.source === s && l.target === t)?.value
assert.equal(link('0\u0001x', '1\u0001p'), 8, 'links between the same nodes add up')
assert.equal(link('1\u0001p', '2\u0001m'), 9)
assert.equal(link('0\u0001y', '1\u0001q'), undefined, 'non-positive flows are left out')
assert.ok(flow.nodes.some((n) => n.id === '0\u0001p') && flow.nodes.some((n) => n.id === '1\u0001x'), 'the same value in another step is another node')
assert.equal(flow.nodes.find((n) => n.id === '1\u0001p')!.value, 12)
assert.equal(flow.nodes.find((n) => n.id === '0\u0001(blank)')!.text, '(blank)')
assert.equal(buildFlow([{ x: null, y: 3, path: ['only'] }]).links.length, 0, 'a single step has no links')

const kres = await db.chart(spec('sankey', ['region', 'segment', 'category']))
const kflow = buildFlow(kres.rows)
assert.ok(near(kflow.total, grand), 'first-step flows add up to the total')
for (const step of [1, 2]) {
  const through = kflow.links.filter((l) => l.target.startsWith(`${step}\u0001`)).reduce((a, l) => a + l.value, 0)
  assert.ok(near(through, grand), `step ${step} receives the whole flow`)
}
for (const darkMode of [false, true]) {
  const opt = sankey.option(spec('sankey', ['region', 'segment', 'category']), kres, { dark: darkMode }) as { series: { type: string; data: { id: string; depth: number; itemStyle: { color: string } }[]; links: unknown[] }[] }
  const [s] = opt.series
  assert.equal(s.type, 'sankey')
  assert.equal(s.links.length, kflow.links.length)
  assert.deepEqual(new Set(s.data.map((n) => n.depth)), new Set([0, 1, 2]))
  const palette = CATEGORICAL[darkMode ? 'dark' : 'light']
  assert.ok(s.data.every((n) => palette.includes(n.itemStyle.color)), 'node colors come from the themed palette')
}
const kfolded = await db.chart(spec('sankey', ['product', 'category'], { limit: 3 }))
const kopt = sankey.option(spec('sankey', ['product', 'category']), kfolded, { dark: true }) as { series: { data: { text: string; itemStyle: { color: string } }[] }[] }
assert.ok(kopt.series[0].data.filter((n) => n.text === 'Other').every((n) => n.itemStyle.color === CHROME.dark.other), 'folded Other is muted')
for (const rows of [[], [{ x: null, y: 0, path: ['a', 'b'] }]] as ChartRow[][]) {
  const o = sankey.option(spec('sankey', ['region', 'segment']), { rows, truncated: false, matched: rows.length }, { dark: false }) as { graphic?: unknown; series?: unknown }
  assert.ok(o.graphic && !o.series, 'a message in place of the chart')
}
const kev = sankey.option(spec('sankey', ['region', 'segment']), { rows: [{ x: null, y: 4, path: ['<b>a</b>', 'b'] }], truncated: false, matched: 1 }, { dark: false }) as { tooltip: { formatter: (p: unknown) => string }; series: { links: { source: string; target: string }[] }[] }
const [edge] = kev.series[0].links
const etip = kev.tooltip.formatter({ dataType: 'edge', data: edge, value: 4 })
assert.ok(!etip.includes('<b>a') && etip.includes('&lt;b&gt;a'), 'link tooltip is escaped')
assert.ok(kev.tooltip.formatter({ dataType: 'node', data: { id: edge.source }, value: 4 }).includes('&lt;b&gt;a'), 'node tooltip is escaped')
ok('sankey: links, steps, theme, Other, empty data, escaping')

// --- Table view -----------------------------------------------------------------------------------------------------
for (const t of ['sunburst', 'sankey'] as const) {
  const sp = spec(t, ['region', 'segment'])
  const table = defaultTable(sp, await db.chart(sp))
  assert.deepEqual(table.columns.map((c) => c.label), ['region', 'segment', 'Sum of sales'], `${t}: columns are named after the wells`)
  assert.ok(table.rows.length > 0 && table.rows.every((r) => typeof r[0] === 'string' && typeof r[2] === 'number'))
}
const cspec = spec('sunburst', ['region', 'category'], { y: undefined })
assert.deepEqual(defaultTable(cspec, await db.chart(cspec)).columns.map((c) => c.label), ['region', 'category', 'Count of records'])
ok('table view: one row per path')

console.log('all sunburst/sankey checks passed')
process.exit(0)
