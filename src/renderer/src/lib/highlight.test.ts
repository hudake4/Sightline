import type { EChartsOption } from 'echarts'
import { describe, expect, it } from 'vitest'
import type { ColumnInfo, Filter } from '../../../shared/types.ts'
import { DIMMED, highlightMatcher, highlightOption } from './highlight.ts'

const inF = (field: string, values: string[], bin?: Filter['bin']): Filter => ({ field, op: 'in', values, ...(bin ? { bin } : {}) })
const col = (name: string, kind: ColumnInfo['kind'] = 'text', labels?: string[]): ColumnInfo => ({
  name,
  type: kind,
  kind,
  ...(labels ? { coded: { source: 'src', labels } } : {})
})
const shape = (patch: Record<string, unknown>) => ({ chart: 'bar' as const, timeBin: 'none' as const, ...patch })

describe('highlightMatcher', () => {
  const columns = [col('Region'), col('Segment'), col('Date', 'temporal'), col('Level', 'numeric', ['Low', 'High'])]

  it('matches the categories of X and the series of Split by', () => {
    const m = highlightMatcher(shape({ x: 'Region', color: 'Segment' }), columns, [inF('Region', ['West']), inF('Segment', ['Retail'])])
    expect(m?.x?.('West')).toBe(true)
    expect(m?.x?.('East')).toBe(false)
    expect(m?.series?.('Retail')).toBe(true)
    expect(m?.series?.('Online')).toBe(false)
  })

  it('says nothing about a card that has none of the filtered fields', () => {
    expect(highlightMatcher(shape({ x: 'Segment' }), columns, [inF('Region', ['West'])])).toBeNull()
  })

  it('ignores ranges, which are not marks of a category', () => {
    expect(highlightMatcher(shape({ x: 'Region' }), columns, [{ field: 'Region', op: 'range', min: 'A', max: 'M' }])).toBeNull()
  })

  it('reads a code by its label', () => {
    const m = highlightMatcher(shape({ x: 'Level' }), columns, [inF('Level', ['2'])])
    expect(m?.x?.('High')).toBe(true)
    expect(m?.x?.('Low')).toBe(false)
  })

  it('compares dates only when both are grouped the same way', () => {
    const same = highlightMatcher(shape({ x: 'Date', timeBin: 'month' }), columns, [inF('Date', ['2024-03'], 'month')])
    expect(same?.x?.('2024-03')).toBe(true)
    expect(highlightMatcher(shape({ x: 'Date', timeBin: 'year' }), columns, [inF('Date', ['2024-03'], 'month')])).toBeNull()
    // "none" draws by month, as the click does.
    expect(highlightMatcher(shape({ x: 'Date', timeBin: 'none' }), columns, [inF('Date', ['2024-03'], 'month')])?.x?.('2024-03')).toBe(true)
  })

  it('does not match chart types that draw marks of something else', () => {
    expect(highlightMatcher(shape({ chart: 'scatter', x: 'Region' }), columns, [inF('Region', ['West'])])).toBeNull()
    expect(highlightMatcher(shape({ chart: 'heatmap', x: 'Region' }), columns, [inF('Region', ['West'])])).toBeNull()
  })

  it('takes series from Split by on bars and lines, but not on a pie', () => {
    expect(highlightMatcher(shape({ chart: 'pie', x: 'Region', color: 'Segment' }), columns, [inF('Segment', ['Retail'])])).toBeNull()
  })
})

