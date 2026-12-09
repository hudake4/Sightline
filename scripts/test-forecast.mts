// Forecasting for time series (issue #67) end to end through DuckDB: a forecast is worked out per series from the drawn
// periods, carries a prediction band, never appears among the rows, and is refused (with a reason) for a series that is too
// short, has too many gaps, stopped early, or was cut off by the chart's period cap.
// node --experimental-strip-types scripts/test-forecast.mts
import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { register } from 'node:module'
import type { ChartSpec } from '../src/shared/types.ts'

register(
  'data:text/javascript,' +
    encodeURIComponent(`export async function resolve(s, c, next) {
      try { return await next(s, c) } catch (e) { if (s.startsWith('.')) return next(s + '.ts', c); throw e }
    }`)
)
const db = await import('../src/main/db.ts')
const { activeOverlays, fitOverlays, forecastApplies, forecastNote, needsQuery, queryOverlays } = await import('../src/shared/overlays.ts')
const { forecastSeries, MIN_PERIODS, periodLabel } = await import('../src/shared/forecast.ts')
const { sanitizeSpec } = await import('../src/shared/workspace.ts')

const ok = (label: string): void => console.log('ok  ', label)
const dir = mkdtempSync(join(tmpdir(), 'sightline-forecast-'))
const csv = (name: string, text: string): string => {
  const p = join(dir, name)
  writeFileSync(p, text)
  return p
}
const iso = (y: number, m: number, d = 1): string => `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`
const wobble = (i: number): number => 3 * Math.sin(i * 12.9898) + 2 * Math.cos(i * 4.1414)

// 36 months from 2022-01: series A rises, B falls; B has no data in March-April 2023 (a gap); C stops after 2023-12.
interface Row { d: string; v: number; g: string }
const rows: Row[] = []
for (let i = 0; i < 36; i++) {
  const y = 2022 + Math.floor(i / 12)
  const m = (i % 12) + 1
  rows.push({ d: iso(y, m, 10), v: 100 + 4 * i + wobble(i), g: 'A' })
  if (!(i === 14 || i === 15)) rows.push({ d: iso(y, m, 12), v: 300 - 3 * i + wobble(i + 100), g: 'B' })
  if (i < 24) rows.push({ d: iso(y, m, 14), v: 50 + wobble(i + 200), g: 'C' })
}
const ds = await db.importFile(csv('series.csv', `d,v,g\n${rows.map((r) => `${r.d},${r.v},${r.g}`).join('\n')}\n`))
const line = (patch: Partial<ChartSpec> = {}): ChartSpec => ({ datasetId: ds.id, chart: 'line', x: 'd', y: 'v', timeBin: 'month', agg: 'sum', filters: [], limit: 30, ...patch })
const monthly = (g: string): { t: number; y: number }[] => {
  const by = new Map<string, number>()
  for (const r of rows.filter((r) => r.g === g)) by.set(r.d.slice(0, 7), (by.get(r.d.slice(0, 7)) ?? 0) + r.v)
  return [...by].map(([k, y]) => ({ t: Date.parse(`${k}-01T00:00:00Z`), y }))
}

// --- Nothing asked for, nothing added; the forecast is never among the rows --------------------------------------------------
const plain = await db.chart(line({ filters: [{ field: 'g', op: 'in', values: ['A'] }] }))
assert.equal('forecast' in plain, false, 'no forecast unless asked')
const asked = await db.chart(line({ forecast: true, filters: [{ field: 'g', op: 'in', values: ['A'] }] }))
assert.deepEqual(asked.rows, plain.rows, 'the rows are the real data, with or without a forecast')
assert.equal(asked.rows.length, 36)
ok('no forecast unless asked; the rows are untouched')

