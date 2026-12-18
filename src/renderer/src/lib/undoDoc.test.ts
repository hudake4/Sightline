import { describe, expect, it } from 'vitest'
import type { ChartSpec, Filter } from '../../../shared/types'
import { canRedo, canUndo, peekRedo, peekUndo } from './history.ts'
import type { DashItem, Pin } from './state'
import type { SharedFilters } from './sharedFilters'
import { moveBy, type TextBlock } from './dashLayout.ts'
import {
  FILTERS_SLOT,
  PINS_SLOT,
  describeChange,
  docReducer,
  initDocState,
  readSlot,
  specSlot,
  whereOf,
  writeSlot,
  type DocAction,
  type DocState,
  type UndoDoc
} from './undoDoc.ts'

const spec = (datasetId: string, over: Partial<ChartSpec> = {}): ChartSpec => ({
  datasetId,
  chart: 'bar',
  timeBin: 'month',
  agg: 'sum',
  filters: [],
  limit: 30,
  x: 'Type',
  y: 'Amount',
  ...over
})

const pin = (id: string, over: Partial<Pin> = {}): Pin => ({
  id,
  title: `Chart ${id}`,
  path: 'a.csv',
  spec: { chart: 'bar', timeBin: 'month', agg: 'sum', filters: [], limit: 30 },
  ...over
})

const text = (id: string, over: Partial<TextBlock> = {}): TextBlock => ({ id, kind: 'text', style: 'text', text: '', ...over })

const flt = (field: string, v = 'x'): Filter => ({ field, op: 'in', values: [v] })

function freezeDeep<T>(v: T): T {
  if (v !== null && typeof v === 'object' && !Object.isFrozen(v)) {
    Object.freeze(v)
    for (const k of Object.keys(v)) freezeDeep((v as Record<string, unknown>)[k])
  }
  return v
}

const emptyDoc = (): UndoDoc => ({ specs: {}, pins: [], filters: {} })

function run(state: DocState, ...actions: DocAction[]): DocState {
  return actions.reduce(docReducer, state)
}

describe('slots', () => {
  const doc: UndoDoc = { specs: { d1: spec('d1') }, pins: [pin('p1')], filters: { 'a.csv': [flt('f')] } }

  it('names slots', () => {
    expect(PINS_SLOT).toBe('pins')
    expect(FILTERS_SLOT).toBe('filters')
    expect(specSlot('d1')).toBe('spec:d1')
  })

  it('maps a slot to where it is edited', () => {
    expect(whereOf('spec:d1')).toEqual({ tab: 'explore', datasetId: 'd1' })
    expect(whereOf(PINS_SLOT)).toEqual({ tab: 'dashboard' })
    expect(whereOf(FILTERS_SLOT)).toEqual({ tab: 'dashboard' })
  })

  it('reads slots', () => {
    expect(readSlot(doc, 'spec:d1')).toBe(doc.specs.d1)
    expect(readSlot(doc, 'spec:missing')).toBeUndefined()
    expect(readSlot(doc, PINS_SLOT)).toBe(doc.pins)
    expect(readSlot(doc, FILTERS_SLOT)).toBe(doc.filters)
  })

  it('writes slots without mutating or touching the others', () => {
    freezeDeep(doc)
    const next = spec('d1', { chart: 'line' })
    const w = writeSlot(doc, 'spec:d1', next)
    expect(w.specs.d1).toBe(next)
    expect(w.pins).toBe(doc.pins)
    expect(w.filters).toBe(doc.filters)
    const w2 = writeSlot(doc, 'spec:d2', spec('d2'))
    expect(Object.keys(w2.specs)).toEqual(['d1', 'd2'])
    expect(writeSlot(doc, PINS_SLOT, []).pins).toEqual([])
    expect(writeSlot(doc, FILTERS_SLOT, {}).filters).toEqual({})
  })

  it('deletes a spec when the value is undefined', () => {
    const w = writeSlot(doc, 'spec:d1', undefined)
    expect('d1' in w.specs).toBe(false)
    expect(doc.specs.d1).toBeDefined()
  })
})

