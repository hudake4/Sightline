import { describe, expect, it } from 'vitest'
import type { ChartResult, ChartRow, ChartSpec, ColumnInfo, DatasetInfo } from '../../../shared/types.ts'
import { dictionariesFor, hasForecastRows, resultTableData, withForecastRows } from './resultTable.ts'

const spec = (patch: Partial<ChartSpec>): ChartSpec => ({ datasetId: 'd', chart: 'bar', timeBin: 'none', agg: 'sum', filters: [], limit: 30, ...patch })
const result = (rows: ChartRow[]): ChartResult => ({ rows, truncated: false, matched: rows.length })
const col = (name: string, kind: ColumnInfo['kind'] = 'text', labels?: string[]): ColumnInfo => ({
  name,
  type: kind,
  kind,
  ...(labels ? { coded: { source: name, labels } } : {})
})
const dataset = (...columns: ColumnInfo[]): DatasetInfo => ({ id: 'd', name: 'd.csv', path: 'd.csv', rowCount: 10, columns })

describe('dictionariesFor', () => {
  const ds = dataset(col('Region'), col('Size #', 'numeric', ['Small', 'Large']), col('Grade #', 'numeric', ['C', 'B', 'A']), col('Price', 'numeric'))

  it('is empty for plain fields', () => {
    expect(dictionariesFor(spec({ x: 'Region', y: 'Price' }), ds)).toEqual({
      xCoded: false,
      colorLabels: undefined,
      xAxisLabels: undefined,
      yAxisLabels: undefined
    })
  })

  it('marks a coded X of an aggregated chart (the server already returned its labels)', () => {
    expect(dictionariesFor(spec({ x: 'Size #', y: 'Price' }), ds).xCoded).toBe(true)
    expect(dictionariesFor(spec({ chart: 'histogram', x: 'Size #' }), ds).xCoded).toBe(false)
    expect(dictionariesFor(spec({ chart: 'scatter', x: 'Size #', y: 'Price' }), ds).xCoded).toBe(false)
  })

  it('names the series of a coded color field', () => {
    expect(dictionariesFor(spec({ x: 'Region', color: 'Grade #' }), ds).colorLabels).toEqual(['C', 'B', 'A'])
  })

  it('names code values on a scatter axis, and on the Y axis only when Y is a measure of a code', () => {
    const sc = dictionariesFor(spec({ chart: 'scatter', x: 'Size #', y: 'Grade #' }), ds)
    expect(sc.xAxisLabels).toEqual(['Small', 'Large'])
    expect(sc.yAxisLabels).toEqual(['C', 'B', 'A'])
    expect(dictionariesFor(spec({ x: 'Region', y: 'Grade #', agg: 'avg' }), ds).yAxisLabels).toEqual(['C', 'B', 'A'])
    // A sum or count of a code is not a code value any more.
    expect(dictionariesFor(spec({ x: 'Region', y: 'Grade #', agg: 'sum' }), ds).yAxisLabels).toBeUndefined()
    // Pie charts have no value axis to name.
    expect(dictionariesFor(spec({ chart: 'pie', x: 'Region', y: 'Grade #', agg: 'avg' }), ds).yAxisLabels).toBeUndefined()
  })

  it('gives an extended chart only the color dictionary', () => {
    expect(dictionariesFor(spec({ chart: 'sankey', color: 'Grade #', x: 'Size #' }), ds)).toEqual({ colorLabels: ['C', 'B', 'A'] })
  })
})

