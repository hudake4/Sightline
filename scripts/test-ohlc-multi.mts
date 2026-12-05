// Candlestick, parallel coordinates and scatter matrix (issue #27): queries, sampling and option builders, on small
// synthetic data (nothing large is committed). Set SIGHTLINE_FIXTURES=<dir> to also write the fixtures as CSV files
// (ohlc.csv, multi.csv) for screenshots with scripts/capture-wells.cjs.
// node --experimental-strip-types scripts/test-ohlc-multi.mts
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { register } from 'node:module'
import type { ChartSpec, ChartRow } from '../src/shared/types.ts'

register(
  'data:text/javascript,' +
    encodeURIComponent(`export async function resolve(s, c, next) {
      try { return await next(s, c) } catch (e) { if (s.startsWith('.')) return next(s + '.ts', c); throw e }
    }`)
)
const db = await import('../src/main/db.ts')
const { CHART_DEFS } = await import('../src/shared/charts/index.ts')
const { fitWells, wellsReady } = await import('../src/shared/charts/wells.ts')
const { MAX_CANDLES } = await import('../src/main/charts/candlestick.ts')
const { sampledMeasures } = await import('../src/main/charts/sampledMeasures.ts')
const { CHART_RENDERERS } = await import('../src/renderer/src/lib/charts/index.ts')
const { binLabel } = await import('../src/renderer/src/lib/charts/candlestick.ts')
const { axisRange } = await import('../src/renderer/src/lib/charts/parallel.ts')
const { extent, histogram, pearson } = await import('../src/renderer/src/lib/charts/scatterMatrix.ts')

const ok = (label: string): void => console.log('ok  ', label)
const dir = mkdtempSync(join(tmpdir(), 'sightline-ohlc-'))
const csv = (name: string, text: string): string => {
  const p = join(dir, name)
  writeFileSync(p, text)
  return p
}

// A seeded generator, so every run (and every screenshot) sees the same data.
let seed = 20240607
const rand = (): number => {
  seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
  return seed / 2 ** 32
}
const gauss = (): number => Math.sqrt(-2 * Math.log(rand() + 1e-12)) * Math.cos(2 * Math.PI * rand())
const round = (v: number): number => Math.round(v * 100) / 100

// 700 consecutive days of one made-up price series: open near the previous close, a high and low around both.
const dayMs = 86_400_000
const start = Date.UTC(2023, 0, 2)
const ohlc: { date: string; open: number; high: number; low: number; close: number; volume: number }[] = []
let price = 100
for (let i = 0; i < 700; i++) {
  const open = price * (1 + gauss() * 0.004)
  const close = open * (1 + gauss() * 0.014 + 0.0004)
  const high = Math.max(open, close) * (1 + rand() * 0.008)
  const low = Math.min(open, close) * (1 - rand() * 0.008)
  price = close
  ohlc.push({ date: new Date(start + i * dayMs).toISOString().slice(0, 10), open: round(open), high: round(high), low: round(low), close: round(close), volume: Math.round(1e5 * (1 + rand() * 4)) })
}
const ohlcCsv = 'date,open,high,low,close,volume\n' + ohlc.map((r) => `${r.date},${r.open},${r.high},${r.low},${r.close},${r.volume}`).join('\n') + '\n'

// 4,000 rows of correlated measures: x1 drives x2 (strong), x3 (negative) and x4 (weak); `flat` never changes; `sparse`
// is mostly empty; `grp` splits the rows into four groups with different centres.
const groupsList = ['north', 'south', 'east', 'west']
const multiRows: string[] = []
for (let i = 0; i < 4000; i++) {
  const g = i % 4
  const x1 = gauss() * 10 + g * 6
  multiRows.push([round(x1), round(x1 * 0.9 + gauss() * 3), round(-x1 * 0.6 + gauss() * 8 + 50), round(gauss() * 20 + g * 4), round(Math.exp(gauss() * 0.6 + 2)), 7, i % 9 === 0 ? round(gauss()) : '', groupsList[g]].join(','))
}
const multiCsv = 'x1,x2,x3,x4,skewed,flat,sparse,grp\n' + multiRows.join('\n') + '\n'
if (process.env.SIGHTLINE_FIXTURES) {
  mkdirSync(process.env.SIGHTLINE_FIXTURES, { recursive: true })
  writeFileSync(join(process.env.SIGHTLINE_FIXTURES, 'ohlc.csv'), ohlcCsv)
  writeFileSync(join(process.env.SIGHTLINE_FIXTURES, 'multi.csv'), multiCsv)
}

