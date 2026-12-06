import { describe, expect, it } from 'vitest'
import type { ColumnInfo, Filter } from '../../../shared/types.ts'
import { addFilters, mergeFilters, parseSharedFilters, pickFilters, sharedKey, withFilters, type SharedFilters } from './sharedFilters.ts'

const inF = (field: string, ...values: string[]): Filter => ({ field, op: 'in', values })
const col = (name: string, kind: ColumnInfo['kind'] = 'text', labels?: string[]): ColumnInfo => ({
  name,
  type: kind,
  kind,
  ...(labels ? { coded: { source: 'src', labels } } : {})
})
const spec = (patch: Partial<Parameters<typeof pickFilters>[0]>): Parameters<typeof pickFilters>[0] => ({ chart: 'bar', timeBin: 'none', ...patch })

describe('sharedKey', () => {
  it('is the path, plus the worksheet for Excel', () => {
    expect(sharedKey({ path: 'C:\\data\\a.csv' })).toBe('C:\\data\\a.csv')
    expect(sharedKey({ path: 'book.xlsx', sheet: 'Q1' })).toBe('book.xlsx#Q1')
    expect(sharedKey({ path: 'book.xlsx', sheet: '' })).toBe('book.xlsx#')
  })
})

describe('mergeFilters', () => {
  const fields = ['Region', 'Year']

  it('puts inherited filters before the card’s own', () => {
    const shared = [inF('Region', 'West')]
    const own = [inF('Year', '2024')]
    const m = mergeFilters(shared, own, fields)
    expect(m.effective).toEqual([...shared, ...own])
    expect(m.inherited).toEqual(shared)
    expect(m.overridden).toEqual([])
    expect(m.ignored).toEqual([])
  })

  it('lets the card win on a field it filters itself, whatever the operator', () => {
    const shared = [inF('Region', 'West')]
    const own: Filter[] = [{ field: 'Region', op: 'range', min: 'A', max: 'M' }]
    const m = mergeFilters(shared, own, fields)
    expect(m.overridden).toEqual(shared)
    expect(m.inherited).toEqual([])
    expect(m.effective).toEqual(own)
  })

  it('ignores shared filters on fields the dataset lacks instead of sending them to the query', () => {
    const shared = [inF('Country', 'FR'), inF('Region', 'East')]
    const m = mergeFilters(shared, [], fields)
    expect(m.ignored).toEqual([inF('Country', 'FR')])
    expect(m.effective).toEqual([inF('Region', 'East')])
  })

  it('applies nothing shared when the card opts out', () => {
    const own = [inF('Year', '2024')]
    const m = mergeFilters([inF('Region', 'West'), inF('Nope', 'x')], own, fields, false)
    expect(m).toEqual({ effective: own, inherited: [], overridden: [], ignored: [] })
  })
})

describe('addFilters', () => {
  it('replaces a filter on the same field and operator and keeps the rest', () => {
    const existing: Filter[] = [inF('Region', 'West'), { field: 'Sales', op: 'range', min: 1 }, inF('Year', '2023')]
    const next = addFilters(existing, [inF('Region', 'East'), { field: 'Sales', op: 'range', min: 5, max: 9 }])
    expect(next).toEqual([inF('Year', '2023'), inF('Region', 'East'), { field: 'Sales', op: 'range', min: 5, max: 9 }])
  })

  it('keeps a filter on the same field with a different operator', () => {
    const range: Filter = { field: 'Region', op: 'range', min: 'A' }
    expect(addFilters([range], [inF('Region', 'East')])).toEqual([range, inF('Region', 'East')])
  })
})

describe('withFilters', () => {
  const all: SharedFilters = { 'a.csv': [inF('Region', 'West')], 'b.csv': [inF('Year', '2024')] }

  it('replaces one dataset’s filters without mutating the rest', () => {
    const next = withFilters(all, 'a.csv', [inF('Region', 'East')])
    expect(next).toEqual({ 'a.csv': [inF('Region', 'East')], 'b.csv': [inF('Year', '2024')] })
    expect(all['a.csv']).toEqual([inF('Region', 'West')])
  })

  it('removes the entry when the list is empty', () => {
    expect(withFilters(all, 'a.csv', [])).toEqual({ 'b.csv': [inF('Year', '2024')] })
    expect('a.csv' in withFilters(all, 'a.csv', [])).toBe(false)
  })

  it('adds an entry for a new dataset', () => {
    expect(Object.keys(withFilters({}, 'c.csv', [inF('X', '1')]))).toEqual(['c.csv'])
  })
})

