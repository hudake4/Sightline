// Structure of the ECharts options built for each legacy chart type. Deliberately does not pin the ORDER of bar
// categories: that is decided by the chart sort (issue #48) and is covered where the sort is implemented.
import { describe, expect, it } from 'vitest'
import type { ChartResult, ChartRow, ChartSpec, ChartType } from '../../../shared/types.ts'
import { buildOption } from './chartOption.ts'
import type { ChartContext } from './chartKit.ts'
import { CHROME } from './theme.ts'

const spec = (patch: Partial<ChartSpec>): ChartSpec => ({ datasetId: 'd', chart: 'bar', timeBin: 'none', agg: 'sum', filters: [], limit: 30, ...patch })
const result = (rows: ChartRow[]): ChartResult => ({ rows, truncated: false, matched: rows.length })
const light: ChartContext = { dark: false, xKind: 'text' }
const dark: ChartContext = { dark: true, xKind: 'text' }

type Series = { type: string; name: string; data: unknown[]; stack?: string; [k: string]: unknown }
type Axis = { type: string; data?: string[]; name?: string; inverse?: boolean; [k: string]: unknown }
const seriesOf = (o: object): Series[] => (o as { series: Series[] }).series
const axis = (o: object, which: 'xAxis' | 'yAxis'): Axis => (o as Record<string, Axis>)[which]
const textOf = (o: object): string => JSON.stringify(o, (_k, v) => (typeof v === 'function' ? undefined : v))
const categories = (o: object): string[] => {
  const a = [axis(o, 'xAxis'), axis(o, 'yAxis')].find((x) => x?.type === 'category')
  return a?.data ?? []
}

const regionRows: ChartRow[] = [
  { x: 'West', y: 30 },
  { x: 'East', y: 10 },
  { x: 'North', y: 20 }
]

describe('bar', () => {
  const s = spec({ x: 'Region', y: 'Sales' })

  it('draws one bar series with a category axis holding every category exactly once', () => {
    const o = buildOption(s, result(regionRows), light)
    const series = seriesOf(o)
    expect(series).toHaveLength(1)
    expect(series[0].type).toBe('bar')
    expect(series[0].name).toBe('Sum of Sales')
    expect([...categories(o)].sort()).toEqual(['East', 'North', 'West'])
    expect(axis(o, 'xAxis').type).toBe('category')
    expect(axis(o, 'yAxis').type).toBe('value')
  })

  it('keeps each value with its own category, whatever order the categories are drawn in', () => {
    const o = buildOption(s, result(regionRows), light)
    const cats = categories(o)
    const data = seriesOf(o)[0].data
    expect(data).toHaveLength(cats.length)
    const byCat = Object.fromEntries(cats.map((c, i) => [c, data[i]]))
    expect(byCat).toEqual({ West: 30, East: 10, North: 20 })
  })

  it('switches to horizontal bars for many categories, with the value axis along the bottom', () => {
    const many = Array.from({ length: 12 }, (_, i) => ({ x: `Cat ${i}`, y: i + 1 }))
    const o = buildOption(s, result(many), light)
    expect(axis(o, 'yAxis').type).toBe('category')
    expect(axis(o, 'xAxis').type).toBe('value')
    expect(categories(o)).toHaveLength(12)
  })

  it('splits by color into one series per value and stacks additive measures', () => {
    const rows: ChartRow[] = [
      { x: 'West', c: 'A', y: 1 },
      { x: 'West', c: 'B', y: 2 },
      { x: 'East', c: 'A', y: 3 }
    ]
    const stacked = seriesOf(buildOption(spec({ x: 'Region', y: 'Sales', color: 'Seg' }), result(rows), light))
    expect(stacked.map((x) => x.name)).toEqual(['A', 'B'])
    expect(stacked.every((x) => x.stack === 's')).toBe(true)
    // A series with no row for a category has a gap, not a zero.
    const cats = categories(buildOption(spec({ x: 'Region', y: 'Sales', color: 'Seg' }), result(rows), light))
    const b = stacked[1].data
    expect(b[cats.indexOf('East')]).toBeNull()
    expect(b[cats.indexOf('West')]).toBe(2)
    // An average is not stacked.
    const avg = seriesOf(buildOption(spec({ x: 'Region', y: 'Sales', color: 'Seg', agg: 'avg' }), result(rows), light))
    expect(avg.every((x) => x.stack === undefined)).toBe(true)
  })

  it('shows a legend only when there are two or more series', () => {
    expect((buildOption(s, result(regionRows), light) as { legend: { show?: boolean } }).legend.show).toBe(false)
    const two = buildOption(spec({ x: 'Region', y: 'Sales', color: 'Seg' }), result([{ x: 'West', c: 'A', y: 1 }, { x: 'West', c: 'B', y: 2 }]), light)
    expect((two as { legend: { show?: boolean } }).legend.show).toBeUndefined()
  })

  it('names the unnamed series after the measure and the "Other" group last', () => {
    const rows: ChartRow[] = [{ x: 'a', c: 'Other', y: 1 }, { x: 'a', c: 'Zed', y: 1 }, { x: 'a', c: 'Alpha', y: 1 }]
    expect(seriesOf(buildOption(spec({ x: 'R', y: 'S', color: 'C' }), result(rows), light)).map((x) => x.name)).toEqual(['Alpha', 'Zed', 'Other'])
    expect(seriesOf(buildOption(spec({ x: 'R' }), result([{ x: 'a', y: 1 }]), light))[0].name).toBe('Count of records')
  })

  it('labels a null category "(null)"', () => {
    const o = buildOption(s, result([{ x: null, y: 4 }, { x: 'East', y: 1 }]), light)
    expect(categories(o)).toContain('(null)')
  })

  it('builds an empty bar chart for no rows without throwing', () => {
    const o = buildOption(s, result([]), light)
    expect(seriesOf(o)).toHaveLength(0)
    expect(categories(o)).toEqual([])
  })

})

