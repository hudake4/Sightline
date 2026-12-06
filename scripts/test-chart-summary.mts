// The text alternative of a chart (issue #47): chart kind, fields and a one-line reading, from the Table view's data.
// node --experimental-strip-types scripts/test-chart-summary.mts
import assert from 'node:assert/strict'
import { register } from 'node:module'
import type { ChartResult, ChartRow, ChartSpec } from '../src/shared/types.ts'

// Some sources import each other without extensions (bundler style); teach plain node to find the .ts files.
register(
  'data:text/javascript,' +
    encodeURIComponent(`export async function resolve(s, c, next) {
      try { return await next(s, c) } catch (e) { if (s.startsWith('.')) return next(s + '.ts', c); throw e }
    }`)
)
const { chartAltText, chartFields, chartTypeLabel, summarizeTable } = await import('../src/renderer/src/lib/chartSummary.ts')
const { resultTableData } = await import('../src/renderer/src/lib/resultTable.ts')
const { EXTENDED_CHART_TYPES } = await import('../src/shared/charts/index.ts')

let n = 0
const test = (name: string, fn: () => void): void => {
  fn()
  n++
  console.log('ok  ', name)
}

const spec = (patch: Partial<ChartSpec>): ChartSpec => ({ datasetId: 'd', chart: 'bar', timeBin: 'none', agg: 'sum', filters: [], limit: 50, ...patch })
const result = (rows: ChartRow[], truncated = false): ChartResult => ({ rows, truncated, matched: rows.length })
const alt = (s: ChartSpec, r: ChartResult): string => chartAltText(s, resultTableData(s, r, {}), { result: r })
const table = (s: ChartSpec, r: ChartResult): string => summarizeTable(s, resultTableData(s, r, {}), r)

test('chart kind names every chart type, legacy and extended', () => {
  assert.equal(chartTypeLabel({ chart: 'bar' }), 'bar')
  assert.equal(chartTypeLabel({ chart: 'calendar' }), 'calendar heatmap')
  assert.equal(chartTypeLabel({ chart: 'sankey' }), 'sankey')
  for (const t of EXTENDED_CHART_TYPES) assert.ok(chartTypeLabel({ chart: t }).length > 0, t)
})

test('fields: X, Y, color, size, then the multi-field wells, each once', () => {
  assert.deepEqual(chartFields(spec({ x: 'Region', y: 'Sales', color: 'Region' })), ['Region', 'Sales'])
  assert.deepEqual(chartFields(spec({ chart: 'sankey', wells: { steps: ['A', 'B', 'C'] }, y: 'Amt' })), ['Amt', 'A', 'B', 'C'])
  assert.deepEqual(chartFields(spec({})), [])
})

test('bar: count of categories, highest and lowest', () => {
  const s = spec({ x: 'Region', y: 'Sales' })
  const text = alt(s, result([{ x: 'East', y: 1200.5 }, { x: 'West', y: 30 }, { x: 'North', y: 700 }]))
  assert.equal(
    text,
    'Sum of Sales by Region (bar chart). Fields: Region, Sales. 3 categories; highest East (1,200.5), lowest West (30).'
  )
})

test('a single mark and a null measure are described without inventing a range', () => {
  const s = spec({ x: 'Region', y: 'Sales' })
  assert.equal(table(s, result([{ x: 'East', y: 5 }])), '1 category: East (5).')
  assert.equal(table(s, result([{ x: 'East', y: null }, { x: 'West', y: null }])), '2 categories.')
})

test('numeric labels stay labels in a bar chart (by year)', () => {
  const s = spec({ x: 'Year', y: 'Sales' })
  assert.equal(table(s, result([{ x: 2020, y: 10 }, { x: 2021, y: 40 }])), '2 categories; highest 2021 (40), lowest 2020 (10).')
})

test('line: also says where it starts and ends; split series keep their name', () => {
  const s = spec({ chart: 'line', x: 'Month', y: 'Sales', color: 'Region' })
  const text = table(s, result([{ x: '2024-01', c: 'East', y: 5 }, { x: '2024-02', c: 'East', y: 9 }, { x: '2024-03', c: 'East', y: 2 }]))
  assert.equal(text, '3 points; highest 2024-02, East (9), lowest 2024-03, East (2). From 2024-01, East (5) to 2024-03, East (2).')
})

test('truncated results say so', () => {
  const s = spec({ x: 'Region', y: 'Sales' })
  assert.match(table(s, result([{ x: 'A', y: 2 }, { x: 'Other', y: 1 }], true)), /grouped or points sampled\.$/)
})

test('empty result', () => {
  const s = spec({ x: 'Region', y: 'Sales' })
  assert.equal(table(s, result([])), 'No rows match the current filters.')
  assert.equal(alt(s, result([])), 'Sum of Sales by Region (bar chart). Fields: Region, Sales. No rows match the current filters.')
})

test('scatter: the range of each axis', () => {
  const s = spec({ chart: 'scatter', x: 'Height', y: 'Weight' })
  assert.equal(
    table(s, result([{ x: 150, y: 50 }, { x: 190, y: 90.5 }, { x: 170, y: 70 }])),
    '3 points; Height from 150 to 190; Weight from 50 to 90.5.'
  )
})

test('histogram: where the rows pile up', () => {
  const s = spec({ chart: 'histogram', x: 'Age' })
  const text = table(s, result([{ x: 0, x2: 10, y: 4 }, { x: 10, x2: 20, y: 30 }, { x: 20, x2: 30, y: 2 }]))
  assert.equal(text, '3 bins from 0 to 30; the tallest bin holds 30 rows, between 10 and 20.')
})

test('density: where the curve peaks', () => {
  const s = spec({ chart: 'density', x: 'Age' })
  const text = table(s, result([{ x: 20, y: 0.01 }, { x: 30, y: 0.04 }, { x: 40, y: 0.02 }]))
  assert.equal(text, '3 points from 20 to 40; it peaks near 30.')
})

test('kpi: the headline number', () => {
  const s = spec({ chart: 'kpi', y: 'Sales' })
  assert.equal(table(s, result([{ x: 'All', y: 1234.5 }])), 'Sum of Sales 1,234.5.')
})

test('every ready extended chart type gets a sentence from its own table, without throwing', () => {
  const rows: ChartRow[] = [
    { x: 'a', y: 3, path: ['p', 'q'], v: [1, 2, 3, 4] },
    { x: 'b', y: 9, path: ['p', 'r'], v: [4, 3, 2, 1] }
  ]
  for (const t of EXTENDED_CHART_TYPES) {
    const s = spec({ chart: t, x: 'X', y: 'Y' })
    const text = alt(s, result(rows))
    assert.ok(text.includes(`(${chartTypeLabel(s)} chart)`), `${t}: ${text}`)
    assert.ok(/\.$/.test(text) && !text.includes('undefined') && !text.includes('NaN'), `${t}: ${text}`)
  }
})

test('sankey: flows are named by their path', () => {
  const s = spec({ chart: 'sankey', wells: { steps: ['From', 'To'] }, y: 'Amt' })
  const text = table(s, result([{ x: null, y: 5, path: ['A', 'B'] }, { x: null, y: 8, path: ['A', 'C'] }]))
  assert.match(text, /^2 flows; highest A, C \(8\), lowest A, B \(5\)\.$/)
})

console.log(`\n${n} chart-summary tests passed.`)
