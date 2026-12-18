import { describe, expect, it } from 'vitest'
import {
  WORKSPACE_FORMAT,
  WORKSPACE_VERSION,
  WorkspaceError,
  emptyWorkspace,
  joinDefOf,
  joinSourceOf,
  parseWorkspace,
  reconcileSpec,
  sanitizeCalcFields,
  sanitizeSpec,
  serializeWorkspace,
  sheetChoiceOf,
  validateWorkspace,
  type FileSource,
  type SavedSpec
} from './workspace.ts'
import type { JoinDef } from './types.ts'

const saved = (patch: Record<string, unknown> = {}): Record<string, unknown> => ({ chart: 'bar', x: 'Region', y: 'Sales', agg: 'sum', timeBin: 'month', limit: 10, filters: [], ...patch })

describe('sanitizeSpec', () => {
  it('rejects anything that is not a spec of a known chart type', () => {
    for (const bad of [null, undefined, 'bar', 5, [], {}, { chart: 'nope' }, { chart: 42 }]) expect(sanitizeSpec(bad)).toBeNull()
  })

  it('keeps a valid spec as it is, and unknown fields too (newer builds round-trip through older ones)', () => {
    const raw = saved({ futureField: { a: 1 } })
    expect(sanitizeSpec(raw)).toEqual(raw)
  })

  it('never carries a dataset id (it is the in-memory id, not part of the file)', () => {
    expect(sanitizeSpec(saved({ datasetId: 'ds7' }))).not.toHaveProperty('datasetId')
  })

  it('repairs a bad aggregation, time bin and limit with defaults', () => {
    const s = sanitizeSpec(saved({ agg: 'mode', timeBin: 'decade', limit: -3 })) as SavedSpec
    expect(s).toMatchObject({ agg: 'sum', timeBin: 'month', limit: 30 })
    expect(sanitizeSpec(saved({ limit: Infinity }))).toMatchObject({ limit: 30 })
    expect(sanitizeSpec(saved({ limit: 'many' }))).toMatchObject({ limit: 30 })
    expect(sanitizeSpec(saved({ limit: 0 }))).toMatchObject({ limit: 30 })
  })

  it('drops field names that are not text', () => {
    const s = sanitizeSpec(saved({ x: 7, y: { a: 1 }, color: ['a'], size: true })) as SavedSpec
    for (const k of ['x', 'y', 'color', 'size']) expect(s).not.toHaveProperty(k)
  })

  it('keeps bubble opacity only inside 0.1 to 1', () => {
    expect(sanitizeSpec(saved({ opacity: 0.5 }))).toMatchObject({ opacity: 0.5 })
    expect(sanitizeSpec(saved({ opacity: 0.05 }))).not.toHaveProperty('opacity')
    expect(sanitizeSpec(saved({ opacity: 3 }))).not.toHaveProperty('opacity')
    expect(sanitizeSpec(saved({ opacity: '0.5' }))).not.toHaveProperty('opacity')
  })

  it('keeps trend and reference lines (#57), and drops damaged ones', () => {
    const lines = [{ kind: 'average' }, { kind: 'median' }, { kind: 'constant', value: 12.5 }]
    expect(sanitizeSpec(saved({ chart: 'scatter', trend: true, refLines: lines }))).toMatchObject({ trend: true, refLines: lines })
    expect(sanitizeSpec(saved({ trend: false }))).toMatchObject({ trend: false })
    expect(sanitizeSpec(saved({ trend: 'yes' }))).not.toHaveProperty('trend')
    expect(sanitizeSpec(saved({ refLines: 'nope' }))).not.toHaveProperty('refLines')
    expect(sanitizeSpec(saved({ refLines: [] }))).not.toHaveProperty('refLines')
    expect((sanitizeSpec(saved({ refLines: [{ kind: 'average' }, { kind: 'average' }, { kind: 'constant' }, { kind: 'constant', value: 'x' }, { kind: 'quartile' }, null, 4] })) as SavedSpec).refLines).toEqual([{ kind: 'average' }])
    // The forecast (#67) is a switch too.
    expect(sanitizeSpec(saved({ chart: 'line', forecast: true }))).toMatchObject({ forecast: true })
    expect(sanitizeSpec(saved({ forecast: 'yes' }))).not.toHaveProperty('forecast')
    // A spec saved before #57 round-trips unchanged.
    expect(sanitizeSpec(saved())).not.toHaveProperty('refLines')
  })
  it('keeps chart options that are plain settings, and drops the rest', () => {
    const s = sanitizeSpec(saved({ options: { period: 'month', n: 3, on: true, bad: { a: 1 }, nan: NaN, list: [1] } })) as SavedSpec
    expect(s.options).toEqual({ period: 'month', n: 3, on: true })
    expect(sanitizeSpec(saved({ options: { bad: {} } }))).not.toHaveProperty('options')
    expect(sanitizeSpec(saved({ options: 'x' }))).not.toHaveProperty('options')
  })

  it('keeps wells as lists of field names', () => {
    const s = sanitizeSpec(saved({ chart: 'sankey', wells: { levels: ['A', 'B', 7, ''] } })) as SavedSpec
    expect(s.wells).toEqual({ levels: ['A', 'B'] })
    expect(sanitizeSpec(saved({ wells: 'x' }))).not.toHaveProperty('wells')
  })

  it('keeps well-formed filters and drops broken ones', () => {
    const s = sanitizeSpec(
      saved({
        filters: [
          { field: 'Region', op: 'in', values: ['West', 3] },
          { field: 'Sales', op: 'range', min: 1, max: 'x' },
          { field: 'Sales', op: 'range', min: {}, max: 5 },
          { field: 'Region', op: 'in' },
          { field: 'Region', op: 'like', values: ['a'] },
          { op: 'in', values: [] },
          'filter',
          null
        ]
      })
    ) as SavedSpec
    expect(s.filters).toEqual([
      { field: 'Region', op: 'in', values: ['West', '3'] },
      { field: 'Sales', op: 'range', min: 1, max: 'x' },
      { field: 'Sales', op: 'range', max: 5 }
    ])
  })

  it('drops an unknown filter bin but keeps the filter', () => {
    const s = sanitizeSpec(saved({ filters: [{ field: 'D', op: 'in', values: ['2024'], bin: 'year' }, { field: 'D', op: 'in', values: ['x'], bin: 'eon' }] })) as SavedSpec
    expect(s.filters).toEqual([
      { field: 'D', op: 'in', values: ['2024'], bin: 'year' },
      { field: 'D', op: 'in', values: ['x'] }
    ])
  })

  it('gives a spec without filters an empty list', () => {
    expect((sanitizeSpec({ chart: 'bar' }) as SavedSpec).filters).toEqual([])
  })

  it('does not change the object it was given', () => {
    const raw = saved({ agg: 'bogus', datasetId: 'x' })
    sanitizeSpec(raw)
    expect(raw.agg).toBe('bogus')
    expect(raw.datasetId).toBe('x')
  })
})

