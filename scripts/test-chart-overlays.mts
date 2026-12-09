// Trend lines and reference lines (issue #57): the numbers come from DuckDB over every matching row, per series, and are
// checked here against a plain least-squares fit and plain averages computed in JavaScript.
// node --experimental-strip-types scripts/test-chart-overlays.mts
import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { register } from 'node:module'
import type { ChartSpec } from '../src/shared/types.ts'

// Some sources import each other without extensions (bundler style); teach plain node to find the .ts files.
register(
  'data:text/javascript,' +
    encodeURIComponent(`export async function resolve(s, c, next) {
      try { return await next(s, c) } catch (e) { if (s.startsWith('.')) return next(s + '.ts', c); throw e }
    }`)
)
const db = await import('../src/main/db.ts')
const { activeOverlays, fitOverlays, needsQuery, queryOverlays, sanitizeRefLines, trendApplies, trendName } = await import('../src/shared/overlays.ts')
const { sanitizeSpec } = await import('../src/shared/workspace.ts')

const ok = (label: string): void => console.log('ok  ', label)
const dir = mkdtempSync(join(tmpdir(), 'sightline-overlays-'))
const csv = (name: string, text: string): string => {
  const p = join(dir, name)
  writeFileSync(p, text)
  return p
}
const close = (a: number, b: number, what: string, tol = 1e-9): void => assert.ok(Math.abs(a - b) <= tol * Math.max(1, Math.abs(a), Math.abs(b)), `${what}: ${a} vs ${b}`)

/** Ordinary least squares, the reference the SQL fit is held to. */
function ols(xs: number[], ys: number[]): { slope: number; intercept: number; r2: number } {
  const n = xs.length
  const mx = xs.reduce((a, b) => a + b, 0) / n
  const my = ys.reduce((a, b) => a + b, 0) / n
  let sxy = 0
  let sxx = 0
  let syy = 0
  for (let i = 0; i < n; i++) {
    sxy += (xs[i] - mx) * (ys[i] - my)
    sxx += (xs[i] - mx) ** 2
    syy += (ys[i] - my) ** 2
  }
  const slope = sxy / sxx
  return { slope, intercept: my - slope * mx, r2: (sxy * sxy) / (sxx * syy) }
}
const mean = (v: number[]): number => v.reduce((a, b) => a + b, 0) / v.length
const median = (v: number[]): number => {
  const s = [...v].sort((a, b) => a - b)
  const m = s.length >> 1
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2
}

// --- Data: 20 000 rows, so a scatter plot samples 5 000 of them but the fit must use all ----------------------------------
const N = 20_000
const rows: { x: number; y: number | null; g: string; day: string }[] = []
for (let i = 0; i < N; i++) {
  const g = i % 4 === 0 ? 'A' : 'B'
  const x = i / 100
  // Series A rises, series B falls; both are noisy (deterministic noise), and some y are missing.
  const y = g === 'A' ? 3 * x + 5 + 40 * Math.sin(i * 12.9898) : -1.5 * x + 400 + 25 * Math.cos(i * 4.1414)
  const month = String((i % 12) + 1).padStart(2, '0')
  rows.push({ x, y: i % 97 === 0 ? null : y, g, day: `${2021 + (i % 36 >= 24 ? 2 : i % 36 >= 12 ? 1 : 0)}-${month}-15` })
}
const big = await db.importFile(csv('big.csv', `x,y,g,day\n${rows.map((r) => `${r.x},${r.y ?? ''},${r.g},${r.day}`).join('\n')}\n`))
const spec = (patch: Partial<ChartSpec>): ChartSpec => ({ datasetId: big.id, chart: 'scatter', x: 'x', y: 'y', timeBin: 'month', agg: 'sum', filters: [], limit: 30, ...patch })
const usable = rows.filter((r) => r.y !== null)

// --- Nothing asked for, nothing added -------------------------------------------------------------------------------------
const plain = await db.chart(spec({}))
assert.equal(plain.rows.length, 5000, 'the scatter plot is sampled')
assert.equal(plain.truncated, true)
assert.equal('trend' in plain || 'reference' in plain, false, 'no overlays unless asked')
const constantsOnly = await db.chart(spec({ refLines: [{ kind: 'constant', value: 12 }] }))
assert.equal('reference' in constantsOnly || 'trend' in constantsOnly, false, 'a constant line needs nothing from the query')
ok('no overlay data without a request (constants are drawn from the spec)')