describe('docReducer: spec edits', () => {
  it('undoes and redoes edits on two datasets with the right where', () => {
    const a0 = spec('A')
    const b0 = spec('B')
    const a1 = spec('A', { chart: 'line' })
    const b1 = spec('B', { agg: 'avg' })
    let s = initDocState({ specs: { A: a0, B: b0 }, pins: [], filters: {} })
    s = run(s, { type: 'editSpec', spec: a1, at: 0 }, { type: 'editSpec', spec: b1, at: 10 })
    expect(s.doc.specs).toEqual({ A: a1, B: b1 })
    expect(peekUndo(s.history)?.where).toEqual({ tab: 'explore', datasetId: 'B' })

    const where1 = peekUndo(s.history)?.where
    s = docReducer(s, { type: 'undo' })
    expect(where1).toEqual({ tab: 'explore', datasetId: 'B' })
    expect(s.doc.specs).toEqual({ A: a1, B: b0 })
    expect(peekUndo(s.history)?.where).toEqual({ tab: 'explore', datasetId: 'A' })

    s = docReducer(s, { type: 'undo' })
    expect(s.doc.specs).toEqual({ A: a0, B: b0 })
    expect(canUndo(s.history)).toBe(false)

    s = docReducer(s, { type: 'redo' })
    expect(s.doc.specs.A).toBe(a1)
    s = docReducer(s, { type: 'redo' })
    expect(s.doc.specs.B).toBe(b1)
    expect(canRedo(s.history)).toBe(false)
  })

  it('restores the original object (structural sharing, no copies)', () => {
    const a0 = spec('A')
    let s = initDocState({ specs: { A: a0 }, pins: [], filters: {} })
    s = run(s, { type: 'editSpec', spec: spec('A', { chart: 'line' }), at: 0 }, { type: 'undo' })
    expect(s.doc.specs.A).toBe(a0)
  })

  it('returns the same state for the same spec object', () => {
    const a0 = spec('A')
    const s = initDocState({ specs: { A: a0 }, pins: [], filters: {} })
    expect(docReducer(s, { type: 'editSpec', spec: a0, at: 0 })).toBe(s)
  })

  it('writes the doc but records nothing for a deep no-op (same chart type clicked again)', () => {
    const a0 = spec('A')
    const s0 = initDocState({ specs: { A: a0 }, pins: [], filters: {} })
    const same = { ...a0 }
    const s1 = docReducer(s0, { type: 'editSpec', spec: same, at: 0 })
    expect(s1.doc.specs.A).toBe(same)
    expect(s1.history).toBe(s0.history)
  })

  it('a new edit clears redo', () => {
    let s = initDocState({ specs: { A: spec('A') }, pins: [], filters: {} })
    s = run(s, { type: 'editSpec', spec: spec('A', { chart: 'line' }), at: 0 }, { type: 'undo' })
    expect(canRedo(s.history)).toBe(true)
    s = docReducer(s, { type: 'editSpec', spec: spec('A', { agg: 'avg' }), at: 5 })
    expect(canRedo(s.history)).toBe(false)
  })

  it('coalesces a bubble opacity drag into one undo', () => {
    const a0 = spec('A', { chart: 'bubble', opacity: 0.8 })
    let s = initDocState({ specs: { A: a0 }, pins: [], filters: {} })
    for (let i = 1; i <= 10; i++) {
      s = docReducer(s, { type: 'editSpec', spec: { ...a0, opacity: 0.8 - i * 0.05 }, at: i * 100 })
    }
    expect(s.history.past).toHaveLength(1)
    expect(s.history.past[0].label).toBe('Change bubble opacity')
    s = docReducer(s, { type: 'undo' })
    expect(s.doc.specs.A).toBe(a0)
  })

  it('a gap longer than the window, or a seal, starts a new opacity entry', () => {
    const a0 = spec('A', { chart: 'bubble', opacity: 0.8 })
    let s = initDocState({ specs: { A: a0 }, pins: [], filters: {} })
    s = run(s, { type: 'editSpec', spec: { ...a0, opacity: 0.7 }, at: 0 }, { type: 'editSpec', spec: { ...a0, opacity: 0.6 }, at: 501 })
    expect(s.history.past).toHaveLength(2)
    s = run(s, { type: 'seal' }, { type: 'editSpec', spec: { ...a0, opacity: 0.5 }, at: 502 })
    expect(s.history.past).toHaveLength(3)
  })

  it('after an undo the next opacity change is a new entry', () => {
    const a0 = spec('A', { chart: 'bubble', opacity: 0.8 })
    let s = initDocState({ specs: { A: a0 }, pins: [], filters: {} })
    s = run(
      s,
      { type: 'editSpec', spec: { ...a0, opacity: 0.7 }, at: 0 },
      { type: 'editSpec', spec: { ...a0, chart: 'scatter' }, at: 1 },
      { type: 'undo' },
      { type: 'editSpec', spec: { ...a0, opacity: 0.6 }, at: 2 }
    )
    expect(s.history.past).toHaveLength(2)
    expect(s.history.past.map((e) => e.label)).toEqual(['Change bubble opacity', 'Change bubble opacity'])
  })
})