describe('reconcileSpec', () => {
  const columns = [{ name: 'Region' }, { name: 'Sales' }]
  const spec = (patch: Record<string, unknown>): SavedSpec => sanitizeSpec(saved(patch)) as SavedSpec

  it('changes nothing when every column is still there', () => {
    const s = spec({ color: 'Region', filters: [{ field: 'Sales', op: 'range', min: 1 }] })
    const { spec: out, dropped } = reconcileSpec(s, columns)
    expect(dropped).toEqual([])
    expect(out).toEqual(s)
  })

  it('drops fields and filters on columns that are gone, and reports each name once', () => {
    const s = spec({
      x: 'Gone',
      color: 'Gone',
      size: 'AlsoGone',
      filters: [{ field: 'Gone', op: 'in', values: ['a'] }, { field: 'Region', op: 'in', values: ['West'] }]
    })
    const { spec: out, dropped } = reconcileSpec(s, columns)
    expect(out.x).toBeUndefined()
    expect(out.color).toBeUndefined()
    expect(out.size).toBeUndefined()
    expect(out.y).toBe('Sales')
    expect(out.filters).toEqual([{ field: 'Region', op: 'in', values: ['West'] }])
    expect([...dropped].sort()).toEqual(['AlsoGone', 'Gone'])
  })

  it('removes missing fields from wells and drops a well that ends up empty', () => {
    const s = spec({ chart: 'sankey', wells: { levels: ['Region', 'Gone'], other: ['Gone'] } })
    const { spec: out, dropped } = reconcileSpec(s, columns)
    expect(out.wells).toEqual({ levels: ['Region'] })
    expect(dropped).toEqual(['Gone'])
  })

  it('leaves the spec it was given untouched', () => {
    const s = spec({ x: 'Gone' })
    reconcileSpec(s, columns)
    expect(s.x).toBe('Gone')
  })
})