// --- One series: the same numbers as forecasting the monthly sums directly ----------------------------------------------------
assert.ok(asked.forecast, 'a forecast came back')
assert.equal(asked.forecast.refused.length, 0)
assert.equal(asked.forecast.bands.length, 1)
const band = asked.forecast.bands[0]
const direct = forecastSeries(monthly('A'), 'month')
assert.ok(direct.ok)
assert.deepEqual({ ...band }, { ...direct.band }, 'the query hands the periods to forecastSeries unchanged')
assert.equal(band.c, undefined, 'one band without a color split')
assert.equal(band.n, 36)
assert.equal(band.filled, 0)
assert.equal(periodLabel(band.anchor.x), '2024-12-01', 'continues from the last period')
assert.equal(periodLabel(band.points[0].x), '2025-01-01', 'the first estimated period follows it')
assert.equal(band.points.length, 9)
assert.ok(band.points.every((p) => p.lo < p.y && p.y < p.hi), 'every estimate sits inside its interval')
assert.ok(band.points[band.points.length - 1].y > band.anchor.y, 'a rising series is projected upward')
const again = await db.chart(line({ forecast: true, filters: [{ field: 'g', op: 'in', values: ['A'] }] }))
assert.deepEqual(again.forecast, asked.forecast, 'deterministic: asking twice gives the same forecast')
ok(`one series: ${band.points.length} periods ahead, ${(band.alpha).toFixed(2)}/${band.beta.toFixed(2)} smoothing, deterministic`)

// --- A color split forecasts each series; the short, gappy and stopped ones are told why ----------------------------------------
const split = await db.chart(line({ forecast: true, color: 'g' }))
const f = split.forecast!
assert.deepEqual(f.bands.map((b) => b.c), ['A', 'B'], 'A and B are forecast')
assert.ok(f.bands[0].points[8].y > f.bands[0].anchor.y && f.bands[1].points[8].y < f.bands[1].anchor.y, 'A rises, B falls')
const b = f.bands.find((x) => x.c === 'B')!
assert.equal(b.filled, 2, 'B’s two empty months are filled in by interpolation')
assert.equal(b.n, 34)
assert.deepEqual(f.refused.map((r) => r.c), ['C'])
assert.match(f.refused[0].reason, /stops before the chart’s latest period/)
ok('color split: a band per series, gaps filled and counted, a series that stopped is refused')

// --- The minimum-history rule ----------------------------------------------------------------------------------------------------
const few = await db.chart(line({ forecast: true, filters: [{ field: 'd', op: 'range', min: '2022-01-01', max: '2022-06-30' }, { field: 'g', op: 'in', values: ['A'] }] }))
assert.equal(few.rows.length, 6)
assert.deepEqual(few.forecast, { bands: [], refused: [{ reason: `it has 6 periods of data and at least ${MIN_PERIODS} are needed` }] })
assert.equal(forecastNote(few.forecast), `No forecast: it has 6 periods of data and at least ${MIN_PERIODS} are needed.`)
const nothing = await db.chart(line({ forecast: true, filters: [{ field: 'g', op: 'in', values: ['nope'] }] }))
assert.deepEqual(nothing.forecast, { bands: [], refused: [{ reason: 'there is no data to forecast from' }] })
const exact = await db.chart(line({ forecast: true, filters: [{ field: 'd', op: 'range', min: '2022-01-01', max: '2022-08-31' }, { field: 'g', op: 'in', values: ['A'] }] }))
assert.equal(exact.forecast?.bands.length, 1, 'exactly the minimum is enough')
ok(`series shorter than ${MIN_PERIODS} periods are refused with a reason; exactly ${MIN_PERIODS} is accepted`)

// --- Date gaps: too many empty periods refuses; other bins step correctly ------------------------------------------------------
const sparse = await db.importFile(csv('sparse.csv', `d,v\n${[0, 1, 2, 5, 9, 12, 13, 17, 22, 23].map((i, k) => `${iso(2022 + Math.floor(i / 12), (i % 12) + 1, 5)},${10 + k}`).join('\n')}\n`))
const sp = await db.chart(line({ datasetId: sparse.id, forecast: true }))
assert.equal(sp.rows.length, 10)
assert.equal(sp.forecast?.bands.length, 0)
assert.match(sp.forecast!.refused[0].reason, /periods have no data, and at most 25% can be filled in/)
const years = await db.importFile(csv('years.csv', `d,v\n${Array.from({ length: 10 }, (_, i) => `${2010 + i}-06-15,${100 + 10 * i + wobble(i)}`).join('\n')}\n`))
const yr = await db.chart(line({ datasetId: years.id, forecast: true, timeBin: 'year' }))
assert.deepEqual(yr.forecast?.bands[0].points.map((p) => periodLabel(p.x)), ['2020-01-01', '2021-01-01', '2022-01-01'], 'yearly periods')
const quarters = await db.chart(line({ forecast: true, timeBin: 'quarter', filters: [{ field: 'g', op: 'in', values: ['A'] }] }))
assert.equal(periodLabel(quarters.forecast!.bands[0].points[0].x), '2025-01-01')
const weekly = await db.importFile(csv('weekly.csv', `d,v\n${Array.from({ length: 20 }, (_, i) => `${new Date(Date.UTC(2024, 0, 1 + 7 * i + (i % 5))).toISOString().slice(0, 10)},${5 + i + wobble(i)}`).join('\n')}\n`))
const wk = await db.chart(line({ datasetId: weekly.id, forecast: true, timeBin: 'week' }))
assert.equal(wk.forecast?.bands.length, 1, 'weeks start on Mondays however the days within them fall')
assert.equal(new Date(wk.forecast!.bands[0].points[0].x).getUTCDay(), 1)
ok('gaps: too many refuse; yearly, quarterly and weekly periods step on their own calendar')