describe('docReducer: pins and filters', () => {
  const items = (): DashItem[] => [pin('p1'), pin('p2'), pin('p3')]

  it('records nothing when the updater returns the same array (moveBy at an edge)', () => {
    const doc = { ...emptyDoc(), pins: items() }
    const s = initDocState(doc)
    expect(docReducer(s, { type: 'editPins', update: (p) => p, at: 0 })).toBe(s)
    expect(docReducer(s, { type: 'editPins', update: doc.pins, at: 0 })).toBe(s)
  })

  it('records pin edits from a value or an updater, and undoes to the same array', () => {
    const p0 = items()
    let s = initDocState({ ...emptyDoc(), pins: p0 })
    s = run(s, { type: 'editPins', update: (p) => [...p, pin('p4')], at: 0 })
    expect(s.doc.pins).toHaveLength(4)
    expect(peekUndo(s.history)?.where).toEqual({ tab: 'dashboard' })
    s = run(s, { type: 'editPins', update: [pin('only')], at: 5 })
    s = run(s, { type: 'undo' }, { type: 'undo' })
    expect(s.doc.pins).toBe(p0)
    s = run(s, { type: 'redo' })
    expect(s.doc.pins).toHaveLength(4)
  })

  it('records shared filter edits', () => {
    let s = initDocState(emptyDoc())
    const f1: SharedFilters = { 'a.csv': [flt('x')] }
    s = docReducer(s, { type: 'editFilters', update: () => f1, at: 0 })
    expect(s.doc.filters).toBe(f1)
    expect(peekUndo(s.history)?.label).toBe('Add dashboard filter')
    s = docReducer(s, { type: 'undo' })
    expect(s.doc.filters).toEqual({})
    expect(docReducer(s, { type: 'editFilters', update: s.doc.filters, at: 1 })).toBe(s)
  })

  it('coalesces typing into one title edit and undoes all of it at once', () => {
    const p0 = [pin('p1', { title: 'Old' })]
    let s = initDocState({ ...emptyDoc(), pins: p0 })
    for (const [i, t] of ['Ol', 'Ola', 'Olaf'].entries()) {
      s = docReducer(s, { type: 'editPins', update: (p) => p.map((x) => ({ ...x, title: t })) as DashItem[], at: i * 200 })
    }
    expect(s.history.past).toHaveLength(1)
    expect(s.history.past[0].label).toBe('Rename chart')
    s = docReducer(s, { type: 'undo' })
    expect(s.doc.pins).toBe(p0)
  })

  it('drops the entry when typing is erased back to the original', () => {
    const p0 = [text('t1', { text: '' })]
    let s = initDocState({ ...emptyDoc(), pins: p0 })
    s = run(
      s,
      { type: 'editPins', update: [text('t1', { text: 'a' })], at: 0 },
      { type: 'editPins', update: [text('t1', { text: '' })], at: 100 }
    )
    expect(canUndo(s.history)).toBe(false)
    expect(s.doc.pins[0]).toEqual(p0[0])
  })

  it('does not merge typing into different items', () => {
    const p0 = [text('t1'), text('t2')]
    let s = initDocState({ ...emptyDoc(), pins: p0 })
    s = run(
      s,
      { type: 'editPins', update: [text('t1', { text: 'a' }), p0[1]], at: 0 },
      { type: 'editPins', update: [text('t1', { text: 'a' }), text('t2', { text: 'b' })], at: 50 }
    )
    expect(s.history.past).toHaveLength(2)
  })
})