describe('sanitizeCalcFields', () => {
  it('keeps fields with a name and an expression, both text', () => {
    expect(sanitizeCalcFields([{ name: 'Margin', expression: '[Profit] / [Sales]', extra: 1 }, { name: 'x' }, { expression: 'y' }, { name: '', expression: 'z' }, null, 7])).toEqual([
      { name: 'Margin', expression: '[Profit] / [Sales]' }
    ])
    expect(sanitizeCalcFields('nope')).toEqual([])
  })
})

describe('sheetChoiceOf', () => {
  const src = (patch: Record<string, unknown>): FileSource => ({ kind: 'file', path: 'book.xlsx', ...patch }) as FileSource

  it('is null without a worksheet', () => {
    expect(sheetChoiceOf(src({}))).toBeNull()
    expect(sheetChoiceOf(src({ sheet: '' }))).toBeNull()
  })

  it('carries a valid header row only', () => {
    expect(sheetChoiceOf(src({ sheet: 'Q1', headerRow: 3 }))).toEqual({ name: 'Q1', headerRow: 3 })
    expect(sheetChoiceOf(src({ sheet: 'Q1', headerRow: 0 }))).toEqual({ name: 'Q1' })
    expect(sheetChoiceOf(src({ sheet: 'Q1', headerRow: 1.5 }))).toEqual({ name: 'Q1' })
    expect(sheetChoiceOf(src({ sheet: 'Q1', headerRow: '2' }))).toEqual({ name: 'Q1' })
  })
})

describe('join sources', () => {
  const def: JoinDef = { type: 'left', left: 'a.csv', right: 'b.csv', keys: [{ left: 'id', right: 'a_id' }] }

  it('round-trips a join definition', () => {
    expect(joinDefOf(joinSourceOf(def))).toEqual(def)
  })

  it('rejects anything that is not a well-formed join', () => {
    expect(joinDefOf({ kind: 'file' })).toBeNull()
    expect(joinDefOf({ ...joinSourceOf(def), type: 'cross' })).toBeNull()
    expect(joinDefOf({ ...joinSourceOf(def), keys: [] })).toBeNull()
    expect(joinDefOf({ ...joinSourceOf(def), keys: [{ left: 'id' }] })).toBeNull()
    expect(joinDefOf({ ...joinSourceOf(def), left: '' })).toBeNull()
  })
})