const base: ChartSpec = { datasetId: '', chart: 'candlestick', timeBin: 'month', agg: 'sum', filters: [], limit: 30 }
const num = (v: unknown): number => v as number
const close = (a: number | null | undefined, b: number, msg: string): void => assert.ok(typeof a === 'number' && Math.abs(a - b) < 1e-9 * Math.max(1, Math.abs(b)), `${msg}: ${a} vs ${b}`)

// --- Registry ------------------------------------------------------------------------------------------------
for (const t of ['candlestick', 'parallel', 'scatterMatrix'] as const) {
  assert.equal(CHART_DEFS[t].status, 'ready', `${t} is ready`)
  assert.ok(CHART_RENDERERS[t].option, `${t} has a renderer`)
}
ok('candlestick, parallel and scatterMatrix are ready')

// --- Candlestick query -----------------------------------------------------------------------------------------
const prices = await db.importFile(csv('ohlc.csv', ohlcCsv))
const candleSpec = (over: Partial<ChartSpec> = {}, id = prices.id): ChartSpec => ({
  ...base,
  datasetId: id,
  x: 'date',
  wells: { open: ['open'], high: ['high'], low: ['low'], close: ['close'] },
  ...over
})
const binKey = (date: string, bin: string): string => {
  const [y, m] = date.split('-').map(Number)
  if (bin === 'year') return `${y}-01-01`
  if (bin === 'quarter') return `${y}-${String(Math.floor((m - 1) / 3) * 3 + 1).padStart(2, '0')}-01`
  if (bin === 'month') return `${y}-${String(m).padStart(2, '0')}-01`
  if (bin === 'week') {
    const d = new Date(`${date}T00:00:00Z`)
    d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7))
    return d.toISOString().slice(0, 10)
  }
  return date
}
for (const bin of ['month', 'week', 'quarter', 'year'] as const) {
  const res = await db.chart(candleSpec({ timeBin: bin }))
  const expected = new Map<string, typeof ohlc>()
  for (const r of ohlc) {
    const k = binKey(r.date, bin)
    expected.set(k, [...(expected.get(k) ?? []), r])
  }
  const keys = [...expected.keys()].sort()
  assert.deepEqual(res.rows.map((r) => r.x), bin === 'week' ? keys.slice(-MAX_CANDLES) : keys, `${bin}: one candle per bin, in date order`)
  for (const row of res.rows) {
    const day = expected.get(String(row.x))!
    const [o, h, l, c] = row.v!
    close(o, day[0].open, `${bin} ${row.x} open is the first open`)
    close(c, day[day.length - 1].close, `${bin} ${row.x} close is the last close`)
    close(h, Math.max(...day.map((d) => d.high)), `${bin} ${row.x} high`)
    close(l, Math.min(...day.map((d) => d.low)), `${bin} ${row.x} low`)
    assert.ok(l! <= Math.min(o!, c!) && h! >= Math.max(o!, c!), 'a candle always contains its body')
  }
  assert.equal(res.truncated, false)
  assert.equal(res.matched, 700)
}
ok('candlestick: first open, last close, max high, min low per month / week / quarter / year')

const daily = await db.chart(candleSpec({ timeBin: 'day' }))
assert.equal(daily.rows.length, MAX_CANDLES, 'capped at the latest bins')
assert.equal(daily.truncated, true)
assert.equal(daily.rows[daily.rows.length - 1].x, ohlc[ohlc.length - 1].date, 'the latest day is kept')
assert.equal(daily.rows[0].x, ohlc[ohlc.length - MAX_CANDLES].date, 'the earliest bins are cut')
assert.deepEqual((await db.chart(candleSpec({ timeBin: 'none' }))).rows, daily.rows, "bin 'none' means one candle per day")
ok(`candlestick: latest ${MAX_CANDLES} bins kept, truncated flagged`)