// --- Scatter: the fit uses every row, not the sample ----------------------------------------------------------------------
const all = await db.chart(spec({ trend: true, refLines: [{ kind: 'average' }, { kind: 'median' }] }))
const fit = ols(usable.map((r) => r.x), usable.map((r) => r.y as number))
assert.equal(all.trend?.length, 1)
const t = all.trend![0]
assert.equal(t.c, undefined, 'one line without a color split')
assert.equal(t.n, usable.length, 'every non-missing row counts, not the 5 000 sampled')
close(t.slope, fit.slope, 'slope')
close(t.intercept, fit.intercept, 'intercept')
close(t.r2 as number, fit.r2, 'r2')
close(t.x0, Math.min(...usable.map((r) => r.x)), 'x0 is the smallest x with a y')
close(t.x1, Math.max(...usable.map((r) => r.x)), 'x1 is the largest x with a y')
close(t.y0, fit.intercept + fit.slope * t.x0, 'y0 on the line')
close(t.y1, fit.intercept + fit.slope * t.x1, 'y1 on the line')
close(all.reference!.average as number, mean(usable.map((r) => r.y as number)), 'average over all rows')
close(all.reference!.median as number, median(usable.map((r) => r.y as number)), 'median over all rows')
assert.equal(all.rows.length, 5000, 'the points are unchanged')
ok(`scatter: slope ${t.slope.toFixed(4)}, R² ${(t.r2 as number).toFixed(4)} over ${t.n} rows match a plain least-squares fit`)

// --- Color split: one fit per series --------------------------------------------------------------------------------------
const split = await db.chart(spec({ color: 'g', trend: true }))
assert.deepEqual(split.trend?.map((f) => f.c), ['A', 'B'])
for (const g of ['A', 'B']) {
  const mine = usable.filter((r) => r.g === g)
  const f = ols(mine.map((r) => r.x), mine.map((r) => r.y as number))
  const got = split.trend!.find((x) => x.c === g)!
  close(got.slope, f.slope, `${g} slope`)
  close(got.r2 as number, f.r2, `${g} r2`)
  assert.equal(got.n, mine.length)
}
assert.ok(split.trend![0].slope > 0 && split.trend![1].slope < 0, 'the two series trend in opposite directions')
ok('scatter split by color: a fit per series')

// --- Filters apply; bubble charts fit the same way -----------------------------------------------------------------------
const filtered = await db.chart(spec({ trend: true, filters: [{ field: 'g', op: 'in', values: ['A'] }] }))
const onlyA = usable.filter((r) => r.g === 'A')
assert.equal(filtered.trend![0].n, onlyA.length)
close(filtered.trend![0].slope, ols(onlyA.map((r) => r.x), onlyA.map((r) => r.y as number)).slope, 'filtered slope')
const bubble = await db.chart(spec({ chart: 'bubble', size: 'x', trend: true }))
close(bubble.trend![0].slope, fit.slope, 'bubble slope')
ok('filters narrow the fit; bubble charts fit too')

// --- Degenerate data gives no line, not a broken one ----------------------------------------------------------------------
const flat = await db.importFile(csv('flat.csv', 'x,y\n1,5\n2,5\n3,5\n'))
const flatFit = (await db.chart({ ...spec({ datasetId: flat.id, trend: true }) })).trend
assert.equal(flatFit?.length, 1)
assert.equal(flatFit![0].slope, 0)
const sameX = await db.importFile(csv('samex.csv', 'x,y\n2,1\n2,4\n2,9\n'))
assert.equal((await db.chart(spec({ datasetId: sameX.id, trend: true }))).trend, undefined, 'no spread in X: no line')
const single = await db.importFile(csv('single.csv', 'x,y\n1,1\n'))
assert.equal((await db.chart(spec({ datasetId: single.id, trend: true, refLines: [{ kind: 'average' }] }))).trend, undefined, 'one point: no line')
const empty = await db.chart(spec({ trend: true, refLines: [{ kind: 'average' }, { kind: 'median' }], filters: [{ field: 'g', op: 'in', values: ['nope'] }] }))
assert.deepEqual([empty.trend, empty.reference], [undefined, { average: null, median: null }], 'no rows: no line, levels are null')
const huge = await db.importFile(csv('huge.csv', 'x,y\n1,2\n2,4\n3,inf\n4,8\n'))
assert.ok(Number.isFinite((await db.chart(spec({ datasetId: huge.id, trend: true }))).trend?.[0]?.slope ?? NaN), 'an infinite value does not ruin the fit')
ok('degenerate data: flat, no spread, one point, no rows, infinity')