describe('highlightOption', () => {
  const columns = [col('Region'), col('Segment')]
  const bars = (): EChartsOption => ({
    xAxis: { type: 'category', data: ['East', 'West', 'North'] },
    yAxis: { type: 'value' },
    series: [
      { type: 'bar', name: 'Retail', data: [1, 2, null], itemStyle: { color: 'red' } },
      { type: 'bar', name: 'Online', data: [3, 4, 5], itemStyle: { color: 'blue' } }
    ]
  })
  const dim = (v: number) => ({ value: v, itemStyle: { opacity: DIMMED } })

  it('dims the bars of the other categories and leaves empty ones empty', () => {
    const out = highlightOption(bars(), shape({ x: 'Region', color: 'Segment' }), columns, [inF('Region', ['West'])])
    const series = out.series as { data: unknown[] }[]
    expect(series[0].data).toEqual([dim(1), 2, null])
    expect(series[1].data).toEqual([dim(3), 4, dim(5)])
  })

  it('dims the series that were not picked', () => {
    const out = highlightOption(bars(), shape({ x: 'Region', color: 'Segment' }), columns, [inF('Segment', ['Retail'])])
    const series = out.series as { itemStyle: Record<string, unknown>; data: unknown[] }[]
    expect(series[0].itemStyle).toEqual({ color: 'red' })
    expect(series[1].itemStyle).toEqual({ color: 'blue', opacity: DIMMED })
    expect(series[1].data).toEqual([3, 4, 5])
  })

  it('applies both when the click picked a category and a series', () => {
    const out = highlightOption(bars(), shape({ x: 'Region', color: 'Segment' }), columns, [inF('Region', ['West']), inF('Segment', ['Retail'])])
    const series = out.series as { itemStyle: Record<string, unknown>; data: unknown[] }[]
    expect(series[0].data).toEqual([dim(1), 2, null])
    expect(series[1].itemStyle.opacity).toBe(DIMMED)
  })

  it('works on bars that run sideways', () => {
    const option: EChartsOption = { yAxis: { type: 'category', data: ['East', 'West'] }, xAxis: { type: 'value' }, series: [{ type: 'bar', data: [1, 2] }] }
    const out = highlightOption(option, shape({ x: 'Region' }), columns, [inF('Region', ['East'])])
    expect((out.series as { data: unknown[] }[])[0].data).toEqual([1, dim(2)])
  })

  it('draws the matching points of a line large, and hides the others when the line had no symbols', () => {
    const option: EChartsOption = {
      xAxis: { type: 'category', data: ['East', 'West'] },
      yAxis: { type: 'value' },
      series: [{ type: 'line', name: 'Sales', data: [1, 2], showSymbol: false }]
    }
    const out = highlightOption(option, shape({ chart: 'line', x: 'Region' }), columns, [inF('Region', ['West'])])
    const s = (out.series as { showSymbol: boolean; data: unknown[] }[])[0]
    expect(s.showSymbol).toBe(true)
    expect(s.data).toEqual([{ value: 1, symbol: 'none' }, { value: 2, symbol: 'circle', symbolSize: 13 }])
  })

  it('fades the lines that were not picked', () => {
    const option: EChartsOption = {
      xAxis: { type: 'category', data: ['a'] },
      yAxis: { type: 'value' },
      series: [
        { type: 'line', name: 'Retail', data: [1], lineStyle: { width: 2 }, areaStyle: { opacity: 0.14 } },
        { type: 'line', name: 'Online', data: [2], lineStyle: { width: 2 } }
      ]
    }
    const out = highlightOption(option, shape({ chart: 'area', x: 'Region', color: 'Segment' }), columns, [inF('Segment', ['Online'])])
    const [retail, online] = out.series as { lineStyle: Record<string, unknown>; areaStyle?: Record<string, unknown> }[]
    expect(retail.lineStyle.opacity).toBe(DIMMED)
    expect(retail.areaStyle?.opacity).toBeLessThan(0.14)
    expect(online.lineStyle).toEqual({ width: 2 })
  })

  it('dims the slices of a pie that were not picked', () => {
    const option: EChartsOption = { series: [{ type: 'pie', data: [{ name: 'East', value: 1, itemStyle: { color: 'red' } }, { name: 'West', value: 2 }] }] }
    const out = highlightOption(option, shape({ chart: 'pie', x: 'Region' }), columns, [inF('Region', ['West'])])
    expect((out.series as { data: unknown[] }[])[0].data).toEqual([{ name: 'East', value: 1, itemStyle: { color: 'red', opacity: DIMMED } }, { name: 'West', value: 2 }])
  })

  it('returns the option itself when nothing applies, and never changes the one it is given', () => {
    const option = bars()
    expect(highlightOption(option, shape({ x: 'Segment' }), columns, [inF('Region', ['West'])])).toBe(option)
    const before = JSON.stringify(option)
    highlightOption(option, shape({ x: 'Region' }), columns, [inF('Region', ['West'])])
    expect(JSON.stringify(option)).toBe(before)
  })

  it('leaves a bar chart alone when its X axis is not made of categories', () => {
    const option: EChartsOption = { xAxis: { type: 'value' }, yAxis: { type: 'value' }, series: [{ type: 'bar', data: [1, 2] }] }
    expect(highlightOption(option, shape({ x: 'Region' }), columns, [inF('Region', ['West'])])).toBe(option)
  })
})
