// KPI and radar charts (issue #27): queries against DuckDB, the shared helpers and the ECharts option builders.
// node --experimental-strip-types scripts/test-kpi-radar.mts
import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { register } from 'node:module'
import { fileURLToPath } from 'node:url'
import type { ChartResult, ChartSpec } from '../src/shared/types.ts'

// Some sources import each other without extensions (bundler style); teach plain node to find the .ts files.
register(
  'data:text/javascript,' +
    encodeURIComponent(`export async function resolve(s, c, next) {
      try { return await next(s, c) } catch (e) { if (s.startsWith('.')) return next(s + '.ts', c); throw e }
    }`)
)
const db = await import('../src/main/db.ts')
const { chartDef } = await import('../src/shared/charts/index.ts')
const { KPI_MAX_BINS, effectiveBin, kpiTitle, previousBin } = await import('../src/shared/charts/kpi.ts')
const { fitWells, wellsReady } = await import('../src/shared/charts/wells.ts')
const { renderer: kpiRenderer, change, headline, periodText } = await import('../src/renderer/src/lib/charts/kpi.ts')
const { renderer: radarRenderer, niceCeil, spokeRanges } = await import('../src/renderer/src/lib/charts/radar.ts')
const { CHART_RENDERERS } = await import('../src/renderer/src/lib/charts/index.ts')
const { chartTitle } = await import('../src/renderer/src/lib/format.ts')

const ok = (label: string): void => console.log('ok  ', label)
const dir = mkdtempSync(join(tmpdir(), 'sightline-kpi-radar-'))
const csv = (name: string, text: string): string => {
  const p = join(dir, name)
  writeFileSync(p, text)
  return p
}
const near = (a: number | null | undefined, b: number, msg: string): void => assert.ok(typeof a === 'number' && Math.abs(a - b) <= 1e-6 * Math.max(1, Math.abs(b)), `${msg}: ${a} vs ${b}`)

// --- Definitions ---------------------------------------------------------------------------------------------------
for (const t of ['kpi', 'radar'] as const) {
  assert.equal(chartDef(t)?.status, 'ready', `${t} is ready`)
  assert.ok(CHART_RENDERERS[t].option, `${t} has a renderer`)
}
const cols = [
  { name: 'region', type: 'VARCHAR', kind: 'text' as const },
  { name: 'day', type: 'DATE', kind: 'temporal' as const },
  { name: 'sales', type: 'DOUBLE', kind: 'numeric' as const },
  { name: 'profit', type: 'DOUBLE', kind: 'numeric' as const },
  { name: 'qty', type: 'BIGINT', kind: 'numeric' as const }
]
const spec0: ChartSpec = { datasetId: 'ds', chart: 'kpi', timeBin: 'month', agg: 'sum', filters: [], limit: 30 }
assert.equal(wellsReady(spec0, chartDef('kpi')!, cols), true, 'a KPI with no field counts rows')
assert.equal(wellsReady({ ...spec0, y: 'sales', x: 'day' }, chartDef('kpi')!, cols), true)
assert.equal(fitWells({ ...spec0, x: 'region' }, chartDef('kpi')!, cols).x, undefined, 'a non-date trend field is dropped')
const radar0: ChartSpec = { ...spec0, chart: 'radar', wells: { measures: ['sales', 'profit'] } }
assert.equal(wellsReady(radar0, chartDef('radar')!, cols), false, 'radar needs three measures')
assert.equal(wellsReady({ ...radar0, wells: { measures: ['sales', 'profit', 'qty'] } }, chartDef('radar')!, cols), true)
assert.equal(chartTitle({ ...spec0, y: 'sales' }), 'Sum of sales')
assert.equal(chartTitle(spec0), 'Count of records')
assert.equal(kpiTitle({ ...spec0, y: 'sales', agg: 'avg' }), 'Average of sales')
ok('definitions: ready, wells, titles')