describe('docReducer: external, forgetDataset, reset', () => {
  it('an external write that adds spec C keeps A history', () => {
    const a0 = spec('A')
    let s = initDocState({ specs: { A: a0 }, pins: [], filters: {} })
    s = docReducer(s, { type: 'editSpec', spec: spec('A', { chart: 'line' }), at: 0 })
    const c = spec('C')
    s = docReducer(s, { type: 'external', update: (d) => ({ specs: { ...d.specs, C: c } }) })
    expect(s.doc.specs.C).toBe(c)
    expect(canUndo(s.history)).toBe(true)
    s = docReducer(s, { type: 'undo' })
    expect(s.doc.specs.A).toBe(a0)
    expect(s.doc.specs.C).toBe(c)
  })

  it('undo after an external added a dataset does not remove its spec (autosave guard)', () => {
    let s = initDocState({ specs: { A: spec('A') }, pins: [], filters: {} })
    s = docReducer(s, { type: 'editSpec', spec: spec('A', { chart: 'line' }), at: 0 })
    s = docReducer(s, { type: 'external', update: (d) => ({ specs: { ...d.specs, B: spec('B') } }) })
    s = docReducer(s, { type: 'undo' })
    expect(Object.keys(s.doc.specs).sort()).toEqual(['A', 'B'])
    expect(canUndo(s.history)).toBe(false)
  })

  it('an external write to pins drops pins entries but not spec entries', () => {
    let s = initDocState({ specs: { A: spec('A') }, pins: [pin('p1')], filters: {} })
    s = run(
      s,
      { type: 'editSpec', spec: spec('A', { chart: 'line' }), at: 0 },
      { type: 'editPins', update: (p) => [...p, pin('p2')], at: 1 },
      { type: 'undo' } // a pins entry now sits in future
    )
    expect(canRedo(s.history)).toBe(true)
    const remapped = [pin('p1', { path: 'moved.csv' })]
    s = docReducer(s, { type: 'external', update: () => ({ pins: remapped }) })
    expect(s.doc.pins).toBe(remapped)
    expect(s.history.past.map((e) => e.changes[0].slot)).toEqual(['spec:A'])
    expect(canRedo(s.history)).toBe(false)
  })

  it('an external write to a spec drops only that dataset history', () => {
    let s = initDocState({ specs: { A: spec('A'), B: spec('B') }, pins: [], filters: {} })
    s = run(
      s,
      { type: 'editSpec', spec: spec('A', { chart: 'line' }), at: 0 },
      { type: 'editSpec', spec: spec('B', { chart: 'line' }), at: 1 }
    )
    s = docReducer(s, { type: 'external', update: (d) => ({ specs: { ...d.specs, A: spec('A', { x: 'Other' }) } }) })
    expect(s.history.past.map((e) => e.changes[0].slot)).toEqual(['spec:B'])
  })

  it('an external write that removes a spec key drops its history', () => {
    let s = initDocState({ specs: { A: spec('A'), B: spec('B') }, pins: [], filters: {} })
    s = docReducer(s, { type: 'editSpec', spec: spec('A', { chart: 'line' }), at: 0 })
    s = docReducer(s, { type: 'external', update: (d) => ({ specs: { B: d.specs.B } }) })
    expect(canUndo(s.history)).toBe(false)
  })

  it('an external write that changes nothing returns the same state', () => {
    const s = initDocState({ specs: { A: spec('A') }, pins: [], filters: {} })
    expect(docReducer(s, { type: 'external', update: () => ({}) })).toBe(s)
    expect(docReducer(s, { type: 'external', update: (d) => ({ specs: d.specs, pins: d.pins }) })).toBe(s)
  })

  it('forgetDataset drops that dataset only, even when the spec object did not change', () => {
    let s = initDocState({ specs: { A: spec('A'), B: spec('B') }, pins: [pin('p1')], filters: {} })
    s = run(
      s,
      { type: 'editSpec', spec: spec('A', { chart: 'line' }), at: 0 },
      { type: 'editSpec', spec: spec('B', { chart: 'line' }), at: 1 },
      { type: 'editPins', update: (p) => [...p, pin('p2')], at: 2 }
    )
    const doc = s.doc
    s = docReducer(s, { type: 'forgetDataset', datasetId: 'A' })
    expect(s.doc).toBe(doc)
    expect(s.history.past.map((e) => e.changes[0].slot)).toEqual(['spec:B', 'pins'])
    const same = docReducer(s, { type: 'forgetDataset', datasetId: 'Z' })
    expect(same).toBe(s)
  })

  it('reset replaces the doc, empties the history and keeps the limit', () => {
    let s = initDocState({ specs: { A: spec('A') }, pins: [], filters: {} }, 7)
    s = docReducer(s, { type: 'editSpec', spec: spec('A', { chart: 'line' }), at: 0 })
    const next: UndoDoc = { specs: { Z: spec('Z') }, pins: [pin('p9')], filters: { k: [flt('f')] } }
    s = docReducer(s, { type: 'reset', doc: next })
    expect(s.doc).toBe(next)
    expect(s.history.past).toHaveLength(0)
    expect(s.history.future).toHaveLength(0)
    expect(s.history.limit).toBe(7)
  })

  it('caps the history at the limit', () => {
    let s = initDocState({ specs: { A: spec('A') }, pins: [], filters: {} }, 3)
    for (let i = 0; i < 5; i++) s = docReducer(s, { type: 'editSpec', spec: spec('A', { limit: i }), at: i })
    expect(s.history.past).toHaveLength(3)
  })

  it('undo, redo and seal on an empty history return the same state', () => {
    const s = initDocState(emptyDoc())
    expect(docReducer(s, { type: 'undo' })).toBe(s)
    expect(docReducer(s, { type: 'redo' })).toBe(s)
    expect(docReducer(s, { type: 'seal' })).toBe(s)
  })

  it('exposes labels for the tooltip through the history', () => {
    let s = initDocState({ specs: { A: spec('A') }, pins: [], filters: {} })
    s = docReducer(s, { type: 'editSpec', spec: spec('A', { chart: 'line' }), at: 0 })
    expect(peekUndo(s.history)?.label).toBe('Change chart type')
    s = docReducer(s, { type: 'undo' })
    expect(peekRedo(s.history)?.label).toBe('Change chart type')
  })
})