describe('theming', () => {
  it('uses the dark or light chrome and palette for the same data', () => {
    const l = buildOption(spec({ x: 'Region', y: 'Sales' }), result(regionRows), light) as { tooltip: { backgroundColor: string }; color: string[] }
    const d = buildOption(spec({ x: 'Region', y: 'Sales' }), result(regionRows), dark) as { tooltip: { backgroundColor: string }; color: string[] }
    expect(l.tooltip.backgroundColor).toBe(CHROME.light.surface)
    expect(d.tooltip.backgroundColor).toBe(CHROME.dark.surface)
    expect(l.tooltip.backgroundColor).not.toBe(d.tooltip.backgroundColor)
    expect(l.color.length).toBeGreaterThan(1)
  })
})

describe('line and area', () => {
  const rows: ChartRow[] = [
    { x: '2024-01', y: 1 },
    { x: '2024-02', y: 4 },
    { x: '2024-03', y: 2 }
  ]

  it('draws a line series in the order of the rows', () => {
    const o = buildOption(spec({ chart: 'line', x: 'Month', y: 'Sales' }), result(rows), { ...light, xKind: 'text' })
    const [line] = seriesOf(o)
    expect(line.type).toBe('line')
    expect(categories(o)).toEqual(['2024-01', '2024-02', '2024-03'])
    expect(line.data).toEqual([1, 4, 2])
    expect(line.areaStyle).toBeUndefined()
  })

  it('adds an area fill for area charts and uses a time axis for dates', () => {
    const o = buildOption(spec({ chart: 'area', x: 'Date', y: 'Sales' }), result(rows), { ...light, xKind: 'temporal' })
    expect(seriesOf(o)[0].areaStyle).toBeTruthy()
    expect(axis(o, 'xAxis').type).toBe('time')
    expect(seriesOf(o)[0].data).toEqual([['2024-01', 1], ['2024-02', 4], ['2024-03', 2]])
  })

  it('shows markers only while there are few points', () => {
    const few = seriesOf(buildOption(spec({ chart: 'line', x: 'N', y: 'Y' }), result(rows), { ...light, xKind: 'numeric' }))[0]
    const manyRows = Array.from({ length: 100 }, (_, i) => ({ x: i, y: i }))
    const many = seriesOf(buildOption(spec({ chart: 'line', x: 'N', y: 'Y' }), result(manyRows), { ...light, xKind: 'numeric' }))[0]
    expect(few.showSymbol).toBe(true)
    expect(many.showSymbol).toBe(false)
  })
})