describe('resultTableData: bar, line and other aggregated charts', () => {
  it('has the X field and the measure as columns, in row order', () => {
    const t = resultTableData(spec({ x: 'Region', y: 'Sales' }), result([{ x: 'West', y: 5 }, { x: 'East', y: 9 }]), {})
    expect(t.columns).toEqual([{ label: 'Region' }, { label: 'Sum of Sales', numeric: true }])
    expect(t.rows).toEqual([['West', 5], ['East', 9]])
  })

  it('labels a record count and an unset X', () => {
    const t = resultTableData(spec({}), result([{ x: null, y: 3 }]), {})
    expect(t.columns.map((c) => c.label)).toEqual(['All', 'Count of records'])
    expect(t.rows).toEqual([['(null)', 3]])
  })

  it('adds a color column only when some row has a color', () => {
    const rows: ChartRow[] = [{ x: 'West', c: 'A', y: 1 }, { x: 'West', c: null, y: 2 }]
    const t = resultTableData(spec({ x: 'Region', y: 'Sales', color: 'Segment' }), result(rows), {})
    expect(t.columns.map((c) => c.label)).toEqual(['Region', 'Segment', 'Sum of Sales'])
    expect(t.rows).toEqual([['West', 'A', 1], ['West', null, 2]])
    expect(resultTableData(spec({ x: 'Region', y: 'Sales' }), result([{ x: 'West', y: 1 }]), {}).columns).toHaveLength(2)
  })

  it('keeps null measures null and does not drop rows', () => {
    const t = resultTableData(spec({ x: 'Region', y: 'Sales' }), result([{ x: 'West', y: null }, { x: 'East', y: 0 }]), {})
    expect(t.rows).toEqual([['West', null], ['East', 0]])
  })

  it('names a code on a numeric Y by its label', () => {
    const t = resultTableData(spec({ chart: 'line', x: 'Month', y: 'Grade #', agg: 'avg' }), result([{ x: '2024-01', y: 2 }, { x: '2024-02', y: 1.7 }, { x: '2024-03', y: 9 }]), {
      yAxisLabels: ['Low', 'Medium', 'High']
    })
    expect(t.rows).toEqual([['2024-01', 'Medium'], ['2024-02', '1.7 (≈ Medium)'], ['2024-03', 9]])
  })
})

describe('resultTableData: distribution and point charts', () => {
  it('histogram lists both bin edges and the row count', () => {
    const t = resultTableData(spec({ chart: 'histogram', x: 'Price' }), result([{ x: 0, x2: 10, y: 4 }, { x: 10, x2: 20, y: 7 }]), {})
    expect(t.columns).toEqual([{ label: 'Price (from)' }, { label: 'Price (to)' }, { label: 'Rows', numeric: true }])
    expect(t.rows).toEqual([[0, 10, 4], [10, 20, 7]])
  })

  it('scatter uses the Y field name and names coded numbers on both axes', () => {
    const t = resultTableData(spec({ chart: 'scatter', x: 'Size #', y: 'Grade #' }), result([{ x: 1, y: 2 }, { x: 2, y: 3 }]), {
      xAxisLabels: ['Small', 'Large'],
      yAxisLabels: ['C', 'B', 'A']
    })
    expect(t.columns.map((c) => c.label)).toEqual(['Size #', 'Grade #'])
    expect(t.rows).toEqual([['Small', 'B'], ['Large', 'A']])
  })

  it('bubble adds the size column', () => {
    const t = resultTableData(spec({ chart: 'bubble', x: 'Cost', y: 'Price', size: 'Qty' }), result([{ x: 1, y: 2, s: 30 }]), {})
    expect(t.columns.map((c) => c.label)).toEqual(['Cost', 'Price', 'Qty'])
    expect(t.rows).toEqual([[1, 2, 30]])
  })

  it('density calls the measure Density', () => {
    const t = resultTableData(spec({ chart: 'density', x: 'Price' }), result([{ x: 5, y: 0.1 }]), {})
    expect(t.columns.map((c) => c.label)).toEqual(['Price', 'Density'])
  })

  it('has one column per cell in every row (the Table view relies on it)', () => {
    const cases: [ChartSpec, ChartRow[]][] = [
      [spec({ x: 'A', y: 'B', color: 'C' }), [{ x: 'a', c: 'k', y: 1 }]],
      [spec({ chart: 'histogram', x: 'A' }), [{ x: 0, x2: 1, y: 1 }]],
      [spec({ chart: 'bubble', x: 'A', y: 'B', size: 'C' }), [{ x: 0, y: 1, s: 2 }]],
      [spec({ chart: 'pie', x: 'A', y: 'B' }), [{ x: 'a', y: 1 }]]
    ]
    for (const [s, rows] of cases) {
      const t = resultTableData(s, result(rows), {})
      for (const r of t.rows) expect(r).toHaveLength(t.columns.length)
    }
  })

  it('an empty result still has headings and no rows', () => {
    const t = resultTableData(spec({ x: 'Region', y: 'Sales' }), result([]), {})
    expect(t.columns).toHaveLength(2)
    expect(t.rows).toEqual([])
  })
})