describe('pickFilters', () => {
  const columns = [col('Region'), col('Day', 'temporal'), col('Size', 'text', ['Small', 'Medium', 'Large']), col('Price', 'numeric')]

  it('filters a category X on the clicked value', () => {
    expect(pickFilters(spec({ x: 'Region' }), columns, { x: 'West' })).toEqual([{ field: 'Region', op: 'in', values: ['West'], bin: undefined }])
  })

  it('adds the series as a filter on the color field, except for the muted "Other" group', () => {
    const s = spec({ x: 'Region', color: 'Size' })
    expect(pickFilters(s, columns, { x: 'West', series: 'Medium' })).toEqual([
      { field: 'Region', op: 'in', values: ['West'], bin: undefined },
      { field: 'Size', op: 'in', values: ['2'] }
    ])
    expect(pickFilters(s, columns, { x: 'West', series: 'Other' })).toHaveLength(1)
  })

  it('names a coded field’s value by its code, not its label', () => {
    expect(pickFilters(spec({ x: 'Size' }), columns, { x: 'Large' })).toEqual([{ field: 'Size', op: 'in', values: ['3'], bin: undefined }])
  })

  it('drops the filter when a label is not in the dictionary', () => {
    expect(pickFilters(spec({ x: 'Size' }), columns, { x: 'Huge' })).toEqual([])
  })

  it('bins a temporal X by the chart’s time bin, month when there is none, always day for a calendar', () => {
    expect(pickFilters(spec({ x: 'Day', timeBin: 'year' }), columns, { x: '2024' })[0].bin).toBe('year')
    expect(pickFilters(spec({ x: 'Day', timeBin: 'none' }), columns, { x: '2024-03' })[0].bin).toBe('month')
    expect(pickFilters(spec({ chart: 'calendar', x: 'Day', timeBin: 'year' }), columns, { x: '2024-03-05' })[0].bin).toBe('day')
  })

  it('turns a histogram bar into a range', () => {
    expect(pickFilters(spec({ chart: 'histogram', x: 'Price' }), columns, { x: 10, x2: 20 })).toEqual([{ field: 'Price', op: 'range', min: 10, max: 20 }])
  })

  it('uses filters a chart worked out itself as they are', () => {
    const own = [inF('Region', 'West')]
    expect(pickFilters(spec({ chart: 'sankey' }), columns, { filters: own })).toBe(own)
  })

  it('gives nothing for point charts or when no X was picked', () => {
    expect(pickFilters(spec({ chart: 'scatter', x: 'Price' }), columns, { x: 3 })).toEqual([])
    expect(pickFilters(spec({ chart: 'bubble', x: 'Price' }), columns, { x: 3 })).toEqual([])
    expect(pickFilters(spec({ chart: 'density', x: 'Price' }), columns, { x: 3 })).toEqual([])
    expect(pickFilters(spec({ x: 'Region' }), columns, {})).toEqual([])
  })

  it('gives nothing for an X field that is not a column', () => {
    expect(pickFilters(spec({ x: 'Gone' }), columns, { x: 'a' })).toEqual([])
  })
})

describe('parseSharedFilters', () => {
  it('keeps well-formed filters and drops everything else', () => {
    const raw = {
      'a.csv': [inF('Region', 'West'), { field: 'Sales', op: 'range', min: 1 }, { field: 'X', op: 'like' }, { op: 'in' }, 'text', null],
      'b.csv': [{ field: 'Y', op: 'between' }],
      'c.csv': 'not a list'
    }
    expect(parseSharedFilters(raw)).toEqual({ 'a.csv': [inF('Region', 'West'), { field: 'Sales', op: 'range', min: 1 }] })
  })

  it('returns an empty object for non-objects', () => {
    for (const bad of [null, undefined, 'x', 5, [], [inF('a', 'b')]]) expect(parseSharedFilters(bad)).toEqual({})
  })
})