describe('scatter, bubble, density', () => {
  it('scatter plots [x, y] pairs on two value axes', () => {
    const o = buildOption(spec({ chart: 'scatter', x: 'Cost', y: 'Price' }), result([{ x: 1, y: 2 }, { x: 3, y: 4 }]), { ...light, xKind: 'numeric' })
    expect(seriesOf(o)[0].type).toBe('scatter')
    expect(seriesOf(o)[0].data).toEqual([[1, 2], [3, 4]])
    expect(axis(o, 'xAxis').name).toBe('Cost')
    expect(axis(o, 'yAxis').name).toBe('Price')
  })

  it('bubble carries the size as a third value and draws the biggest first', () => {
    const o = buildOption(spec({ chart: 'bubble', x: 'Cost', y: 'Price', size: 'Qty' }), result([{ x: 1, y: 2, s: 5 }, { x: 3, y: 4, s: 50 }, { x: 5, y: 6, s: 20 }]), { ...light, xKind: 'numeric' })
    expect(seriesOf(o)[0].data).toEqual([[3, 4, 50], [5, 6, 20], [1, 2, 5]])
    expect(textOf(o)).toContain('Size: Qty')
  })

  it('bubble with no rows has no size note', () => {
    const o = buildOption(spec({ chart: 'bubble', x: 'a', y: 'b', size: 'c' }), result([]), light)
    expect((o as { graphic?: unknown }).graphic).toBeUndefined()
  })

  it('density draws a smoothed filled line named after the field', () => {
    const [s] = seriesOf(buildOption(spec({ chart: 'density', x: 'Price' }), result([{ x: 1, y: 0.1 }, { x: 2, y: 0.3 }]), { ...light, xKind: 'numeric' }))
    expect(s).toMatchObject({ type: 'line', name: 'Price', smooth: true })
    expect(s.data).toEqual([[1, 0.1], [2, 0.3]])
  })
})

describe('histogram', () => {
  it('has one bar per bin, bins ascending by lower edge, labelled with the lower edge', () => {
    const rows: ChartRow[] = [{ x: 10, x2: 20, y: 7 }, { x: 0, x2: 10, y: 4 }]
    const o = buildOption(spec({ chart: 'histogram', x: 'Price' }), result(rows), { ...light, xKind: 'numeric' })
    expect(categories(o)).toEqual(['0', '10'])
    expect(seriesOf(o)[0].data).toEqual([4, 7])
    expect(axis(o, 'xAxis').name).toBe('Price')
    expect(axis(o, 'yAxis').name).toBe('Rows')
  })
})

describe('pie', () => {
  it('sorts slices largest first, drops non-positive values and groups the tail into Other', () => {
    const rows: ChartRow[] = Array.from({ length: 10 }, (_, i) => ({ x: `S${i}`, y: i + 1 }))
    rows.push({ x: 'Zero', y: 0 }, { x: 'Neg', y: -5 }, { x: 'Null', y: null })
    const [s] = seriesOf(buildOption(spec({ chart: 'pie', x: 'S', y: 'V' }), result(rows), light))
    const data = s.data as { name: string; value: number }[]
    expect(s.type).toBe('pie')
    expect(data).toHaveLength(8)
    expect(data.slice(0, 7).map((d) => d.value)).toEqual([10, 9, 8, 7, 6, 5, 4])
    expect(data[7]).toMatchObject({ name: 'Other', value: 3 + 2 + 1 })
    expect(data.map((d) => d.name)).not.toContain('Zero')
  })

  it('has no Other slice when there are seven or fewer', () => {
    const [s] = seriesOf(buildOption(spec({ chart: 'pie', x: 'S', y: 'V' }), result(regionRows), light))
    expect((s.data as { name: string }[]).map((d) => d.name)).toEqual(['West', 'North', 'East'])
  })
})

describe('waterfall and funnel', () => {
  it('waterfall adds a total step and per-kind series', () => {
    const o = buildOption(spec({ chart: 'waterfall', x: 'Item', y: 'Amt' }), result([{ x: 'Sales', y: 100 }, { x: 'Costs', y: -40 }]), light)
    expect(categories(o)).toContain('Total')
    expect(categories(o)).toHaveLength(3)
    const names = seriesOf(o).map((s) => s.name)
    expect(names).toContain('Increase')
    expect(names).toContain('Decrease')
    expect(names).toContain('Total')
  })

  it('funnel has a single funnel series of named stages', () => {
    const o = buildOption(spec({ chart: 'funnel', x: 'Stage', y: 'Users' }), result([{ x: 'Visit', y: 100 }, { x: 'Signup', y: 40 }, { x: 'Pay', y: 10 }]), light)
    const [s] = seriesOf(o)
    expect(s.type).toBe('funnel')
    const names = (s.data as { name: string; value: number }[]).map((d) => d.name)
    expect([...names].sort()).toEqual(['Pay', 'Signup', 'Visit'])
  })
})