// Messy data: swapped high/low, a high under the close, empty cells, an all-empty month, a constant month, no date.
const messy = await db.importFile(
  csv(
    'messy.csv',
    [
      'date,open,high,low,close',
      '2024-01-01,10,12,9,11',
      '2024-01-02,11,10,12,13',
      '2024-01-03,,15,8,9',
      '2024-02-01,,,,',
      '2024-03-05,5,5,5,5',
      '2024-03-06,5,5,5,5',
      '2024-04-01,20,18,19,21',
      ',1,2,0,1',
      ''
    ].join('\n')
  )
)
const m = await db.chart(candleSpec({}, messy.id))
assert.deepEqual(
  m.rows.map((r) => [r.x, ...r.v!]),
  [
    ['2024-01-01', 10, 15, 8, 9],
    ['2024-03-01', 5, 5, 5, 5],
    ['2024-04-01', 20, 21, 18, 21]
  ],
  'inconsistent rows are widened; an empty bin and an undated row are left out; a flat candle survives'
)
const jan = await db.chart(candleSpec({ timeBin: 'day' }, messy.id))
assert.deepEqual(jan.rows[1].v, [11, 13, 10, 13], 'a swapped high/low is put in order and covers the close')
const noOpen = await db.importFile(csv('noopen.csv', 'date,open,high,low,close\n2024-01-01,,3,1,2\n2024-01-02,,4,0,3\n2024-02-01,7,8,6,7\n'))
assert.deepEqual((await db.chart(candleSpec({}, noOpen.id))).rows.map((r) => r.v), [[null, 4, 0, 3], [7, 8, 6, 7]], 'a bin without opens keeps its wicks and close')
const nothing = await db.chart(candleSpec({ filters: [{ field: 'date', op: 'range', min: '2031-01-01' }] }))
assert.deepEqual([nothing.rows.length, nothing.truncated, nothing.matched], [0, false, 0], 'no matching rows give an empty result')
await assert.rejects(db.chart(candleSpec({ wells: { open: ['open'], high: ['high'], low: ['low'] } })), /open, high, low and close/)
await assert.rejects(db.chart(candleSpec({ x: 'volume' })), /must be a date/)
ok('candlestick: inconsistent / empty / constant data, empty result, readable errors')

// --- Sampling ---------------------------------------------------------------------------------------------------
const multi = await db.importFile(csv('multi.csv', multiCsv))
const spec = (chart: ChartSpec['chart'], fields: string[], over: Partial<ChartSpec> = {}): ChartSpec => ({ ...base, datasetId: multi.id, chart, wells: { measures: fields }, ...over })
const p1 = await db.chart(spec('parallel', ['x1', 'x2', 'x3', 'x4', 'skewed']))
const p2 = await db.chart(spec('parallel', ['x1', 'x2', 'x3', 'x4', 'skewed']))
assert.equal(p1.rows.length, 2000)
assert.equal(p1.truncated, true)
assert.deepEqual(p2.rows, p1.rows, 'the same query gives the same sample')
assert.ok(p1.rows.every((r) => r.v!.length === 5 && r.v!.every((v) => typeof v === 'number' && Number.isFinite(v))))
const pc = await db.chart(spec('parallel', ['x1', 'x2'], { color: 'grp' }))
assert.deepEqual([...new Set(pc.rows.map((r) => r.c))].sort(), groupsList.slice().sort(), 'color splits the sample by group')
assert.deepEqual((await db.chart(spec('parallel', ['x1', 'x2'], { color: 'grp' }))).rows, pc.rows, 'and stays repeatable with a color field')
const share = pc.rows.filter((r) => r.c === 'north').length / pc.rows.length
assert.ok(share > 0.2 && share < 0.3, `the sample keeps the groups' shares (north ${share.toFixed(2)})`)
const other = await db.chart(spec('parallel', ['x1', 'x2'], { filters: [{ field: 'grp', op: 'in', values: ['north'] }] }))
assert.equal(other.rows.length, 1000, 'filters apply before sampling')
assert.equal(other.truncated, false, 'fewer rows than the sample are all kept')
assert.ok(other.rows.every((r) => r.v!.length === 2))
ok('parallel: 2,000-row repeatable sample, color split, filters')