describe('docReducer: purity', () => {
  it('gives deep-equal output for the same input and never mutates it', () => {
    const base = freezeDeep(initDocState({ specs: { A: spec('A') }, pins: [pin('p1'), pin('p2')], filters: {} }))
    const actions: DocAction[] = freezeDeep([
      { type: 'editSpec', spec: spec('A', { chart: 'line' }), at: 0 },
      { type: 'editPins', update: (p: DashItem[]) => [...p].reverse(), at: 1 },
      { type: 'editFilters', update: { 'a.csv': [flt('f')] }, at: 2 },
      { type: 'undo' },
      { type: 'redo' },
      { type: 'seal' },
      { type: 'external', update: (d: UndoDoc) => ({ specs: { ...d.specs, B: spec('B') } }) },
      { type: 'forgetDataset', datasetId: 'A' }
    ] as DocAction[])
    let s1 = base
    let s2 = base
    for (const a of actions) {
      s1 = freezeDeep(docReducer(s1, a))
      s2 = freezeDeep(docReducer(s2, a))
      expect(s2).toEqual(s1)
    }
    const reset = docReducer(s1, { type: 'reset', doc: emptyDoc() })
    expect(reset.history.past).toHaveLength(0)
    // The base state is still what it was.
    expect(base.doc.pins.map((p) => p.id)).toEqual(['p1', 'p2'])
    expect(base.history.past).toHaveLength(0)
  })
})