describe('validateWorkspace and parseWorkspace', () => {
  const file = (patch: Record<string, unknown> = {}): Record<string, unknown> => ({
    format: WORKSPACE_FORMAT,
    version: WORKSPACE_VERSION,
    datasets: [{ id: 'd1', source: { kind: 'file', path: 'a.csv' }, spec: saved() }],
    pins: [{ id: 'p1', title: 'Sales by region', dataset: 'd1', spec: saved() }],
    ...patch
  })

  it('accepts a good workspace without warnings', () => {
    const { workspace, warnings } = validateWorkspace(file({ activeDataset: 'd1', activeTab: 'dashboard' }))
    expect(warnings).toEqual([])
    expect(workspace.datasets).toHaveLength(1)
    expect(workspace.pins).toHaveLength(1)
    expect(workspace.activeDataset).toBe('d1')
  })

  it('refuses files that are not usable workspaces at all', () => {
    expect(() => validateWorkspace(null)).toThrow(WorkspaceError)
    expect(() => validateWorkspace({ format: 'other', version: 1 })).toThrow('not a Sightline workspace')
    expect(() => validateWorkspace(file({ version: 0 }))).toThrow('no valid version')
    expect(() => validateWorkspace(file({ version: 1.5 }))).toThrow('no valid version')
    expect(() => validateWorkspace(file({ version: WORKSPACE_VERSION + 1 }))).toThrow('newer version')
    expect(() => validateWorkspace(file({ datasets: {} }))).toThrow('damaged')
  })

  it('skips broken datasets and pins with a warning, keeping the rest', () => {
    const { workspace, warnings } = validateWorkspace(
      file({
        datasets: [
          { id: 'd1', source: { kind: 'file', path: 'a.csv' } },
          { id: 'd1', source: { kind: 'file', path: 'dup.csv' } },
          { id: 'd2', source: { kind: 'file' } },
          { source: { kind: 'file', path: 'x.csv' } },
          { id: 'd3', source: { kind: 'future-kind', foo: 1 } }
        ],
        pins: [
          { id: 'p1', title: 'ok', dataset: 'd1', spec: saved() },
          { id: 'p2', title: 'orphan', dataset: 'zzz', spec: saved() },
          { id: 'p3', title: 'bad spec', dataset: 'd1', spec: { chart: 'nope' } },
          { id: 'p1', title: 'dup', dataset: 'd1', spec: saved() },
          { title: 'no id' }
        ]
      })
    )
    expect(workspace.datasets.map((d) => d.id)).toEqual(['d1', 'd3'])
    expect(workspace.pins.map((p) => p.id)).toEqual(['p1'])
    expect(warnings).toHaveLength(7)
  })

  it('keeps a dataset source kind it does not know, so older builds do not lose newer data', () => {
    const { workspace } = validateWorkspace(file({ datasets: [{ id: 'd1', source: { kind: 'url', url: 'https://example.com/a.csv' } }], pins: [] }))
    expect(workspace.datasets[0].source).toEqual({ kind: 'url', url: 'https://example.com/a.csv' })
  })

  it('resets a saved chart that is not valid and drops invalid calculated fields', () => {
    const { workspace, warnings } = validateWorkspace(
      file({ datasets: [{ id: 'd1', source: { kind: 'file', path: 'a.csv' }, spec: { chart: 'nope' }, calculatedFields: [{ name: 'a', expression: '1' }, { name: 'bad' }] }], pins: [] })
    )
    expect(workspace.datasets[0].spec).toBeUndefined()
    expect(workspace.datasets[0].calculatedFields).toEqual([{ name: 'a', expression: '1' }])
    expect(warnings).toHaveLength(2)
  })

  it('keeps text blocks on the dashboard and repairs their style and text', () => {
    const { workspace } = validateWorkspace(file({ pins: [{ id: 't1', kind: 'text', style: 'banner', text: 5 }, { id: 't1', kind: 'text', text: 'dup' }, { id: 't2', kind: 'text', style: 'heading', text: 'Q1' }] }))
    expect(workspace.pins).toEqual([
      { id: 't1', kind: 'text', style: 'text', text: '' },
      { id: 't2', kind: 'text', style: 'heading', text: 'Q1' }
    ])
  })

  it('keeps what clicking a mark does on a card, and resets one it does not know (#59)', () => {
    const pin = (id: string, click?: unknown): Record<string, unknown> => ({ id, title: id, dataset: 'd1', spec: saved(), ...(click === undefined ? {} : { click }) })
    const { workspace, warnings } = validateWorkspace(file({ pins: [pin('a', 'highlight'), pin('b', 'filter'), pin('c', 'off'), pin('d'), pin('e', 'navigate')] }))
    expect(workspace.pins.map((p) => (p as { click?: string }).click)).toEqual(['highlight', 'filter', 'off', undefined, undefined])
    expect(workspace.pins[4]).not.toHaveProperty('click')
    expect(warnings).toEqual(['Reset the click action of "e": it was not one this version knows.'])
  })

  it('forgets an active dataset or tab that does not exist or is not valid', () => {
    const { workspace } = validateWorkspace(file({ activeDataset: 'gone', activeTab: 7 }))
    expect(workspace).not.toHaveProperty('activeDataset')
    expect(workspace).not.toHaveProperty('activeTab')
  })

  it('keeps unknown top-level fields', () => {
    expect(validateWorkspace(file({ sharedFilters: { 'a.csv': [] } })).workspace.sharedFilters).toEqual({ 'a.csv': [] })
  })

  it('parseWorkspace strips a byte-order mark and reports invalid JSON as a WorkspaceError', () => {
    expect(parseWorkspace('﻿' + JSON.stringify(file())).workspace.datasets).toHaveLength(1)
    expect(() => parseWorkspace('{ not json')).toThrow(WorkspaceError)
    expect(() => parseWorkspace('')).toThrow('not valid JSON')
  })

  it('serialize then parse round-trips, always writing the current format and version', () => {
    const ws = emptyWorkspace()
    ws.datasets.push({ id: 'd1', source: { kind: 'file', path: 'a.csv' }, spec: sanitizeSpec(saved()) as SavedSpec })
    ws.pins.push({ id: 'p1', title: 'T', dataset: 'd1', spec: sanitizeSpec(saved({ color: 'Region' })) as SavedSpec })
    const text = serializeWorkspace({ ...ws, version: 99 })
    expect(text.endsWith('\n')).toBe(true)
    expect(JSON.parse(text)).toMatchObject({ format: WORKSPACE_FORMAT, version: WORKSPACE_VERSION })
    const back = parseWorkspace(text)
    expect(back.warnings).toEqual([])
    expect(back.workspace).toEqual(ws)
  })
})