const sparse = await db.chart(spec('scatterMatrix', ['x1', 'sparse']))
assert.equal(sparse.rows.length, Math.ceil(4000 / 9), 'rows missing a measure are left out')
assert.equal(sparse.truncated, false)
const sm = await db.chart(spec('scatterMatrix', ['x1', 'x2', 'x3', 'x4', 'skewed', 'flat'], { color: 'grp' }))
assert.equal(sm.rows.length, 1500)
assert.equal(sm.truncated, true)
assert.deepEqual((await db.chart(spec('scatterMatrix', ['x1', 'x2', 'x3', 'x4', 'skewed', 'flat'], { color: 'grp' }))).rows, sm.rows, 'matrix sample is repeatable')
assert.ok(sm.rows.every((r) => r.v![5] === 7), 'a constant column stays constant')
// A uniform sample: its means follow the data's.
const mean = (rows: ChartRow[], k: number): number => rows.reduce((a, r) => a + (r.v![k] as number), 0) / rows.length
const all = await db.chart(spec('scatterMatrix', ['x1', 'x3'], { limit: 500 }))
assert.ok(Math.abs(mean(all.rows, 0) - 9) < 1.2, `the sample mean of x1 is near the data's (${mean(all.rows, 0).toFixed(2)})`)
await assert.rejects(db.chart(spec('scatterMatrix', ['x1'])), /at least two/)
await assert.rejects(db.chart(spec('scatterMatrix', ['x1', 'grp'])), /Unknown|must be numeric/)
await assert.rejects(db.chart(spec('parallel', ['x1'])), /at least two/)
const ctx = await db.chartContext(spec('parallel', ['x1', 'x2']))
const manyCols = ['x1', 'x2', 'x3', 'x4', 'skewed', 'flat', 'sparse'].map((n) => db.get(multi.id).columns.find((c) => c.name === n)!)
await assert.rejects(sampledMeasures(ctx, manyCols, { sample: 10, max: 6 }), /At most 6/)
const infinite = await db.importFile(csv('inf.csv', 'a,b\n1,2\ninf,3\nnan,4\n5,6\n'))
const infCtx = await db.chartContext({ ...base, datasetId: infinite.id, chart: 'parallel' })
const infRows = await sampledMeasures(infCtx, db.get(infinite.id).columns, { sample: 10, max: 6 })
assert.ok(infRows.rows.every((r) => r.v!.every((v) => v !== null && Number.isFinite(v))), 'NaN and infinities are not drawn')
ok('scatterMatrix / sampling: nulls dropped, repeatable, uniform, size and field-count checks')

// Fields are fitted by Explore before the query: more than the maximum are cut, and a text field is no measure.
const cols = db.get(multi.id).columns
const fitted = fitWells(spec('scatterMatrix', ['x1', 'x2', 'x3', 'x4', 'skewed', 'flat', 'sparse', 'grp']), CHART_DEFS.scatterMatrix, cols)
assert.deepEqual(fitted.wells?.measures, ['x1', 'x2', 'x3', 'x4', 'skewed', 'flat'])
assert.equal(wellsReady(spec('parallel', ['x1']), CHART_DEFS.parallel, cols), false)
assert.equal(wellsReady(spec('parallel', ['x1', 'x2']), CHART_DEFS.parallel, cols), true)
assert.equal(wellsReady(candleSpec(), CHART_DEFS.candlestick, db.get(prices.id).columns), true)
assert.equal(wellsReady(candleSpec({ x: undefined }), CHART_DEFS.candlestick, db.get(prices.id).columns), false)

// Hostile field names are quoted.
const evil = await db.importFile(csv('evil.csv', '"d""; DROP TABLE t_1; --","o\'o","h","l","c"\n2024-01-01,1,3,0,2\n2024-01-02,2,4,1,3\n'))
const [ed, eo, eh, el, ec] = db.get(evil.id).columns.map((c) => c.name)
assert.equal((await db.chart({ ...base, datasetId: evil.id, x: ed, wells: { open: [eo], high: [eh], low: [el], close: [ec] } })).rows.length, 1)
assert.equal((await db.chart({ ...base, datasetId: evil.id, chart: 'parallel', wells: { measures: [eo, eh], } })).rows.length, 2)
assert.equal((await db.preview(prices.id, 1)).length, 1)
ok('wells fit, readiness, hostile names')

