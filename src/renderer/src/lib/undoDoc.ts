// The undoable Sightline document and its reducer (issue #63). Pure: no React, Electron or DOM, and only type
// imports from app modules (lib/state.ts has a runtime import of shared code). The generic stack is in history.ts.
//
// The document is three keyed slots, so an entry restores only what it changed and a non-undoable write elsewhere
// (loading a dataset, refresh) is never rolled back by an undo:
//   spec:<datasetId> -> doc.specs[datasetId]    pins -> doc.pins    filters -> doc.filters

import type { ChartSpec } from '../../../shared/types'
import type { TextBlock } from './dashLayout'
import type { DashItem } from './state'
import type { SharedFilters } from './sharedFilters'
import {
  createHistory,
  deepEqual,
  forget,
  record,
  redo,
  seal,
  undo,
  type Entry,
  type History,
  type SlotKey,
  type Where
} from './history'

export interface UndoDoc {
  specs: Record<string, ChartSpec>
  pins: DashItem[]
  filters: SharedFilters
}

export interface DocState {
  doc: UndoDoc
  history: History
}

export const PINS_SLOT = 'pins'
export const FILTERS_SLOT = 'filters'
const SPEC_PREFIX = 'spec:'

export function specSlot(datasetId: string): SlotKey {
  return `${SPEC_PREFIX}${datasetId}`
}

function datasetOf(slot: SlotKey): string | undefined {
  return slot.startsWith(SPEC_PREFIX) ? slot.slice(SPEC_PREFIX.length) : undefined
}

/** Where a slot is edited: a spec in its dataset's Explore view, everything else on the dashboard. */
export function whereOf(slot: SlotKey): Where {
  const datasetId = datasetOf(slot)
  return datasetId === undefined ? { tab: 'dashboard' } : { tab: 'explore', datasetId }
}

export function readSlot(doc: UndoDoc, slot: SlotKey): unknown {
  if (slot === PINS_SLOT) return doc.pins
  if (slot === FILTERS_SLOT) return doc.filters
  const id = datasetOf(slot)
  return id === undefined ? undefined : doc.specs[id]
}

/** A new document with one slot replaced. A spec value of `undefined` deletes the key. Unknown slots are ignored. */
export function writeSlot(doc: UndoDoc, slot: SlotKey, value: unknown): UndoDoc {
  if (slot === PINS_SLOT) return { ...doc, pins: value as DashItem[] }
  if (slot === FILTERS_SLOT) return { ...doc, filters: value as SharedFilters }
  const id = datasetOf(slot)
  if (id === undefined) return doc
  if (value === undefined) {
    const { [id]: _removed, ...rest } = doc.specs
    return { ...doc, specs: rest }
  }
  return { ...doc, specs: { ...doc.specs, [id]: value as ChartSpec } }
}

// ---------------------------------------------------------------------------------------------------------------
// Labels and coalescing

export interface ChangeInfo {
  label: string
  group?: string
  windowMs: number
}

const FIELD_KEYS = new Set(['x', 'y', 'color', 'size', 'wells'])

function changedKeys(a: object | undefined, b: object | undefined): string[] {
  const x = (a ?? {}) as Record<string, unknown>
  const y = (b ?? {}) as Record<string, unknown>
  const keys = new Set([...Object.keys(x), ...Object.keys(y)])
  return [...keys].filter((k) => !deepEqual(x[k], y[k]))
}

function describeSpec(datasetId: string, before: unknown, after: unknown): ChangeInfo {
  const keys = changedKeys(before as ChartSpec | undefined, after as ChartSpec | undefined)
  const edit: ChangeInfo = { label: 'Edit chart', windowMs: 0 }
  if (keys.length === 0) return edit
  if (keys.length === 1 && keys[0] === 'opacity') {
    return { label: 'Change bubble opacity', group: `opacity:${datasetId}`, windowMs: 500 }
  }
  // Switching the chart type also re-maps fields, so the type is what the user did.
  if (keys.includes('chart')) return { label: 'Change chart type', windowMs: 0 }
  if (keys.length === 1) {
    const key = keys[0]
    if (key === 'filters') {
      const b = (before as ChartSpec | undefined)?.filters ?? []
      const a = (after as ChartSpec | undefined)?.filters ?? []
      if (a.length > b.length) return { label: 'Add filter', windowMs: 0 }
      if (a.length === 0) return { label: 'Clear filters', windowMs: 0 }
      if (a.length < b.length) return { label: 'Remove filter', windowMs: 0 }
      return { label: 'Change filters', windowMs: 0 }
    }
    if (FIELD_KEYS.has(key)) return { label: 'Change fields', windowMs: 0 }
    if (key === 'agg') return { label: 'Change aggregate', windowMs: 0 }
    if (key === 'sort') return { label: 'Change sort', windowMs: 0 }
    if (key === 'trend') return { label: 'Change trend line', windowMs: 0 }
    if (key === 'forecast') return { label: 'Change forecast', windowMs: 0 }
    // Typing a constant's level is a run of edits; they undo together.
    if (key === 'refLines') return { label: 'Change reference lines', group: `refLines:${datasetId}`, windowMs: 500 }
    if (key === 'timeBin') return { label: 'Change date grouping', windowMs: 0 }
    return edit
  }
  // Several fields at once (e.g. drop on X and Y) are still field edits; anything mixed is a plain chart edit.
  if (keys.every((k) => FIELD_KEYS.has(k))) return { label: 'Change fields', windowMs: 0 }
  return edit
}

