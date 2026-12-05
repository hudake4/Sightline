// Tests for the waterfall and funnel shaping, and runs both charts against DuckDB on the sample data.
// Usage: node --experimental-strip-types scripts/test-flow.mts
import assert from 'node:assert/strict'
import { fileURLToPath } from 'node:url'
import * as F from '../src/renderer/src/lib/flow.ts'
import * as db from '../src/main/db.ts'

let n = 0
const test = (name: string, fn: () => void | Promise<void>): Promise<void> | void => {
  const done = (): void => {
    n++
    console.log('ok', name)
  }
  const r = fn()
  return r ? r.then(done) : done()
}
const items = (...v: [string, number][]): { name: string; value: number }[] => v.map(([name, value]) => ({ name, value }))
const row = (x: string, y: number | null) => ({ x, y })

/** Where a stacked bar really ends up: ECharts stacks positives and negatives separately, upward and downward from zero. */
function extent(s: F.WaterfallStep): [number, number] {
  const lo = s.base < 0 ? s.base + s.neg : s.neg < 0 ? s.neg : s.base
  const hi = s.base > 0 ? s.base + s.pos : s.base < 0 ? s.base : s.pos
  return [Math.min(lo, hi), Math.max(lo, hi)]
}

test('waterfall: bars step from the running total and end in a total', () => {
  const s = F.waterfallSteps(items(['a', 10], ['b', -4], ['c', 6]))
  assert.deepEqual(s.map((x) => [x.name, x.kind, x.start, x.end]), [['a', 'increase', 0, 10], ['b', 'decrease', 10, 6], ['c', 'increase', 6, 12], ['Total', 'total', 0, 12]])
  assert.deepEqual([s[0].base, s[0].pos, s[0].neg], [0, 10, 0])
  assert.deepEqual([s[1].base, s[1].pos, s[1].neg], [6, 4, 0]) // floats from 6 to 10
  assert.deepEqual([s[3].base, s[3].pos, s[3].neg], [0, 12, 0])
})

test('waterfall: running total below zero hangs down from zero', () => {
  const s = F.waterfallSteps(items(['a', -3], ['b', -2], ['c', 1]))
  assert.deepEqual([s[0].base, s[0].pos, s[0].neg], [0, 0, -3])
  assert.deepEqual([s[1].base, s[1].pos, s[1].neg], [-3, 0, -2]) // -3 down to -5
  assert.deepEqual([s[2].base, s[2].pos, s[2].neg], [-4, 0, -1]) // -5 up to -4
  assert.deepEqual([s[3].base, s[3].pos, s[3].neg], [0, 0, -4]) // total
})

test('waterfall: a bar that crosses zero is split around it', () => {
  const s = F.waterfallSteps(items(['a', 2], ['b', -5], ['c', 4]))
  assert.deepEqual([s[1].start, s[1].end, s[1].base, s[1].pos, s[1].neg], [2, -3, 0, 2, -3])
  assert.deepEqual([s[2].start, s[2].end, s[2].base, s[2].pos, s[2].neg], [-3, 1, 0, 1, -3])
})

test('waterfall: every bar spans exactly start..end, whatever the signs', () => {
  const values = [5, -8, 3, -1, 9, -20, 4, 0, 2.5, -0.5]
  for (let seed = 0; seed < 50; seed++) {
    const rot = values.map((_, i) => values[(i * (seed + 1)) % values.length])
    for (const st of F.waterfallSteps(items(...rot.map((v, i): [string, number] => [`c${i}`, v])))) {
      const [lo, hi] = extent(st)
      assert.ok(Math.abs(lo - Math.min(st.start, st.end)) < 1e-9 && Math.abs(hi - Math.max(st.start, st.end)) < 1e-9, `${st.name}: ${lo}..${hi} vs ${st.start}..${st.end}`)
    }
  }
})