// --- Option builders ----------------------------------------------------------------------------------------------
const light = { dark: false }
const dark = { dark: true }
type Opt = Record<string, any>
const build = (s: ChartSpec, r: Awaited<ReturnType<typeof db.chart>>, ctx = light): Opt => CHART_RENDERERS[s.chart as 'parallel'].option(s, r, ctx) as Opt

const cs = candleSpec()
const cr = await db.chart(cs)
const co = build(cs, cr)
assert.equal(co.series[0].type, 'candlestick')
assert.deepEqual(co.series[0].data[0], [cr.rows[0].v![0], cr.rows[0].v![3], cr.rows[0].v![2], cr.rows[0].v![1]], 'ECharts order is open, close, low, high')
assert.equal(co.xAxis.data.length, cr.rows.length)
assert.notDeepEqual(build(cs, cr, dark).series[0].itemStyle, co.series[0].itemStyle, 'colors follow the theme')
assert.equal(co.dataZoom, undefined, 'few candles need no zoom')
assert.ok(build(candleSpec({ timeBin: 'day' }), daily).dataZoom.length === 2, 'many candles get a zoom slider')
const tip = co.tooltip.formatter({ dataIndex: 0 })
assert.ok(tip.includes('Change') && tip.includes('open'), 'tooltip lists the four values and the change')
assert.equal(co.xAxis.axisLabel.formatter('2024-05-01'), '2024-05')
assert.deepEqual([binLabel('2024-05-01', 'quarter'), binLabel('2024-05-01', 'year'), binLabel('2024-05-06', 'week')], ['2024 Q2', '2024', '2024-05-06'])
assert.equal(build(cs, { rows: [], truncated: false, matched: 0 }).series[0].data.length, 0, 'an empty result builds')
assert.equal(build(candleSpec({}, messy.id), { ...m, rows: [{ x: '2024-01-01', y: null, v: [null, 3, 1, 2] }] }).series[0].data[0], '-', 'a candle with a missing value is a gap')
const evilTip = CHART_RENDERERS.candlestick.option(cs, { rows: [{ x: '<img src=x>', y: null, v: [null, 1, 1, 1] }], truncated: false, matched: 1 }, light) as Opt
assert.ok(!evilTip.tooltip.formatter({ dataIndex: 0 }).includes('<img'), 'tooltip text is escaped')
const tbl = CHART_RENDERERS.candlestick.table!(cs, cr)
assert.deepEqual(tbl.columns.map((c) => c.label), ['date', 'open', 'high', 'low', 'close', 'Change'])
assert.equal(tbl.rows.length, cr.rows.length)
assert.equal(tbl.rows[0][0], binLabel(String(cr.rows[0].x), 'month'))
close(tbl.rows[0][5] as number, cr.rows[0].v![3]! - cr.rows[0].v![0]!, 'table change')

const ps = spec('parallel', ['x1', 'x2', 'flat'], { color: 'grp' })
const po = build(ps, await db.chart(ps))
assert.equal(po.parallelAxis.length, 3)
assert.deepEqual(po.parallelAxis.map((a: Opt) => a.name), ['x1', 'x2', 'flat'])
assert.ok(po.parallelAxis[2].min < 7 && po.parallelAxis[2].max > 7, 'a constant axis is widened around its value')
assert.equal(po.series.length, 4, 'one series per group')
assert.equal(po.legend.type, 'scroll', 'groups get a legend')
assert.notEqual(build(ps, await db.chart(ps), dark).series[0].lineStyle.color, po.series[0].lineStyle.color, 'group colors follow the theme')
assert.equal(build(spec('parallel', ['x1', 'x2', 'x3', 'x4', 'skewed']), p1).series.length, 1)
assert.equal(build(spec('parallel', ['x1', 'x2']), p1).series.length, 0, 'rows that do not match the wells (a stale result) are ignored')
assert.equal(build(ps, { rows: [], truncated: false, matched: 0 }).series.length, 0, 'an empty parallel result builds')
assert.deepEqual(axisRange([3, 3, null]), { min: 2.7, max: 3.3 })
assert.deepEqual(axisRange([0, 0]), { min: -1, max: 1 })
assert.equal(axisRange([null]), null)
assert.deepEqual(axisRange([1, 5]), { min: 1, max: 5 })
const ptab = CHART_RENDERERS.parallel.table
assert.equal(ptab, undefined, 'parallel uses the default table')