// --- Shared date helpers -------------------------------------------------------------------------------------------
assert.deepEqual(
  [
    previousBin('2024-03-15', 'day'),
    previousBin('2024-03-01', 'day'),
    previousBin('2024-03-04', 'week'),
    previousBin('2024-01-01', 'month'),
    previousBin('2024-03-01', 'month'),
    previousBin('2024-01-01', 'quarter'),
    previousBin('2024-07-01', 'quarter'),
    previousBin('2024-01-01', 'year'),
    previousBin('2024-03-01', 'none'),
    previousBin('nope', 'month')
  ],
  ['2024-03-14', '2024-02-29', '2024-02-26', '2023-12-01', '2024-02-01', '2023-10-01', '2024-04-01', '2023-01-01', '2024-02-01', null]
)
assert.equal(effectiveBin('none'), 'month')
assert.deepEqual(
  [periodText('2024-03-01', 'month'), periodText('2024-03-01', 'none'), periodText('2024-04-01', 'quarter'), periodText('2024-01-01', 'year'), periodText('2024-03-04', 'week'), periodText('2024-03-09', 'day')],
  ['Mar 2024', 'Mar 2024', 'Q2 2024', '2024', 'Week of Mar 4, 2024', 'Mar 9, 2024']
)
ok('previousBin and period names')

// --- Change and number formatting ---------------------------------------------------------------------------------
assert.deepEqual(change(110, 100), { dir: 'up', percent: '+10%', absolute: '+10' })
assert.deepEqual(change(50, 100), { dir: 'down', percent: '−50%', absolute: '−50' })
assert.deepEqual(change(-50, -100), { dir: 'up', percent: '+50%', absolute: '+50' }, 'a negative prior is compared by its size')
assert.equal(change(100, 100)?.dir, 'flat')
assert.equal(change(100.0001, 100)?.dir, 'flat', 'a change that rounds to nothing is flat')
assert.deepEqual(change(5, 0), { dir: 'up', percent: null, absolute: '+5' }, 'zero prior: no percent, no division')
assert.deepEqual(change(-5, 0), { dir: 'down', percent: null, absolute: '−5' })
assert.equal(change(0, 0)?.dir, 'flat')
assert.equal(change(null, 5), null)
assert.equal(change(5, null), null)
assert.equal(change(Infinity, 5)?.percent === 'NaN%', false)
assert.equal(change(1500, 100)?.percent, '+1.4K%')
assert.deepEqual([headline(null), headline(0), headline(12.345), headline(1234.5), headline(2_297_200), headline(-1_500_000)], ['–', '0', '12.35', '1,235', '2.3M', '-1.5M'])
ok('change and headline formatting, zero and missing priors')

// --- KPI query -----------------------------------------------------------------------------------------------------
const orders = await db.importFile(fileURLToPath(new URL('../sample-data/retail-orders.csv', import.meta.url)))
const kpi: ChartSpec = { datasetId: orders.id, chart: 'kpi', timeBin: 'month', agg: 'sum', filters: [], limit: 30 }
const bar = async (spec: Partial<ChartSpec>): Promise<ChartResult> => db.chart({ ...kpi, chart: 'bar', ...spec })

const one = await db.chart({ ...kpi, y: 'sales' })
assert.equal(one.rows.length, 1)
assert.deepEqual([one.rows[0].x, one.stats?.prior], ['All', null], 'no date: a single value, no comparison')
near(one.stats?.value, (await bar({ y: 'sales' })).rows[0].y as number, 'total sales matches the bar chart')
assert.equal(one.rows[0].y, one.stats?.value)
const counted = await db.chart({ ...kpi })
assert.equal(counted.stats?.value, orders.rowCount, 'no measure counts rows')
const avg = await db.chart({ ...kpi, y: 'profit', agg: 'avg' })
near(avg.stats?.value, (await bar({ y: 'profit', agg: 'avg' })).rows[0].y as number, 'average profit')