/** Pins have no kind; only text blocks do (the same test as dashLayout's isTextBlock, without its runtime import). */
function isText(item: DashItem): item is TextBlock {
  return (item as { kind?: string }).kind === 'text'
}

function itemName(item: DashItem): string {
  if (isText(item)) return 'text block'
  return item.title ? `“${item.title}”` : 'chart'
}

function describePins(before: unknown, after: unknown): ChangeInfo {
  const edit: ChangeInfo = { label: 'Edit dashboard', windowMs: 0 }
  if (!Array.isArray(before) || !Array.isArray(after)) return edit
  const b = before as DashItem[]
  const a = after as DashItem[]
  const bIds = new Set(b.map((i) => i.id))
  const aIds = new Set(a.map((i) => i.id))
  if (bIds.size !== b.length || aIds.size !== a.length) return edit

  if (a.length === b.length + 1 && b.every((i) => aIds.has(i.id))) {
    const added = a.find((i) => !bIds.has(i.id))
    if (added === undefined) return edit
    if (!isText(added)) return { label: 'Pin chart', windowMs: 0 }
    return { label: added.style === 'heading' ? 'Add heading' : 'Add text', windowMs: 0 }
  }
  if (a.length === b.length - 1 && a.every((i) => bIds.has(i.id))) {
    const removed = b.find((i) => !aIds.has(i.id))
    if (removed === undefined) return edit
    return { label: isText(removed) ? 'Remove text block' : `Remove ${itemName(removed)}`, windowMs: 0 }
  }
  if (a.length !== b.length || !b.every((i) => aIds.has(i.id))) return edit

  if (b.some((item, i) => a[i].id !== item.id)) {
    // Moving one card k places shifts k cards by one place each, so the mover is the card whose position changed the most,
    // but only when that is unique (k >= 2). A one-place move, such as one arrow-key press or a drag onto a neighbour, is a
    // swap: the mover and its neighbour changed by the same amount and which one the user "moved" is not recoverable. That
    // case gets a neutral label and group, so the same gesture repeated in either direction (ArrowUp twice, or Up then Down)
    // is named the same and merges into one undo step instead of depending on which neighbour ended up first.
    let mover: DashItem | null = null
    let top = 0
    let ties = 0
    for (let i = 0; i < b.length; i++) {
      const delta = Math.abs(a.findIndex((x) => x.id === b[i].id) - i)
      if (delta > top) {
        mover = b[i]
        top = delta
        ties = 1
      } else if (delta === top) ties++
    }
    if (mover === null || ties > 1) return { label: 'Reorder dashboard', group: 'reorder', windowMs: 1000 }
    return { label: `Move ${itemName(mover)}`, group: `move:${mover.id}`, windowMs: 1000 }
  }

  const changed = a.filter((item, i) => item !== b[i] && !deepEqual(item, b[i]))
  if (changed.length !== 1) return edit
  const item = changed[0]
  const keys = changedKeys(b.find((x) => x.id === item.id), item)
  if (keys.length !== 1) return edit
  switch (keys[0]) {
    case 'layout':
      return { label: 'Resize card', windowMs: 0 }
    case 'title':
      return { label: 'Rename chart', group: `text:${item.id}`, windowMs: 1000 }
    case 'text':
      return { label: 'Edit text', group: `text:${item.id}`, windowMs: 1000 }
    case 'style':
      return { label: 'Change text style', windowMs: 0 }
    case 'inheritFilters':
      return { label: 'Toggle dashboard filters', windowMs: 0 }
    case 'click':
      return { label: 'Change click action', windowMs: 0 }
    default:
      return edit
  }
}

function countFilters(f: unknown): number {
  if (f === null || typeof f !== 'object') return 0
  let n = 0
  for (const list of Object.values(f as SharedFilters)) n += Array.isArray(list) ? list.length : 0
  return n
}