// --- Bar charts: reference lines over every category, one value per drawn mark --------------------------------------------
const sales = await db.importFile(csv('sales.csv', 'region,seg,amt\nW,a,10\nW,b,30\nE,a,20\nE,b,20\nN,a,100\nS,a,1\nS,b,3\n'))
const bar = (patch: Partial<ChartSpec>): ChartSpec => ({ datasetId: sales.id, chart: 'bar', x: 'region', y: 'amt', timeBin: 'month', agg: 'sum', filters: [], limit: 2, ...patch })
const totals = [40, 40, 100, 4] // W, E, N, S
const cut = await db.chart(bar({ refLines: [{ kind: 'average' }, { kind: 'median' }] }))
assert.equal(cut.rows.length, 2, 'only the top 2 categories are drawn')
assert.deepEqual([cut.reference?.average, cut.reference?.median], [mean(totals), median(totals)], 'but the lines describe all 4')
const stacked = await db.chart(bar({ color: 'seg', refLines: [{ kind: 'average' }] }))
assert.equal(stacked.reference?.average, mean(totals), 'stacked bars: the marks are the stack totals')
const grouped = await db.chart(bar({ color: 'seg', agg: 'avg', refLines: [{ kind: 'average' }] }))
close(grouped.reference?.average as number, mean([10, 30, 20, 20, 100, 1, 3]), 'side-by-side bars: one value per bar')
const counted = await db.chart({ ...bar({}), y: undefined, refLines: [{ kind: 'median' }] })
assert.equal(counted.reference?.median, median([2, 2, 1, 2]), 'a count of records works too')
assert.equal((await db.chart(bar({ trend: true }))).trend, undefined, 'bar charts have no trend line')
ok('bar: average / median over all categories, per mark; no trend')

// --- Line charts: numbers and dates on X ---------------------------------------------------------------------------------
const line = (patch: Partial<ChartSpec>): ChartSpec => spec({ chart: 'line', agg: 'avg', timeBin: 'month', ...patch })
const steps = await db.importFile(csv('steps.csv', `k,v\n${[...Array(60).keys()].map((i) => `${i},${2 * i + 3 + (i % 2 ? 1 : -1)}`).join('\n')}\n`))
const stepLine = await db.chart({ ...line({ datasetId: steps.id, x: 'k', y: 'v', agg: 'sum', trend: true, refLines: [{ kind: 'average' }] }) })
const kx = [...Array(60).keys()]
const kf = ols(kx, kx.map((i) => 2 * i + 3 + (i % 2 ? 1 : -1)))
close(stepLine.trend![0].slope, kf.slope, 'line slope')
close(stepLine.trend![0].r2 as number, kf.r2, 'line r2')
assert.equal(stepLine.trend![0].x0, 0)
assert.equal(stepLine.trend![0].x1, 59)
close(stepLine.reference!.average as number, mean(kx.map((i) => 2 * i + 3 + (i % 2 ? 1 : -1))), 'line average = average of the plotted points')

const dated = await db.importFile(csv('dated.csv', `d,v\n${[...Array(24).keys()].map((i) => `${2022 + (i >= 12 ? 1 : 0)}-${String((i % 12) + 1).padStart(2, '0')}-10,${10 * (i + 1) + (i % 3) * 4}`).join('\n')}\n`))
const dl = await db.chart({ ...line({ datasetId: dated.id, x: 'd', y: 'v', agg: 'sum', trend: true }) })
assert.equal(dl.rows.length, 24, 'a row per month')
const f = dl.trend![0]
assert.equal(new Date(f.x0).toISOString().slice(0, 10), dl.rows[0].x, 'the line starts at the first period')
assert.equal(new Date(f.x1).toISOString().slice(0, 10), dl.rows[dl.rows.length - 1].x, 'and ends at the last')
const days = (s: string): number => Date.parse(`${s}T00:00:00Z`) / 86_400_000
const df = ols(dl.rows.map((r) => days(r.x as string)), dl.rows.map((r) => r.y as number))
close(f.slope, df.slope, 'slope per day', 1e-7)
close(f.r2 as number, df.r2, 'dated r2', 1e-7)
close(f.y1, df.intercept + df.slope * days(dl.rows[dl.rows.length - 1].x as string), 'y at the last period', 1e-7)
ok('line: numeric and date X (slope per day, ends at the first and last period)')

const textX = await db.chart({ ...line({ x: 'g', trend: true }) })
assert.equal(textX.trend, undefined, 'a text X has no trend line')
const seriesLine = await db.chart({ ...line({ datasetId: steps.id, x: 'k', y: 'v', agg: 'sum', trend: true }) })
assert.equal(seriesLine.trend!.length, 1)
const lineSplit = await db.chart(line({ x: 'x', y: 'y', color: 'g', trend: true }))
assert.deepEqual(lineSplit.trend?.map((x) => x.c), ['A', 'B'], 'a line chart split by color fits each series')
ok('line: text X refused, color split fits each series')