const trend = await db.chart({ ...kpi, y: 'sales', x: 'order_date' })
const line = await bar({ chart: 'line', x: 'order_date', y: 'sales' })
assert.equal(trend.rows.length, line.rows.length, 'one row per month')
assert.ok(trend.rows.every((r, i) => i === 0 || String(trend.rows[i - 1].x) < String(r.x)), 'oldest first')
assert.ok(trend.rows.every((r) => /^\d{4}-\d{2}-01$/.test(String(r.x))), 'months start on the 1st')
for (const [i, r] of trend.rows.entries()) near(r.y, line.rows[i].y as number, `month ${r.x}`)
const [prev, last] = trend.rows.slice(-2)
assert.equal(trend.stats?.value, last.y, 'the headline is the latest month')
assert.equal(trend.stats?.prior, prev.y, 'compared with the month before')
assert.equal(previousBin(String(last.x), 'month'), String(prev.x), 'the sample data has no gap before its last month')
assert.equal(trend.truncated, false)
const yearly = await db.chart({ ...kpi, y: 'sales', x: 'order_date', timeBin: 'year' })
near(yearly.rows.reduce((a, r) => a + (r.y as number), 0), one.stats?.value as number, 'yearly bins add up to the total')
assert.equal(yearly.stats?.value, yearly.rows[yearly.rows.length - 1].y)
assert.equal(yearly.stats?.prior, yearly.rows[yearly.rows.length - 2].y)
const daily = await db.chart({ ...kpi, x: 'order_date', timeBin: 'day' })
assert.ok(daily.rows.length > trend.rows.length && daily.rows.every((r) => /^\d{4}-\d{2}-\d{2}$/.test(String(r.x))))
const none = await db.chart({ ...kpi, x: 'order_date', timeBin: 'none', y: 'sales' })
assert.equal(none.rows.length, trend.rows.length, 'bin "none" reads as month, like other date groupings')
const filtered = await db.chart({ ...kpi, y: 'sales', x: 'order_date', filters: [{ field: 'region', op: 'in', values: ['West'] }] })
assert.ok((filtered.stats?.value as number) < (trend.stats?.value as number) && filtered.matched < orders.rowCount, 'filters apply')
ok(`kpi: totals, latest ${last.x} vs ${prev.x}, bins, filters`)

// Gaps, zero priors, empty and odd data.
const gap = await db.importFile(csv('gap.csv', 'd,v,g\n2024-01-05,10,a\n2024-01-20,5,a\n2024-03-02,7,b\n,100,b\n'))
const gapKpi: ChartSpec = { ...kpi, datasetId: gap.id, y: 'v', x: 'd' }
const g = await db.chart(gapKpi)
assert.deepEqual(g.rows.map((r) => [r.x, r.y]), [['2024-01-01', 15], ['2024-03-01', 7]], 'rows without a date are not in the trend')
assert.deepEqual([g.stats?.value, g.stats?.prior], [7, null], 'a missing previous period gives no comparison, not a zero')
const zero = await db.importFile(csv('zero.csv', 'd,v\n2024-01-05,0\n2024-02-03,4\n'))
const z = await db.chart({ ...kpi, datasetId: zero.id, y: 'v', x: 'd' })
assert.deepEqual([z.stats?.value, z.stats?.prior], [4, 0])
assert.equal(change(z.stats?.value ?? null, z.stats?.prior ?? null)?.percent, null)
const nodates = await db.importFile(csv('nodates.csv', 'd,v\n,3\n,4\n'))
const nd = await db.chart({ ...kpi, datasetId: nodates.id, y: 'v', x: 'd' }).catch((e: Error) => e)
assert.ok(nd instanceof Error ? /date/.test(nd.message) : nd.stats?.value === 7, 'an empty date column gives the plain total (or a clear error)')
const nobody = await db.chart({ ...kpi, y: 'sales', x: 'order_date', filters: [{ field: 'region', op: 'in', values: ['Nowhere'] }] })
assert.deepEqual([nobody.rows.length, nobody.stats?.value, nobody.stats?.prior], [0, null, null], 'no rows: no value')
await assert.rejects(db.chart({ ...kpi, x: 'region' }), /not a date/, 'a text trend field is refused')
await assert.rejects(db.chart({ ...kpi, y: 'region', agg: 'sum' }), /numeric/, 'summing text is refused')
const last1 = await db.chart({ ...gapKpi, filters: [{ field: 'g', op: 'in', values: ['b'] }] })
assert.deepEqual([last1.rows.length, last1.stats?.value, last1.stats?.prior], [1, 7, null], 'a single period has no prior')
ok('kpi: gaps, zero prior, empty and invalid input')

// A long daily history keeps the latest periods.
const long = Array.from({ length: KPI_MAX_BINS + 40 }, (_, i) => `${new Date(Date.UTC(2000, 0, 1 + i)).toISOString().slice(0, 10)},${i + 1}`).join('\n')
const big = await db.importFile(csv('long.csv', `d,v\n${long}\n`))
const lg = await db.chart({ ...kpi, datasetId: big.id, y: 'v', x: 'd', timeBin: 'day' })
assert.deepEqual([lg.rows.length, lg.truncated, lg.stats?.value, lg.stats?.prior], [KPI_MAX_BINS, true, KPI_MAX_BINS + 40, KPI_MAX_BINS + 39])
ok('kpi: long history is capped to the latest periods')