describe('resultTableData: extended charts', () => {
  it('sankey lists the path levels by their field names, then the measure', () => {
    const rows: ChartRow[] = [{ x: null, y: 5, path: ['West', 'Online'] }, { x: null, y: 2, path: ['East', 'Store'] }]
    const t = resultTableData(spec({ chart: 'sankey', wells: { levels: ['Region', 'Channel'] } }), result(rows), {})
    expect(t.columns.map((c) => c.label)).toEqual(['Region', 'Channel', 'Count of records'])
    expect(t.rows).toEqual([['West', 'Online', 5], ['East', 'Store', 2]])
  })
})

describe('forecast rows (#67)', () => {
  const DAY = 86_400_000
  const t0 = Date.UTC(2025, 0, 1)
  const band = (c?: string) => ({
    ...(c === undefined ? {} : { c }),
    n: 12,
    filled: 0,
    alpha: 0.5,
    beta: 0.1,
    level: 0.95,
    anchor: { x: t0, y: 10 },
    points: [1, 2].map((h) => ({ x: t0 + h * DAY, y: 10 + h, lo: 9 + h, hi: 11 + h }))
  })
  const line = spec({ chart: 'line', x: 'Day', y: 'Sales', forecast: true })
  const real: ChartRow[] = [{ x: '2024-12-31', y: 9 }, { x: '2025-01-01', y: 10 }]
  const withBands = (bands: ReturnType<typeof band>[]): ChartResult => ({ ...result(real), forecast: { bands, refused: [] } })

  it('never puts the forecast in the table of real data', () => {
    const t = resultTableData(line, withBands([band()]), {})
    expect(t.rows).toEqual([['2024-12-31', 9], ['2025-01-01', 10]])
    expect(t.columns).toHaveLength(2)
  })

  it('adds the estimates only on request, each marked Forecast with its interval, after the real rows marked Actual', () => {
    const res = withBands([band()])
    const t = withForecastRows(resultTableData(line, res, {}), line, res)
    expect(t.columns.map((c) => c.label)).toEqual(['Day', 'Sum of Sales', 'Kind', 'Forecast lower (95%)', 'Forecast upper (95%)'])
    expect(t.rows).toEqual([
      ['2024-12-31', 9, 'Actual', null, null],
      ['2025-01-01', 10, 'Actual', null, null],
      ['2025-01-02', 11, 'Forecast', 10, 12],
      ['2025-01-03', 12, 'Forecast', 11, 13]
    ])
    for (const r of t.rows) expect(r).toHaveLength(t.columns.length)
  })

  it('names the series of a split chart in the forecast rows', () => {
    const split = spec({ chart: 'line', x: 'Day', y: 'Sales', color: 'Region', forecast: true })
    const res: ChartResult = { ...result([{ x: '2025-01-01', c: 'West', y: 10 }]), forecast: { bands: [band('West')], refused: [] } }
    const t = withForecastRows(resultTableData(split, res, {}), split, res)
    expect(t.columns.map((c) => c.label)).toEqual(['Day', 'Region', 'Sum of Sales', 'Kind', 'Forecast lower (95%)', 'Forecast upper (95%)'])
    expect(t.rows[1]).toEqual(['2025-01-02', 'West', 11, 'Forecast', 10, 12])
    for (const r of t.rows) expect(r).toHaveLength(t.columns.length)
  })

  it('offers nothing when there is no forecast to add, or the spec does not ask for one', () => {
    const none: ChartResult = { ...result(real), forecast: { bands: [], refused: [{ reason: 'too short' }] } }
    expect(hasForecastRows(line, none)).toBe(false)
    expect(hasForecastRows(line, null)).toBe(false)
    expect(hasForecastRows({ ...line, forecast: undefined }, withBands([band()]))).toBe(false)
    expect(hasForecastRows({ ...line, chart: 'bar' }, withBands([band()]))).toBe(false)
    const table = resultTableData(line, none, {})
    expect(withForecastRows(table, line, none)).toBe(table)
  })
})