// --- Hostile field names are quoted ----------------------------------------------------------------------------------------
const evil = await db.importFile(csv('evil.csv', '"x""; DROP TABLE t_1; --","y\'z",g\n1,2,a\n3,4,b\n5,9,a\n'))
const [ex, ey] = db.get(evil.id).columns
const hostile = await db.chart({ datasetId: evil.id, chart: 'scatter', x: ex.name, y: ey.name, timeBin: 'month', agg: 'sum', filters: [], limit: 30, trend: true, refLines: [{ kind: 'average' }] })
assert.equal(hostile.trend?.length, 1)
assert.equal((await db.preview(big.id, 1)).length, 1, 'tables still there')
ok('hostile field names are escaped')

// --- The rules both sides share ------------------------------------------------------------------------------------------
const numeric = { kind: 'numeric' as const }
assert.deepEqual([trendApplies('scatter', 'x', numeric), trendApplies('bubble', undefined, undefined), trendApplies('bar', 'x', numeric)], [true, true, false])
assert.deepEqual([trendApplies('line', 'x', numeric), trendApplies('area', 'd', { kind: 'temporal' }), trendApplies('line', 'x', { kind: 'text' }), trendApplies('line', 'x', { kind: 'numeric', coded: {} }), trendApplies('line', undefined, numeric)], [true, true, false, false, false])
assert.deepEqual(
  sanitizeRefLines([{ kind: 'average' }, { kind: 'average' }, { kind: 'constant', value: 5 }, { kind: 'constant', value: 5 }, { kind: 'constant', value: NaN }, { kind: 'constant' }, { kind: 'bogus' }, null, 'x', { kind: 'median', value: 3 }]),
  [{ kind: 'average' }, { kind: 'constant', value: 5 }, { kind: 'median' }],
  'known kinds once each; a constant needs a finite level'
)
assert.equal(sanitizeRefLines(Array.from({ length: 20 }, (_, i) => ({ kind: 'constant', value: i }))).length, 6, 'capped')
const a = activeOverlays({ chart: 'line', x: 'x', trend: true, refLines: [{ kind: 'average' }, { kind: 'constant', value: 7 }] }, numeric)
assert.deepEqual(a, { trend: true, forecast: false, average: true, median: false, constants: [7] })
assert.equal(needsQuery({ ...a, trend: false, average: false }), false)
assert.deepEqual(activeOverlays({ chart: 'pie', x: 'x', trend: true, refLines: [{ kind: 'average' }] }, numeric), { trend: false, forecast: false, average: false, median: false, constants: [] })
assert.deepEqual(queryOverlays({ trend: false, refLines: [{ kind: 'constant', value: 1 }, { kind: 'median' }] }), { trend: false, forecast: false, refLines: [{ kind: 'median' }] })
const kept = { chart: 'scatter' as const, x: 'x', trend: true, refLines: [{ kind: 'average' as const }] }
assert.equal(fitOverlays(kept, numeric), kept, 'nothing to drop: the same spec')
assert.deepEqual(fitOverlays({ ...kept, chart: 'pie' as never }, numeric), { chart: 'pie', x: 'x' }, 'a pie keeps neither')
assert.equal(trendName(undefined, 0.8449), 'Trend · R² 0.84')
assert.equal(trendName('West', null), 'West trend')
ok('shared rules: applicability, sanitising, fitting, names')

// --- Saved with the chart --------------------------------------------------------------------------------------------------
const saved = sanitizeSpec({ chart: 'line', x: 'd', y: 'v', agg: 'sum', timeBin: 'month', limit: 30, filters: [], trend: true, refLines: [{ kind: 'average' }, { kind: 'constant', value: 12.5 }, { kind: 'x' }] })
assert.deepEqual([saved?.trend, saved?.refLines], [true, [{ kind: 'average' }, { kind: 'constant', value: 12.5 }]])
const damaged = sanitizeSpec({ chart: 'line', filters: [], trend: 'yes', refLines: 'nope' })
assert.equal('trend' in damaged! || 'refLines' in damaged!, false, 'damaged values are dropped')
assert.equal('refLines' in sanitizeSpec({ chart: 'bar', filters: [], refLines: [] })!, false, 'an empty list is not kept')
ok('saved specs keep trend and reference lines, drop damaged ones')

console.log('all chart-overlay checks passed')
process.exit(0)