// --- Radar query ---------------------------------------------------------------------------------------------------
const rd: ChartSpec = { ...kpi, chart: 'radar', agg: 'avg', wells: { measures: ['sales', 'profit', 'quantity'] }, x: 'region' }
const r1 = await db.chart(rd)
assert.ok(r1.rows.length >= 2 && r1.rows.length <= 7)
assert.ok(r1.rows.every((r) => r.v?.length === 3 && typeof r.x === 'string'))
const barProfit = await bar({ x: 'region', y: 'profit', agg: 'avg' })
for (const r of r1.rows) near(r.v?.[1], barProfit.rows.find((b) => b.x === r.x)?.y as number, `average profit of ${r.x}`)
const all = await db.chart({ ...rd, x: undefined })
assert.deepEqual([all.rows.length, all.rows[0].x, all.rows[0].v?.length], [1, 'All', 3])
const few = await db.chart({ ...rd, x: 'category', limit: 2 })
assert.deepEqual([few.rows.length, few.truncated], [2, true], 'the limit caps the polygons')
const many = await db.chart({ ...rd, x: 'product' })
assert.ok(many.rows.length <= 7 && many.truncated, 'at most seven polygons')
const sums = await db.chart({ ...rd, agg: 'sum' })
const sumBar = await bar({ x: 'region', y: 'sales', agg: 'sum' })
for (const r of sums.rows) near(r.v?.[0], sumBar.rows.find((b) => b.x === r.x)?.y as number, `sales of ${r.x}`)
await assert.rejects(db.chart({ ...rd, wells: { measures: ['sales', 'profit'] } }), /at least three/)
await assert.rejects(db.chart({ ...rd, wells: { measures: ['sales', 'profit', 'nope'] } }), /Unknown measures field/)
await assert.rejects(db.chart({ ...rd, wells: { measures: ['sales', 'profit', 'region'] } }), /numeric/)
const emptyRadar = await db.chart({ ...rd, filters: [{ field: 'region', op: 'in', values: ['Nowhere'] }] })
assert.deepEqual([emptyRadar.rows.length, emptyRadar.matched], [0, 0])
const sparse = await db.importFile(csv('sparse.csv', 'g,a,b,c\nx,1,2,\nx,3,,\ny,,,\n,5,6,7\n'))
const sp = await db.chart({ ...rd, datasetId: sparse.id, x: 'g', wells: { measures: ['a', 'b', 'c'] }, agg: 'sum' })
assert.ok(sp.rows.some((r) => r.v?.some((v) => v === null)), 'a measure with no values stays null')
assert.ok(sp.rows.some((r) => r.x === '(null)'), 'missing categories read (null)')
ok(`radar: ${r1.rows.length} polygons, per-category aggregates match the bar chart, limits, invalid input`)

// Hostile field names are quoted.
const evil = await db.importFile(csv('evil.csv', '"x""; DROP TABLE t_1; --","y\'z",d,g\n1,2,2024-01-01,a\n3,4,2024-02-01,b\n5,6,2024-03-01,b\n'))
const [ex, ey, ed, eg] = db.get(evil.id).columns
const ek = await db.chart({ ...kpi, datasetId: evil.id, y: ex.name, x: ed.name })
assert.deepEqual([ek.stats?.value, ek.stats?.prior], [5, 3])
const er = await db.chart({ ...rd, datasetId: evil.id, x: eg.name, wells: { measures: [ex.name, ey.name, ex.name === ey.name ? 'q' : ey.name] }, agg: 'sum' }).catch((e: Error) => e)
assert.ok(!(er instanceof Error) || /Unknown|at least|repeat/.test(er.message), String(er))
assert.equal((await db.preview(orders.id, 1)).length, 1, 'tables still there')
ok('hostile field names are escaped')

// --- Renderers -----------------------------------------------------------------------------------------------------
type Opt = Record<string, any>
const build = (r: typeof kpiRenderer, spec: ChartSpec, res: ChartResult, dark: boolean): Opt => r.option(spec, res, { dark }) as Opt
const children = (o: Opt): Record<string, Opt> => Object.fromEntries((o.graphic[0].children as Opt[]).map((c) => [c.id, c]))
const kpiSpec: ChartSpec = { ...kpi, y: 'sales', x: 'order_date' }