describe('describeChange', () => {
  const s0 = spec('A')

  it('spec: opacity (grouped per dataset, 500 ms)', () => {
    expect(describeChange('spec:A', s0, { ...s0, opacity: 0.5 })).toEqual({
      label: 'Change bubble opacity',
      group: 'opacity:A',
      windowMs: 500
    })
  })

  it('spec: chart type, even when it also re-maps fields', () => {
    expect(describeChange('spec:A', s0, { ...s0, chart: 'line' }).label).toBe('Change chart type')
    expect(describeChange('spec:A', s0, { ...s0, chart: 'line', x: 'Date', agg: 'count' }).label).toBe('Change chart type')
    expect(describeChange('spec:A', s0, { ...s0, chart: 'line' }).group).toBeUndefined()
  })

  it('spec: filters', () => {
    expect(describeChange('spec:A', s0, { ...s0, filters: [flt('a')] }).label).toBe('Add filter')
    const two = { ...s0, filters: [flt('a'), flt('b')] }
    expect(describeChange('spec:A', two, { ...s0, filters: [flt('a')] }).label).toBe('Remove filter')
    expect(describeChange('spec:A', two, { ...s0, filters: [] }).label).toBe('Clear filters')
    expect(describeChange('spec:A', two, { ...s0, filters: [flt('a'), flt('b', 'y')] }).label).toBe('Change filters')
  })

  it('spec: fields', () => {
    expect(describeChange('spec:A', s0, { ...s0, x: 'Other' }).label).toBe('Change fields')
    expect(describeChange('spec:A', s0, { ...s0, y: 'Other' }).label).toBe('Change fields')
    expect(describeChange('spec:A', s0, { ...s0, color: 'Type' }).label).toBe('Change fields')
    expect(describeChange('spec:A', s0, { ...s0, size: 'Amount' }).label).toBe('Change fields')
    expect(describeChange('spec:A', s0, { ...s0, wells: { levels: ['a'] } }).label).toBe('Change fields')
    expect(describeChange('spec:A', s0, { ...s0, x: 'Date', y: 'Count' }).label).toBe('Change fields')
  })

  it('spec: aggregate, sort and date grouping', () => {
    expect(describeChange('spec:A', s0, { ...s0, agg: 'avg' }).label).toBe('Change aggregate')
    expect(describeChange('spec:A', s0, { ...s0, sort: 'label' as ChartSpec['sort'] }).label).toBe('Change sort')
    expect(describeChange('spec:A', s0, { ...s0, timeBin: 'year' }).label).toBe('Change date grouping')
  })

  it('spec: trend line and reference lines (typing a level groups into one entry)', () => {
    expect(describeChange('spec:A', s0, { ...s0, trend: true }).label).toBe('Change trend line')
    expect(describeChange('spec:A', s0, { ...s0, forecast: true }).label).toBe('Change forecast')
    const lines = describeChange('spec:A', s0, { ...s0, refLines: [{ kind: 'average' }] })
    expect(lines).toEqual({ label: 'Change reference lines', group: 'refLines:A', windowMs: 500 })
  })
  it('spec: anything else or several at once is Edit chart', () => {
    expect(describeChange('spec:A', s0, { ...s0, limit: 5 }).label).toBe('Edit chart')
    expect(describeChange('spec:A', s0, { ...s0, agg: 'avg', timeBin: 'year' }).label).toBe('Edit chart')
    expect(describeChange('spec:A', s0, { ...s0, agg: 'avg', filters: [flt('a')] }).label).toBe('Edit chart')
    expect(describeChange('spec:A', undefined, undefined).label).toBe('Edit chart')
  })

  it('pins: add', () => {
    const before = [pin('p1')]
    expect(describeChange(PINS_SLOT, before, [...before, pin('p2')]).label).toBe('Pin chart')
    expect(describeChange(PINS_SLOT, before, [...before, text('t', { style: 'heading' })]).label).toBe('Add heading')
    expect(describeChange(PINS_SLOT, before, [...before, text('t')]).label).toBe('Add text')
  })

  it('pins: remove', () => {
    const before = [pin('p1', { title: 'Sales' }), text('t1')]
    expect(describeChange(PINS_SLOT, before, [before[1]]).label).toBe('Remove “Sales”')
    expect(describeChange(PINS_SLOT, before, [before[0]]).label).toBe('Remove text block')
  })

  it('pins: a reorder that moves one card two or more places names that card and groups by it', () => {
    const p = [pin('p1', { title: 'One' }), pin('p2', { title: 'Two' }), pin('p3', { title: 'Three' })]
    expect(describeChange(PINS_SLOT, p, [p[1], p[2], p[0]])).toEqual({
      label: 'Move “One”',
      group: 'move:p1',
      windowMs: 1000
    })
    expect(describeChange(PINS_SLOT, p, [p[2], p[0], p[1]])).toEqual({
      label: 'Move “Three”',
      group: 'move:p3',
      windowMs: 1000
    })
    // four cards: the third jumps to the front (distance 2)
    const q = [...p, pin('p4', { title: 'Four' })]
    expect(describeChange(PINS_SLOT, q, [q[2], q[0], q[1], q[3]]).label).toBe('Move “Three”')
  })

  it('pins: a one-place move is a swap, so it gets a neutral label and group whichever direction or card', () => {
    const p = [pin('a', { title: 'T-a' }), pin('b', { title: 'T-b' }), pin('c', { title: 'T-c' })]
    const neutral = { label: 'Reorder dashboard', group: 'reorder', windowMs: 1000 }
    // c up (the reviewer's case: it used to be named after the neighbour, Move “T-b”)
    expect(describeChange(PINS_SLOT, p, [p[0], p[2], p[1]])).toEqual(neutral)
    // a down, b up, b down, a/b swapped at the top, in a longer list
    expect(describeChange(PINS_SLOT, p, [p[1], p[0], p[2]])).toEqual(neutral)
    const q = [...p, pin('d', { title: 'T-d' })]
    expect(describeChange(PINS_SLOT, q, [q[0], q[2], q[1], q[3]])).toEqual(neutral)
    // two pairs swapped at once: no single mover either
    expect(describeChange(PINS_SLOT, q, [q[1], q[0], q[3], q[2]])).toEqual(neutral)
    // text blocks swap neutrally too
    const t = [text('t1'), p[0]]
    expect(describeChange(PINS_SLOT, t, [t[1], t[0]])).toEqual(neutral)
  })

  it('pins: 3-card rotations name the card that travelled two places', () => {
    const p = [pin('a', { title: 'T-a' }), pin('b', { title: 'T-b' }), pin('c', { title: 'T-c' })]
    expect(describeChange(PINS_SLOT, p, [p[1], p[2], p[0]])).toEqual({ label: 'Move “T-a”', group: 'move:a', windowMs: 1000 }) // abc → bca
    expect(describeChange(PINS_SLOT, p, [p[2], p[0], p[1]])).toEqual({ label: 'Move “T-c”', group: 'move:c', windowMs: 1000 }) // abc → cab
  })

  it('pins: one item changed', () => {
    const p = [pin('p1'), text('t1')]
    expect(describeChange(PINS_SLOT, p, [pin('p1', { layout: { w: 'full' } }), p[1]]).label).toBe('Resize card')
    expect(describeChange(PINS_SLOT, p, [p[0], text('t1', { layout: { h: 'tall' } })]).label).toBe('Resize card')
    expect(describeChange(PINS_SLOT, p, [pin('p1', { title: 'New' }), p[1]])).toEqual({
      label: 'Rename chart',
      group: 'text:p1',
      windowMs: 1000
    })
    expect(describeChange(PINS_SLOT, p, [p[0], text('t1', { text: 'hi' })])).toEqual({
      label: 'Edit text',
      group: 'text:t1',
      windowMs: 1000
    })
    expect(describeChange(PINS_SLOT, p, [p[0], text('t1', { style: 'heading' })]).label).toBe('Change text style')
    expect(describeChange(PINS_SLOT, p, [pin('p1', { inheritFilters: false }), p[1]]).label).toBe('Toggle dashboard filters')
    expect(describeChange(PINS_SLOT, p, [pin('p1', { click: 'highlight' }), p[1]]).label).toBe('Change click action')
  })

  it('pins: otherwise Edit dashboard', () => {
    const p = [pin('p1'), pin('p2')]
    expect(describeChange(PINS_SLOT, p, [pin('p1', { title: 'a', layout: { w: 'full' } }), p[1]]).label).toBe('Edit dashboard')
    expect(describeChange(PINS_SLOT, p, [pin('p1', { title: 'a' }), pin('p2', { title: 'b' })]).label).toBe('Edit dashboard')
    expect(describeChange(PINS_SLOT, p, [pin('p9'), p[1]]).label).toBe('Edit dashboard')
    expect(describeChange(PINS_SLOT, p, []).label).toBe('Edit dashboard')
    expect(describeChange(PINS_SLOT, undefined, null).label).toBe('Edit dashboard')
  })

  it('filters', () => {
    const none: SharedFilters = {}
    const one: SharedFilters = { 'a.csv': [flt('f')] }
    const two: SharedFilters = { 'a.csv': [flt('f')], 'b.csv': [flt('g')] }
    expect(describeChange(FILTERS_SLOT, none, one).label).toBe('Add dashboard filter')
    expect(describeChange(FILTERS_SLOT, two, one).label).toBe('Remove dashboard filter')
    expect(describeChange(FILTERS_SLOT, one, { 'a.csv': [flt('f', 'y')] }).label).toBe('Change dashboard filters')
    expect(describeChange(FILTERS_SLOT, one, one).windowMs).toBe(0)
  })
})