const ms = spec('scatterMatrix', ['x1', 'x2', 'x3', 'flat'], { color: 'grp' })
const mr = await db.chart(ms)
const mo = build(ms, mr)
// 4 measures: a 4 x 4 grid of cells; 6 scatter cells x 4 groups, 4 histograms and 6 correlation labels.
assert.equal(mo.grid.length, 16)
assert.equal(mo.xAxis.length, 16)
assert.equal(mo.series.length, 6 * 4 + 4 + 6)
assert.equal(mo.graphic.length, 4, 'a name per diagonal cell')
const corr = mo.series.filter((s: Opt) => s.label?.formatter)
assert.equal(corr.length, 6, 'a correlation per pair above the diagonal')
assert.equal(corr.filter((s: Opt) => s.label.formatter.startsWith('{r|–}')).length, 3, 'correlation with a constant column is shown as a dash')
assert.ok(corr.some((s: Opt) => /^\{r\|-?0\.\d\d\}/.test(s.label.formatter)))
const flatAxes = mo.xAxis.filter((a: Opt) => a.min !== undefined && a.min !== -1)
assert.ok(flatAxes.length > 0 && flatAxes.every((a: Opt) => a.max > a.min && a.min < 7 && a.max > 7), 'the constant column gets an explicit range; the others are rounded by ECharts')
assert.ok(mo.xAxis.filter((a: Opt) => a.min === undefined).length > 0)
const two = build(spec('scatterMatrix', ['x1', 'x2']), await db.chart(spec('scatterMatrix', ['x1', 'x2'])))
assert.deepEqual([two.grid.length, two.series.length], [4, 4], 'two measures: two histograms, one scatter and one correlation')
assert.deepEqual(build(ms, { rows: [], truncated: false, matched: 0 }).series ?? [], [], 'an empty matrix builds')
assert.notDeepEqual(build(ms, mr, dark).series[4].itemStyle, mo.series[4].itemStyle)
assert.ok(mo.grid.every((g: Opt) => parseFloat(g.left) >= 0 && parseFloat(g.left) + parseFloat(g.width) <= 100 && parseFloat(g.top) + parseFloat(g.height) <= 100), 'cells stay inside the card')
// The correlations match the data's structure: x1/x2 strongly positive, x1/x3 negative.
const sample = (await db.chart(spec('scatterMatrix', ['x1', 'x2', 'x3']))).rows
assert.ok(pearson(sample, 0, 1)! > 0.8 && pearson(sample, 0, 2)! < -0.2)
assert.equal(pearson([{ x: null, y: null, v: [1, 1] }, { x: null, y: null, v: [1, 2] }, { x: null, y: null, v: [1, 3] }], 0, 1), null, 'no spread, no correlation')
assert.equal(pearson([], 0, 1), null)
close(pearson([1, 2, 3, 4].map((v) => ({ x: null, y: null, v: [v, 2 * v + 1] })), 0, 1), 1, 'perfect line')
assert.deepEqual(extent([{ x: null, y: null, v: [4] }], 0), { min: 3.6, max: 4.4 })
const h = histogram(sample, 0, extent(sample, 0).min, extent(sample, 0).max, 10)
assert.equal(h.points.length, 22)
assert.equal(h.top, Math.max(...h.points.map((p) => p[1])))
assert.equal(h.points.filter((_, i) => i % 2 === 1).reduce((a, p) => a + p[1], 0), sample.length, 'every sampled row falls in a bin')
ok('option builders: ECharts shapes, themes, empty and constant data, tooltips escaped, tables')

console.log('all candlestick / parallel / scatter-matrix checks passed')
process.exit(0)