for (const dark of [false, true]) {
  const o = build(kpiRenderer, kpiSpec, trend, dark)
  assert.ok(!Number.isNaN(JSON.stringify(o).length) && o.media.length === 9 * 11, 'one layout per size bucket')
  assert.equal(o.animation, false)
  const ch = children(o)
  assert.equal(ch['kpi-value'].style.text, headline(trend.stats!.value))
  assert.match(ch['kpi-label'].style.text, /^Sum of sales · \w{3} \d{4}$/)
  assert.match(ch['kpi-delta'].style.text, /^\{d\|[▲▼▬] [+−]?[\d.]+%\}/)
  assert.deepEqual(o.series[0].data, trend.rows.map((r) => r.y), 'sparkline = the trend rows')
  assert.ok(JSON.stringify(o).includes(dark ? '#4fd1a1' : '#0b7a55') || JSON.stringify(o).includes(dark ? '#f28c8a' : '#c0332f') || JSON.stringify(o).includes(dark ? '#a8a7a0' : '#6b6a65'), 'delta color follows the theme')
  // Every bucket: the number fits its width, the stack fits its height, tiny tiles drop the extras.
  let prev = 0
  for (const m of o.media as { query: Record<string, number>; option: Opt }[]) {
    const g = (m.option.graphic as Opt[])[0]
    const c = Object.fromEntries((g.children as Opt[]).map((x) => [x.id, x]))
    const w = Math.max(m.query.minWidth, 90)
    const h = Math.max(m.query.minHeight, 60)
    const size = c['kpi-value'].style.fontSize as number
    const text = c['kpi-value'].style.text as string
    assert.ok(size >= 12 && size * 0.6 * text.length <= w * 0.88 + 1e-6 || size === 12, `number fits ${w}x${h}`)
    const used = (c['kpi-delta'].ignore ? c['kpi-value'].y + size * 1.15 : c['kpi-delta'].y + (c['kpi-delta'].style.rich.d.fontSize as number) * 1.4) + (m.option.grid.height > 1 ? m.option.grid.height : 0)
    assert.ok(used <= h + 1e-6 || size <= 14, `stack fits ${w}x${h}: ${used}`)
    if (h < 100) assert.equal(c['kpi-label'].ignore, true, 'short tiles drop the label')
    if (h < 150) assert.equal(m.option.series[0].lineStyle.width, 0, 'short tiles drop the sparkline')
    if (m.query.minWidth === 800 && m.query.minHeight === 300) prev = size
  }
  assert.ok(prev >= 56, `the largest tile gets a big number (${prev})`)
}
const dirOf = (res: ChartResult): string => String(children(build(kpiRenderer, kpiSpec, res, false))['kpi-delta'].style.text)
assert.match(dirOf({ ...trend, stats: { value: 110, prior: 100 } }), /▲ \+10%/)
assert.match(dirOf({ ...trend, stats: { value: 90, prior: 100 } }), /▼ −10%/)
assert.match(dirOf({ ...trend, stats: { value: 5, prior: 0 } }), /▲ \+5/, 'zero prior shows the absolute change')
assert.doesNotMatch(dirOf({ ...trend, stats: { value: 5, prior: 0 } }), /Infinity|NaN/)
assert.equal(dirOf({ ...trend, stats: { value: 5, prior: null } }), '', 'no prior, no change line')
const plain = build(kpiRenderer, { ...kpi, y: 'sales' }, one, false)
assert.equal(children(plain)['kpi-delta'].style.text, '')
assert.equal(plain.graphic[0].top, 'middle', 'without a trend the stack is centred')
assert.deepEqual(plain.series[0].data, [])
const none0 = build(kpiRenderer, kpiSpec, nobody, true)
assert.equal(children(none0)['kpi-value'].style.text, '–', 'no value reads as a dash')
const nan = build(kpiRenderer, kpiSpec, { ...trend, stats: { value: Number.NaN, prior: 1 } }, false)
assert.ok(JSON.stringify(nan).length > 0)
const tip = (build(kpiRenderer, kpiSpec, trend, false).tooltip.formatter as (p: unknown) => string)([{ dataIndex: 0, value: 1234.5 }])
assert.match(tip, /<b>1,234.5<\/b>/)