describe('heatmap and calendar', () => {
  it('heatmap places every row at an x and y category index', () => {
    const rows: ChartRow[] = [
      { x: 'Mon', c: 'AM', y: 1 },
      { x: 'Mon', c: 'PM', y: 2 },
      { x: 'Tue', c: 'AM', y: 3 }
    ]
    const o = buildOption(spec({ chart: 'heatmap', x: 'Day', y: 'V', color: 'Part' }), result(rows), light)
    const xs = axis(o, 'xAxis').data as string[]
    const ys = axis(o, 'yAxis').data as string[]
    expect([...xs].sort()).toEqual(['Mon', 'Tue'])
    expect([...ys].sort()).toEqual(['AM', 'PM'])
    const cells = seriesOf(o)[0].data as [number, number, number][]
    expect(cells.map(([xi, yi, v]) => [xs[xi], ys[yi], v])).toEqual([['Mon', 'AM', 1], ['Mon', 'PM', 2], ['Tue', 'AM', 3]])
  })

  it('calendar draws one calendar and one heatmap series per year', () => {
    const rows: ChartRow[] = [
      { x: '2023-12-31', y: 5 },
      { x: '2024-01-01', y: 2 },
      { x: '2024-06-15', y: 9 },
      { x: '2024-07-01', y: null }
    ]
    const o = buildOption(spec({ chart: 'calendar', x: 'Date', y: 'V' }), result(rows), { ...light, xKind: 'temporal' })
    expect((o as { calendar: unknown[] }).calendar).toHaveLength(2)
    const series = seriesOf(o)
    expect(series).toHaveLength(2)
    expect(series[0].data).toEqual([['2023-12-31', 5]])
    expect(series[1].data).toEqual([['2024-01-01', 2], ['2024-06-15', 9]])
  })
})