function describeFilters(before: unknown, after: unknown): ChangeInfo {
  const b = countFilters(before)
  const a = countFilters(after)
  if (a > b) return { label: 'Add dashboard filter', windowMs: 0 }
  if (a < b) return { label: 'Remove dashboard filter', windowMs: 0 }
  return { label: 'Change dashboard filters', windowMs: 0 }
}

/** Label, coalescing group and window for one change. WP-B shows the label and never picks groups itself. */
export function describeChange(slot: SlotKey, before: unknown, after: unknown): ChangeInfo {
  const datasetId = datasetOf(slot)
  if (datasetId !== undefined) return describeSpec(datasetId, before, after)
  if (slot === PINS_SLOT) return describePins(before, after)
  if (slot === FILTERS_SLOT) return describeFilters(before, after)
  return { label: 'Edit', windowMs: 0 }
}

// ---------------------------------------------------------------------------------------------------------------
// Reducer

type Up<T> = T | ((prev: T) => T)

export type DocAction =
  | { type: 'editSpec'; spec: ChartSpec; at: number }
  | { type: 'editPins'; update: Up<DashItem[]>; at: number }
  | { type: 'editFilters'; update: Up<SharedFilters>; at: number }
  | { type: 'external'; update: (doc: UndoDoc) => Partial<UndoDoc> }
  | { type: 'forgetDataset'; datasetId: string }
  | { type: 'undo' }
  | { type: 'redo' }
  | { type: 'seal' }
  | { type: 'reset'; doc: UndoDoc }

export function initDocState(doc: UndoDoc, limit?: number): DocState {
  return { doc, history: createHistory(limit) }
}

function resolve<T>(update: Up<T>, prev: T): T {
  return typeof update === 'function' ? (update as (p: T) => T)(prev) : update
}

/** Write one slot and record the change. The doc follows the user's input even when the history treats it as a no-op. */
function edit(state: DocState, slot: SlotKey, after: unknown, at: number): DocState {
  const before = readSlot(state.doc, slot)
  if (before === after) return state
  const doc = writeSlot(state.doc, slot, after)
  const history = record(state.history, {
    changes: [{ slot, before, after }],
    where: whereOf(slot),
    at,
    ...describeChange(slot, before, after)
  })
  return { doc, history }
}

function apply(doc: UndoDoc, entry: Entry, side: 'before' | 'after'): UndoDoc {
  const changes = side === 'before' ? [...entry.changes].reverse() : entry.changes
  return changes.reduce((d, c) => writeSlot(d, c.slot, c[side]), doc)
}

/** Slots whose value differs by reference between two documents. */
function changedSlots(a: UndoDoc, b: UndoDoc): Set<SlotKey> {
  const slots = new Set<SlotKey>()
  if (a.pins !== b.pins) slots.add(PINS_SLOT)
  if (a.filters !== b.filters) slots.add(FILTERS_SLOT)
  if (a.specs !== b.specs) {
    for (const id of new Set([...Object.keys(a.specs), ...Object.keys(b.specs)])) {
      if (a.specs[id] !== b.specs[id]) slots.add(specSlot(id))
    }
  }
  return slots
}

/** Pure, so it is safe under StrictMode double invocation. Returns the same state object when nothing changed. */
export function docReducer(state: DocState, action: DocAction): DocState {
  switch (action.type) {
    case 'editSpec':
      return edit(state, specSlot(action.spec.datasetId), action.spec, action.at)
    case 'editPins':
      return edit(state, PINS_SLOT, resolve(action.update, state.doc.pins), action.at)
    case 'editFilters':
      return edit(state, FILTERS_SLOT, resolve(action.update, state.doc.filters), action.at)
    case 'external': {
      const patch = action.update(state.doc)
      const doc: UndoDoc = {
        specs: patch.specs ?? state.doc.specs,
        pins: patch.pins ?? state.doc.pins,
        filters: patch.filters ?? state.doc.filters
      }
      const changed = changedSlots(state.doc, doc)
      if (changed.size === 0) return state
      return { doc, history: forget(state.history, (s) => changed.has(s)) }
    }
    case 'forgetDataset': {
      const slot = specSlot(action.datasetId)
      const history = forget(state.history, (s) => s === slot)
      return history === state.history ? state : { ...state, history }
    }
    case 'undo': {
      const r = undo(state.history)
      return r === null ? state : { doc: apply(state.doc, r.entry, 'before'), history: r.history }
    }
    case 'redo': {
      const r = redo(state.history)
      return r === null ? state : { doc: apply(state.doc, r.entry, 'after'), history: r.history }
    }
    case 'seal': {
      const history = seal(state.history)
      return history === state.history ? state : { ...state, history }
    }
    case 'reset':
      return initDocState(action.doc, state.history.limit)
  }
}