const kt = kpiRenderer.table!(kpiSpec, trend)
assert.deepEqual(kt.columns.map((c) => c.label), ['order_date', 'Sum of sales', 'Change vs previous month'])
assert.equal(kt.rows.length, trend.rows.length)
assert.equal(kt.rows[0][2], null, 'the first period has nothing before it')
assert.equal(kt.rows[kt.rows.length - 1][0], periodText(last.x, 'month'))
assert.match(String(kt.rows[kt.rows.length - 1][2]), /%$/)
assert.deepEqual(kpiRenderer.table!({ ...kpi, y: 'sales' }, one).rows, [['All', one.rows[0].y]])
ok('kpi renderer: layouts for every size, themes, change text, empty/zero/missing values, table')

// Radar renderer
assert.deepEqual([niceCeil(0), niceCeil(-3), niceCeil(0.7), niceCeil(1), niceCeil(1.2), niceCeil(7), niceCeil(95), niceCeil(2_297_200), niceCeil(Number.NaN)], [0, 0, 0.8, 1, 1.5, 8, 100, 2_500_000, 0])
const rg = spokeRanges(['a', 'b', 'c', 'd'], [{ v: [10, -5, null, 0] }, { v: [25, 3, null, 0] }])
assert.deepEqual(rg.map((s) => [s.min, s.max]), [[0, 25], [-5, 3], [0, 1], [0, 1]], 'ranges: nice maxima, negatives, all-null and all-zero spokes')
assert.deepEqual(spokeRanges(['a'], []).map((s) => [s.min, s.max]), [[0, 1]])
for (const dark of [false, true]) {
  const o = build(radarRenderer, rd, r1, dark)
  assert.equal(o.radar.indicator.length, 3)
  assert.equal(o.series[0].data.length, r1.rows.length)
  assert.ok(o.series[0].data.every((d: Opt) => d.value.length === 3 && d.value.every((v: number) => Number.isFinite(v))))
  assert.ok(o.radar.indicator.every((i: Opt) => i.max > i.min), 'every spoke has a range')
  for (const d of o.series[0].data as Opt[]) d.value.forEach((v: number, k: number) => assert.ok(v <= o.radar.indicator[k].max && v >= o.radar.indicator[k].min, 'values sit inside their spoke'))
  assert.equal(o.legend.data.length, r1.rows.length)
  assert.match(o.radar.axisName.formatter('sales'), /^\{n\|sales\}\n\{r\|0 – /)
}
assert.equal(build(radarRenderer, rd, all, false).legend.show, false, 'one polygon needs no legend')
const nullish = build(radarRenderer, { ...rd, wells: { measures: ['a', 'b', 'c'] } }, sp, false)
assert.ok(nullish.series[0].data.every((d: Opt) => d.value.every((v: number) => Number.isFinite(v))), 'missing values are drawn at the start of the axis')
assert.ok(JSON.stringify(build(radarRenderer, rd, emptyRadar, false)).includes('No data'))
const evilTip = (build(radarRenderer, rd, { ...r1, rows: [{ x: '<img src=x onerror=alert(1)>', y: null, v: [1, null, 3] }] }, false).tooltip.formatter as (p: unknown) => string)({ dataIndex: 0, name: '<img src=x onerror=alert(1)>', color: '#000' })
assert.ok(!evilTip.includes('<img') && evilTip.includes('&lt;img') && evilTip.includes('–'), 'tooltip escapes names and shows nulls as a dash')
const longNames = build(radarRenderer, { ...rd, wells: { measures: ['a{b}|c really long measure name', 'b', 'c'] } }, { ...r1, rows: r1.rows.slice(0, 1) }, false)
assert.match(longNames.radar.axisName.formatter('a{b}|c really long measure name'), /^\{n\|a b {2}c really lon…\}/)
assert.deepEqual(radarRenderer.pick!({ componentType: 'series', name: 'West', dataIndex: 0 }, r1, rd), { x: 'West' })
assert.equal(radarRenderer.pick!({ componentType: 'series', name: 'All', dataIndex: 0 }, all, { ...rd, x: undefined }), null, 'nothing to drill into without a category')
assert.equal(radarRenderer.pick!({ componentType: 'radar', dataIndex: 0 }, r1, rd), null)
const rt = radarRenderer.table!(rd, r1)
assert.deepEqual(rt.columns.map((c) => c.label), ['region', 'Average of sales', 'Average of profit', 'Average of quantity'])
assert.deepEqual(rt.rows[0], [r1.rows[0].x, ...r1.rows[0].v!])
ok('radar renderer: ranges, themes, nulls, escaping, drill, table')

console.log('all KPI and radar checks passed')
process.exit(0)