describe('trend and reference lines (#57)', () => {
  type Mark = { data: Record<string, number>[] }
  const marks = (o: object): Mark[] => seriesOf(o).flatMap((s) => (s.markLine ? [s.markLine as Mark] : []))
  const levelsOf = (o: object): number[] => marks(o).flatMap((m) => m.data.map((d) => d.yAxis ?? d.xAxis))
  const points = Array.from({ length: 5 }, (_, i) => ({ x: i, y: 2 * i + 1 }))
  const trend = [{ n: 5, slope: 2, intercept: 1, r2: 0.5, x0: 0, y0: 1, x1: 4, y1: 9 }]
  const scatter = spec({ chart: 'scatter', x: 'X', y: 'Y' })
  const numeric: ChartContext = { dark: false, xKind: 'numeric' }

  it('adds nothing when the spec asks for nothing, whatever the result holds', () => {
    const res = { ...result(points), trend, reference: { average: 5 } }
    expect(seriesOf(buildOption(scatter, res, numeric))).toHaveLength(1)
    expect(seriesOf(buildOption(scatter, result(points), numeric))).toHaveLength(1)
  })

  it('draws the trend as a dashed line between its two ends, named with its R², and lists it in the legend', () => {
    const o = buildOption({ ...scatter, trend: true }, { ...result(points), trend }, numeric) as Record<string, unknown>
    const series = seriesOf(o)
    expect(series).toHaveLength(2)
    expect(series[1]).toMatchObject({ type: 'line', name: 'Trend · R² 0.50', data: [[0, 1], [4, 9]], silent: true })
    expect((series[1].lineStyle as { type: string }).type).toBe('dashed')
    const legend = o.legend as { show?: boolean; data: string[] }
    expect(legend.show).not.toBe(false)
    expect(legend.data).toEqual(['Y', 'Trend · R² 0.50'])
    expect((o.grid as { top: number }).top).toBeGreaterThanOrEqual(36)
  })

  it('draws a trend per series in that series\' color', () => {
    const rows = [{ x: 1, y: 1, c: 'A' }, { x: 2, y: 2, c: 'B' }]
    const fits = [{ ...trend[0], c: 'A' }, { ...trend[0], c: 'B' }]
    const o = buildOption({ ...scatter, color: 'G', trend: true }, { ...result(rows), trend: fits }, numeric)
    const series = seriesOf(o)
    expect(series.map((s) => s.name)).toEqual(['A', 'B', 'A trend · R² 0.50', 'B trend · R² 0.50'])
    expect((series[2].itemStyle as { color: string }).color).toBe((series[0].itemStyle as { color: string }).color)
    expect((series[3].itemStyle as { color: string }).color).toBe((series[1].itemStyle as { color: string }).color)
  })

  it('ignores a trend the chart cannot have: a bar chart, or a line chart over categories', () => {
    const res = { ...result(regionRows), trend }
    expect(seriesOf(buildOption(spec({ x: 'Region', y: 'Sales', trend: true }), res, light))).toHaveLength(1)
    expect(seriesOf(buildOption(spec({ chart: 'line', x: 'Region', y: 'Sales', trend: true }), res, light))).toHaveLength(1)
    expect(seriesOf(buildOption(spec({ chart: 'line', x: 'Day', y: 'Sales', trend: true }), res, { dark: false, xKind: 'temporal' }))).toHaveLength(2)
  })

  it('draws average, median and constant lines on one carrier series, labelled with their level', () => {
    const s = { ...scatter, refLines: [{ kind: 'average' as const }, { kind: 'median' as const }, { kind: 'constant' as const, value: 7 }] }
    const o = buildOption(s, { ...result(points), reference: { average: 5, median: 4 } }, numeric)
    expect(seriesOf(o)).toHaveLength(2)
    expect(levelsOf(o)).toEqual([5, 4, 7])
    expect(marks(o)[0].data.map((d) => (d.label as unknown as { formatter: string }).formatter)).toEqual(['Average 5', 'Median 4', 'Constant 7'])
  })

  it('leaves out a level the query could not work out, but still draws constants (they need no data)', () => {
    const s = { ...scatter, refLines: [{ kind: 'average' as const }, { kind: 'constant' as const, value: 3 }] }
    expect(levelsOf(buildOption(s, { ...result(points), reference: { average: null } }, numeric))).toEqual([3])
    expect(levelsOf(buildOption(s, result(points), numeric))).toEqual([3])
    expect(seriesOf(buildOption({ ...scatter, refLines: [{ kind: 'average' }] }, result(points), numeric))).toHaveLength(1)
  })

  it('puts the line on the value axis: Y normally, X for horizontal bars', () => {
    const s = spec({ x: 'Region', y: 'Sales', refLines: [{ kind: 'constant', value: 15 }] })
    const upright = buildOption(s, result(regionRows), light)
    expect(marks(upright)[0].data[0]).toHaveProperty('yAxis', 15)
    expect(seriesOf(upright)[1].type).toBe('bar')
    const many = Array.from({ length: 12 }, (_, i) => ({ x: `Cat ${i}`, y: i + 1 }))
    const sideways = buildOption(s, result(many), light)
    expect(axis(sideways, 'yAxis').type).toBe('category')
    expect(marks(sideways)[0].data[0]).toHaveProperty('xAxis', 15)
  })

  it('stretches the value axis to take in a line beyond the data, and only then', () => {
    const range = (a: Axis, key: 'min' | 'max', e: { min: number; max: number }): number | undefined => (a[key] as (e: { min: number; max: number }) => number | undefined)(e)
    const a = axis(buildOption(spec({ x: 'Region', y: 'Sales', refLines: [{ kind: 'constant', value: 100 }, { kind: 'constant', value: -20 }] }), result(regionRows), light), 'yAxis')
    expect(range(a, 'max', { min: 0, max: 30 })).toBeGreaterThan(100)
    expect(range(a, 'min', { min: 0, max: 30 })).toBeLessThan(-20)
    const inside = axis(buildOption(spec({ x: 'Region', y: 'Sales', refLines: [{ kind: 'constant', value: 15 }] }), result(regionRows), light), 'yAxis')
    expect(range(inside, 'max', { min: 0, max: 30 })).toBeUndefined()
    expect(range(inside, 'min', { min: 0, max: 30 })).toBeUndefined()
  })

  it('does not change what the chart type draws otherwise, in light and dark', () => {
    for (const ctx of [numeric, { ...numeric, dark: true }]) {
      const o = buildOption({ ...scatter, trend: true, refLines: [{ kind: 'average' }] }, { ...result(points), trend, reference: { average: 5 } }, ctx)
      expect(seriesOf(o)[0].type).toBe('scatter')
      expect(seriesOf(o)[0].data).toEqual(points.map((p) => [p.x, p.y]))
      expect(() => JSON.stringify(o, (_k, v) => (typeof v === 'function' ? undefined : v))).not.toThrow()
    }
  })
})
describe('forecast (#67)', () => {
  const DAY = 86_400_000
  const t0 = Date.UTC(2024, 0, 1)
  const rows = Array.from({ length: 10 }, (_, i) => ({ x: new Date(t0 + i * DAY).toISOString().slice(0, 10), y: 10 + i }))
  const band = (c?: string, y0 = 19) => ({
    ...(c === undefined ? {} : { c }),
    n: 10,
    filled: 0,
    alpha: 0.5,
    beta: 0.1,
    level: 0.95,
    anchor: { x: t0 + 9 * DAY, y: y0 },
    points: [1, 2, 3].map((h) => ({ x: t0 + (9 + h) * DAY, y: y0 + h, lo: y0 + h - h, hi: y0 + h + h }))
  })
  const line = spec({ chart: 'line', x: 'Day', y: 'Sales', agg: 'sum', forecast: true })
  const ctx: ChartContext = { dark: false, xKind: 'temporal' }
  const withForecast = (forecast: ChartResult['forecast']): ChartResult => ({ ...result(rows), forecast })

  it('adds nothing when the spec does not ask, whatever the result holds', () => {
    expect(seriesOf(buildOption({ ...line, forecast: undefined }, withForecast({ bands: [band()], refused: [] }), ctx))).toHaveLength(1)
  })

  it('draws a dashed line from the last real point and a shaded interval band, labelled as an estimate', () => {
    const o = buildOption(line, withForecast({ bands: [band()], refused: [] }), ctx) as Record<string, unknown>
    const series = seriesOf(o)
    // The real line, the two stacked series of the band, then the forecast line.
    expect(series.map((s) => s.name)).toEqual(['Sum of Sales', '', '', 'Forecast (estimate)'])
    const [lower, width, mid] = series.slice(1)
    expect(lower.data[0]).toEqual([t0 + 9 * DAY, 19])
    expect(lower.data.slice(1)).toEqual([[t0 + 10 * DAY, 19], [t0 + 11 * DAY, 19], [t0 + 12 * DAY, 19]])
    expect(width.data.slice(1)).toEqual([[t0 + 10 * DAY, 2], [t0 + 11 * DAY, 4], [t0 + 12 * DAY, 6]])
    expect(lower.stack).toBe(width.stack)
    expect(width.areaStyle).toBeDefined()
    expect(mid.data[0]).toEqual([t0 + 9 * DAY, 19])
    expect(mid.data[3]).toEqual([t0 + 12 * DAY, 22, 19, 25])
    expect((mid.lineStyle as { type: string }).type).toBe('dashed')
    // The legend names the forecast but not the helper series; the note says what the shading is.
    expect((o.legend as { data: string[] }).data).toEqual(['Sum of Sales', 'Forecast (estimate)'])
    expect(JSON.stringify(o.graphic)).toContain('Forecast is an estimate')
    expect(JSON.stringify(o.graphic)).toContain('95% interval')
  })

  it('keeps the forecast in the color of its series, and out of the axis tooltip', () => {
    const grouped = { ...result([{ x: rows[0].x, y: 1, c: 'A' }, { x: rows[0].x, y: 2, c: 'B' }]), forecast: { bands: [band('A'), band('B')], refused: [] } }
    const series = seriesOf(buildOption({ ...line, color: 'G' }, grouped, ctx))
    expect(series.map((s) => s.name).filter(Boolean)).toEqual(['A', 'B', 'A forecast (estimate)', 'B forecast (estimate)'])
    const colorOf = (s: Series): string => (s.itemStyle as { color: string }).color
    expect(colorOf(series.find((s) => s.name === 'A forecast (estimate)') as Series)).toBe(colorOf(series[0]))
    expect(colorOf(series.find((s) => s.name === 'B forecast (estimate)') as Series)).toBe(colorOf(series[1]))
    for (const s of series.slice(2)) expect(s.tooltip).toMatchObject({ trigger: 'item' })
  })

  it('says why a series was not forecast, in the chart itself', () => {
    const refused = withForecast({ bands: [], refused: [{ reason: 'it has 5 periods of data and at least 8 are needed' }] })
    const o = buildOption(line, refused, ctx) as Record<string, unknown>
    expect(seriesOf(o)).toHaveLength(1)
    expect(JSON.stringify(o.graphic)).toContain('No forecast: it has 5 periods of data and at least 8 are needed.')
    const mixed = withForecast({ bands: [band('A')], refused: [{ c: 'B', reason: 'too short' }, { c: 'C', reason: 'too short' }] })
    const text = JSON.stringify((buildOption({ ...line, color: 'G' }, mixed, ctx) as Record<string, unknown>).graphic)
    expect(text).toContain('No forecast for B, C: too short.')
    expect(text).toContain('Forecast is an estimate')
  })

  it('draws nothing for a chart type or X field a forecast does not apply to', () => {
    const res = withForecast({ bands: [band()], refused: [] })
    expect(seriesOf(buildOption({ ...line, chart: 'area' }, res, ctx))).toHaveLength(1)
    expect(seriesOf(buildOption({ ...line, x: 'Region' }, res, { dark: false, xKind: 'text' }))).toHaveLength(1)
  })

  it('combines with a trend line and reference lines, and survives dark mode and serialising', () => {
    const trend = [{ n: 10, slope: 1, intercept: 10, r2: 1, x0: t0, y0: 10, x1: t0 + 9 * DAY, y1: 19 }]
    const res = { ...withForecast({ bands: [band()], refused: [] }), trend, reference: { average: 14 } }
    const o = buildOption({ ...line, trend: true, refLines: [{ kind: 'average' }] }, res, { ...ctx, dark: true })
    expect(seriesOf(o).map((s) => s.name).filter((n) => n !== '')).toEqual(['Sum of Sales', 'Trend · R² 1.00', 'Forecast (estimate)', undefined])
    expect(() => textOf(o)).not.toThrow()
  })
})