describe('keyboard reorder (arrow keys on the handle) is one undo step', () => {
  const ids = (items: DashItem[]): string => items.map((i) => i.id).join('')
  const start = (): DocState => initDocState({ specs: {}, pins: [pin('a', { title: 'T-a' }), pin('b', { title: 'T-b' }), pin('c', { title: 'T-c' })], filters: {} })
  const press = (s: DocState, id: string, dir: -1 | 1, at: number): DocState => docReducer(s, { type: 'editPins', update: (items) => moveBy(items, id, dir), at })

  it('ArrowUp twice on the third card: one entry with a neutral label, one undo restores the start', () => {
    let s = press(press(start(), 'c', -1, 0), 'c', -1, 150)
    expect(ids(s.doc.pins)).toBe('cab')
    expect(s.history.past).toHaveLength(1)
    expect(s.history.past[0].label).toBe('Reorder dashboard')
    expect(s.history.past[0].group).toBe('reorder')
    s = docReducer(s, { type: 'undo' })
    expect(ids(s.doc.pins)).toBe('abc')
    expect(canUndo(s.history)).toBe(false)
    s = docReducer(s, { type: 'redo' })
    expect(ids(s.doc.pins)).toBe('cab')
  })

  it('ArrowDown twice on the first card: one entry with a neutral label', () => {
    let s = press(press(start(), 'a', 1, 0), 'a', 1, 150)
    expect(ids(s.doc.pins)).toBe('bca')
    expect(s.history.past).toHaveLength(1)
    expect(s.history.past[0].label).toBe('Reorder dashboard')
    s = docReducer(s, { type: 'undo' })
    expect(ids(s.doc.pins)).toBe('abc')
  })

  it('a single press in either direction is neutral and named the same', () => {
    const up = press(start(), 'c', -1, 0)
    const down = press(start(), 'a', 1, 0)
    expect(up.history.past[0].label).toBe('Reorder dashboard')
    expect(down.history.past[0].label).toBe('Reorder dashboard')
    expect(ids(up.doc.pins)).toBe('acb')
    expect(ids(down.doc.pins)).toBe('bac')
  })

  it('up then down on the same card inside the window cancels out and leaves no entry', () => {
    const s = press(press(start(), 'c', -1, 0), 'c', 1, 100)
    expect(ids(s.doc.pins)).toBe('abc')
    expect(s.history.past).toHaveLength(0)
  })

  it('presses more than a second apart are separate steps', () => {
    let s = press(press(start(), 'c', -1, 0), 'c', -1, 1500)
    expect(s.history.past).toHaveLength(2)
    s = docReducer(s, { type: 'undo' })
    expect(ids(s.doc.pins)).toBe('acb')
  })

  it('a backwards clock jump between two presses does not merge them', () => {
    const s = press(press(start(), 'c', -1, 100000), 'c', -1, 0)
    expect(s.history.past).toHaveLength(2)
  })

  it('a move of two places (one drag from the end to the front) is one named step, and a following swap is a separate step', () => {
    let s = docReducer(start(), { type: 'editPins', update: (items) => [items[2], items[0], items[1]], at: 0 })
    expect(s.history.past[0].label).toBe('Move “T-c”')
    s = press(s, 'a', 1, 10)
    expect(s.history.past).toHaveLength(2)
    expect(s.history.past[1].label).toBe('Reorder dashboard')
  })
})
