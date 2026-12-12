import { describe, expect, it } from 'vitest'
import type { ChartSpec } from '../../../shared/types.ts'
import { AGG_LABEL, GENERIC_AGGS, NUMERIC_AGGS, alignsRight, cellText, chartTitle, compact, dateText, density, full, kindGlyph, measureLabel, percent } from './format.ts'

const spec = (patch: Partial<ChartSpec>): ChartSpec => ({ datasetId: 'd', chart: 'bar', timeBin: 'none', agg: 'sum', filters: [], limit: 30, ...patch })

describe('table cell formats', () => {
  it('dateText shows a date as the day, and keeps the time only when it is not midnight', () => {
    expect(dateText('2024-03-09')).toBe('2024-03-09')
    expect(dateText('2024-03-09 00:00:00')).toBe('2024-03-09')
    expect(dateText('2024-03-09T00:00:00.000')).toBe('2024-03-09')
    expect(dateText('2024-03-09 14:30:00')).toBe('2024-03-09 14:30')
    expect(dateText('2024-03-09 14:30:05.250')).toBe('2024-03-09 14:30:05')
    expect(dateText('2024-03-09 14:30:00+02')).toBe('2024-03-09 14:30+02')
  })

  it('dateText returns anything else as it was', () => {
    expect(dateText('last week')).toBe('last week')
    expect(dateText(42)).toBe('42')
  })

  it('cellText formats by kind and gives null for no value', () => {
    expect(cellText('numeric', 1234.5678)).toBe(full(1234.5678))
    expect(cellText('numeric', '12')).toBe('12')
    expect(cellText('temporal', '2024-03-09 00:00:00')).toBe('2024-03-09')
    expect(cellText('text', 'abc')).toBe('abc')
    expect(cellText('boolean', true)).toBe('true')
    expect(cellText('text', null)).toBeNull()
    expect(cellText('numeric', undefined)).toBeNull()
  })

  it('numbers and dates line up to the right, text and booleans to the left', () => {
    expect(alignsRight('numeric')).toBe(true)
    expect(alignsRight('temporal')).toBe(true)
    expect(alignsRight('text')).toBe(false)
    expect(alignsRight('boolean')).toBe(false)
  })
})

describe('number formats', () => {
  it('compact abbreviates large numbers with one decimal at most', () => {
    expect(compact(950)).toBe('950')
    expect(compact(1200)).toBe('1.2K')
    expect(compact(1_500_000)).toBe('1.5M')
    expect(compact(-2500)).toBe('-2.5K')
  })

  it('compact keeps two significant digits below 1, so ratios do not collapse into duplicate ticks', () => {
    expect(compact(0.5)).toBe('0.5')
    expect(compact(0.123)).toBe('0.12')
    expect(compact(0.04567)).toBe('0.046')
    expect(compact(0.1)).not.toBe(compact(0.15))
  })

  it('full groups thousands, rounds to two decimals and shows a dash for missing values', () => {
    expect(full(1234567.891)).toBe('1,234,567.89')
    expect(full(0)).toBe('0')
    expect(full(null)).toBe('–')
    expect(full(undefined)).toBe('–')
  })

  it('density keeps three significant digits for tiny values', () => {
    expect(density(0.012345)).toBe('0.0123')
    expect(density(0.5)).toBe('0.5')
    expect(density(null)).toBe('–')
  })

  it('percent scales a ratio and takes the number of decimals', () => {
    expect(percent(0.256)).toBe('26%')
    expect(percent(0.256, 1)).toBe('25.6%')
    expect(percent(1)).toBe('100%')
    expect(percent(0)).toBe('0%')
  })
})

describe('aggregation labels', () => {
  it('has a label for every aggregation offered', () => {
    for (const a of [...NUMERIC_AGGS, ...GENERIC_AGGS]) expect(AGG_LABEL[a].length).toBeGreaterThan(0)
    expect(GENERIC_AGGS).toEqual(['count', 'countd'])
    expect(new Set(NUMERIC_AGGS).size).toBe(Object.keys(AGG_LABEL).length)
  })

  it('measureLabel names the aggregation and field, and falls back to a record count', () => {
    expect(measureLabel({ y: 'Sales', agg: 'avg' })).toBe('Average of Sales')
    expect(measureLabel({ y: 'Sales', agg: 'countd' })).toBe('Distinct count of Sales')
    expect(measureLabel({ y: 'Sales', agg: 'count' })).toBe('Count of records')
    expect(measureLabel({ agg: 'sum' })).toBe('Count of records')
  })
})

describe('kindGlyph', () => {
  it('has a distinct glyph per column kind', () => {
    const glyphs = (['numeric', 'temporal', 'boolean', 'text'] as const).map(kindGlyph)
    expect(glyphs[0]).toBe('#')
    expect(glyphs[3]).toBe('Aa')
    expect(new Set(glyphs).size).toBe(4)
  })
})

describe('chartTitle', () => {
  it('describes aggregated charts by measure, X and color', () => {
    expect(chartTitle(spec({ x: 'Region', y: 'Sales' }))).toBe('Sum of Sales by Region')
    expect(chartTitle(spec({ chart: 'line', x: 'Month', y: 'Sales', agg: 'avg', color: 'Segment' }))).toBe('Average of Sales by Month by Segment')
    expect(chartTitle(spec({ chart: 'area' }))).toBe('Count of records')
  })

  it('describes point and distribution charts', () => {
    expect(chartTitle(spec({ chart: 'histogram', x: 'Price' }))).toBe('Distribution of Price')
    expect(chartTitle(spec({ chart: 'scatter', x: 'Cost', y: 'Price', color: 'Region' }))).toBe('Price vs Cost by Region')
    expect(chartTitle(spec({ chart: 'bubble', x: 'Cost', y: 'Price', size: 'Qty' }))).toBe('Price vs Cost, sized by Qty')
    expect(chartTitle(spec({ chart: 'density', x: 'Price' }))).toBe('Density of Price')
  })

  it('shows an ellipsis for fields not chosen yet', () => {
    expect(chartTitle(spec({ chart: 'scatter' }))).toBe('… vs …')
    expect(chartTitle(spec({ chart: 'histogram' }))).toBe('Distribution of …')
  })

  it('describes heatmaps and calendars', () => {
    expect(chartTitle(spec({ chart: 'heatmap', x: 'Day', y: 'Sales', color: 'Hour' }))).toBe('Sum of Sales: Day × Hour')
    expect(chartTitle(spec({ chart: 'calendar', x: 'Date', y: 'Sales' }))).toBe('Sum of Sales by day of Date')
  })

  it('leaves the title of an extended chart to its definition', () => {
    const title = chartTitle(spec({ chart: 'sankey', wells: { levels: ['A', 'B'] } }))
    expect(title.length).toBeGreaterThan(0)
    expect(title).toContain('A')
    expect(title).toContain('B')
  })
})