// --- A chart cut short by its period cap cannot be forecast from ------------------------------------------------------------------
const long = await db.importFile(csv('long.csv', `d,v\n${Array.from({ length: 520 }, (_, i) => `${new Date(Date.UTC(2023, 0, 1 + i)).toISOString().slice(0, 10)},${i + wobble(i)}`).join('\n')}\n`))
const capped = await db.chart(line({ datasetId: long.id, forecast: true, timeBin: 'day' }))
assert.equal(capped.truncated, true)
assert.equal(capped.forecast?.bands.length, 0)
assert.match(capped.forecast!.refused[0].reason, /only the first 500 periods, not the latest data/)
ok('a chart that drew only the first 500 periods refuses to forecast from them')

// --- Charts and fields a forecast does not apply to --------------------------------------------------------------------------
assert.equal('forecast' in (await db.chart(line({ chart: 'area', forecast: true }))), false, 'area charts are not forecast')
assert.equal('forecast' in (await db.chart(line({ chart: 'bar', forecast: true }))), false)
assert.equal('forecast' in (await db.chart(line({ x: 'g', forecast: true }))), false, 'a text X has no periods')
const withTrend = await db.chart(line({ forecast: true, trend: true, filters: [{ field: 'g', op: 'in', values: ['A'] }] }))
assert.ok(withTrend.trend?.length === 1 && withTrend.forecast?.bands.length === 1, 'trend and forecast together')
ok('only a line chart over dates is forecast; it combines with the trend line')

// --- The rules both sides share ------------------------------------------------------------------------------------------------
const date = { kind: 'temporal' as const }
assert.deepEqual(
  [forecastApplies('line', 'd', date), forecastApplies('area', 'd', date), forecastApplies('line', 'd', { kind: 'numeric' }), forecastApplies('line', undefined, date), forecastApplies('line', 'd', { kind: 'temporal', coded: {} })],
  [true, false, false, false, false]
)
const a = activeOverlays({ chart: 'line', x: 'd', forecast: true }, date)
assert.equal(a.forecast, true)
assert.equal(needsQuery(a), true, 'a forecast needs the query')
assert.equal(activeOverlays({ chart: 'line', x: 'd', forecast: true }, { kind: 'text' }).forecast, false)
assert.equal(queryOverlays({ forecast: true, refLines: [] }).forecast, true)
const kept = { chart: 'line' as const, x: 'd', forecast: true }
assert.equal(fitOverlays(kept, date), kept, 'nothing to drop: the same spec')
assert.deepEqual(fitOverlays({ ...kept, chart: 'bar' as never }, date), { chart: 'bar', x: 'd' }, 'switching to a bar chart drops it')
assert.deepEqual(fitOverlays(kept, { kind: 'text' }), { chart: 'line', x: 'd' }, 'so does a text X')
ok('shared rules: applicability, fitting the spec')

// --- Saved with the chart ---------------------------------------------------------------------------------------------------------
assert.equal(sanitizeSpec({ chart: 'line', filters: [], forecast: true })?.forecast, true)
assert.equal('forecast' in sanitizeSpec({ chart: 'line', filters: [], forecast: 'yes' })!, false, 'a damaged value is dropped')
ok('saved specs keep the forecast switch')

console.log('all forecast checks passed')
process.exit(0)