test('waterfall: empty input is just a zero total; zero change counts as an increase', () => {
  assert.deepEqual(F.waterfallSteps([]).map((x) => [x.name, x.delta]), [['Total', 0]])
  assert.equal(F.waterfallSteps(items(['a', 0]))[0].kind, 'increase')
})

test('waterfall order: dates keep their order, categories go largest first with Other last', () => {
  const rows = [row('2022-01', 3), row('2022-02', -1), row('2022-03', 8)]
  assert.deepEqual(F.waterfallOrder(rows, true).map((r) => r.name), ['2022-01', '2022-02', '2022-03'])
  const cats = [row('Other', 50), row('x', -9), row('y', 4), row('z', null)]
  assert.deepEqual(F.waterfallOrder(cats, false).map((r) => [r.name, r.value]), [['y', 4], ['z', 0], ['x', -9], ['Other', 50]])
  assert.equal(F.waterfallOrder([{ x: null, y: 1 }], false)[0].name, '(null)')
})

test('funnel: sorted descending with share of first and step conversion', () => {
  const s = F.funnelStages([row('Won', 25), row('Lead', 1000), row('Demo', 100), row('Zero', 0), row('Neg', -4), row('Qualified', 400)])
  assert.deepEqual(s.map((x) => x.name), ['Lead', 'Qualified', 'Demo', 'Won'])
  assert.deepEqual(s.map((x) => x.ofFirst), [1, 0.4, 0.1, 0.025])
  assert.deepEqual(s.map((x) => x.step), [null, 0.4, 0.25, 0.25])
  assert.deepEqual(F.funnelStages([]), [])
})

await test('chart() returns waterfall and funnel rows, folding the tail into Other', async () => {
  const info = await db.importFile(fileURLToPath(new URL('../sample-data/retail-orders.csv', import.meta.url)))
  const base = { datasetId: info.id, timeBin: 'month', agg: 'sum', filters: [], limit: 30, y: 'profit' } as const
  const total = Number((await db.chart({ ...base, chart: 'bar', x: 'region' } as never)).rows.reduce((s, r) => s + (r.y ?? 0), 0))

  for (const chart of ['waterfall', 'funnel'] as const) {
    const all = await db.chart({ ...base, chart, x: 'product' } as never)
    assert.equal(all.truncated, false)
    const small = await db.chart({ ...base, chart, x: 'product', limit: 3 } as never)
    assert.equal(small.truncated, true)
    assert.equal(small.rows.length, 4)
    assert.ok(small.rows.some((r) => r.x === 'Other'))
    // folding must not change the grand total
    const sum = (r: { y: number | null }[]): number => r.reduce((s, x) => s + (x.y ?? 0), 0)
    assert.ok(Math.abs(sum(small.rows) - sum(all.rows)) < 1e-6)
    assert.ok(Math.abs(sum(all.rows) - total) < 1e-6)
  }

  // waterfall ranks by magnitude, so the biggest decrease survives the cut; funnel ranks by value
  const w = await db.chart({ ...base, chart: 'waterfall', x: 'product', limit: 2 } as never)
  const mags = (await db.chart({ ...base, chart: 'waterfall', x: 'product' } as never)).rows.map((r) => Math.abs(r.y ?? 0)).sort((a, b) => b - a)
  assert.deepEqual(w.rows.filter((r) => r.x !== 'Other').map((r) => Math.abs(r.y ?? 0)).sort((a, b) => b - a), mags.slice(0, 2))

  // dates stay in time order
  const t = await db.chart({ ...base, chart: 'waterfall', x: 'order_date', timeBin: 'quarter' } as never)
  const xs = t.rows.map((r) => String(r.x))
  assert.deepEqual(xs, [...xs].sort())
  assert.ok(xs.length > 1)

  await assert.rejects(db.chart({ ...base, chart: 'funnel', x: undefined } as never), /needs an X field/)
})

console.log(`${n} tests passed`)
process.exit(0)