describe('every legacy chart type', () => {
  const types: ChartType[] = ['bar', 'line', 'area', 'scatter', 'bubble', 'histogram', 'density', 'pie', 'heatmap', 'waterfall', 'funnel', 'calendar']

  it.each(types)('%s builds an option object from no rows, in light and dark', (chart) => {
    for (const ctx of [light, dark]) {
      const o = buildOption(spec({ chart, x: 'X', y: 'Y', color: 'C', size: 'S' }), result([]), ctx)
      expect(typeof o).toBe('object')
      expect(o).not.toBeNull()
    }
  })
})

describe('escaping', () => {
  it('escapes HTML in a waterfall tooltip, which is rendered as HTML', () => {
    const o = buildOption(spec({ chart: 'waterfall', x: 'Item', y: 'Amt' }), result([{ x: '<img src=x onerror=alert(1)>', y: 5 }]), light)
    const tooltip = (o as { tooltip: { formatter: (p: unknown) => string } }).tooltip
    const html = tooltip.formatter([{ dataIndex: 0 }])
    expect(html).not.toContain('<img')
    expect(html).toContain('&lt;img')
  })

  it('escapes HTML in a funnel tooltip', () => {
    const o = buildOption(spec({ chart: 'funnel', x: 'Stage', y: 'N' }), result([{ x: '<b>A&B</b>', y: 10 }, { x: 'Next', y: 5 }]), light)
    const html = (seriesOf(o)[0] && (o as { tooltip: { formatter: (p: unknown) => string } }).tooltip.formatter({ dataIndex: 0 })) as string
    expect(html).toContain('&lt;b&gt;A&amp;B&lt;/b&gt;')
    expect(html).not.toContain('<b>A')
  })
})

describe('extended charts', () => {
  it('delegates to the chart’s own module and returns an option', () => {
    const rows: ChartRow[] = [{ x: null, y: 5, path: ['West', 'Online'] }, { x: null, y: 2, path: ['East', 'Store'] }]
    const o = buildOption(spec({ chart: 'sankey', wells: { levels: ['Region', 'Channel'] } }), result(rows), light)
    expect(seriesOf(o)[0].type).toBe('sankey')
  })
})
