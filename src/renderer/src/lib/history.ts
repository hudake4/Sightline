// A generic, pure undo stack (issue #63). No React, Electron or DOM: it is only data in, data out, so it is
// tested in lib/history.test.ts. The Sightline-specific document and reducer built on it are in undoDoc.ts.
//
// Every function returns a new History and never mutates its input. Time is passed in by the caller
// (`NewEntry.at`); nothing here reads a clock.

export type SlotKey = string

/** Where an edit was made, so undo can take the user back to that view. */
export interface Where {
  tab: 'explore' | 'dashboard'
  datasetId?: string
}

/** One slot of the document going from `before` to `after`. Values are shared references, never copies. */
export interface Change {
  readonly slot: SlotKey
  readonly before: unknown
  readonly after: unknown
}

export interface Entry {
  readonly changes: readonly Change[]
  /** e.g. "Change chart type"; shown as "Undo Change chart type". */
  readonly label: string
  readonly where: Where
  /** Coalescing key: consecutive edits with the same group merge while they are close in time. */
  readonly group?: string
  readonly windowMs: number
  /** Timestamp (ms) of the last change merged into this entry. */
  readonly at: number
  /** A sealed entry accepts no more merges. */
  readonly sealed: boolean
}

export type NewEntry = Omit<Entry, 'sealed'>

export interface History {
  /** Oldest first; the last element is the next undo. */
  readonly past: readonly Entry[]
  /** The last element is the next redo. */
  readonly future: readonly Entry[]
  readonly limit: number
}

export const HISTORY_LIMIT = 100

export function createHistory(limit: number = HISTORY_LIMIT): History {
  return { past: [], future: [], limit: Math.max(1, Math.floor(limit)) }
}

/**
 * Structural equality for JSON-like values. `===` short-circuits at every level, and an `undefined` property equals a
 * missing one (object spreads leave `x: undefined` behind). Arrays compare by position and are never equal to objects.
 */
export function deepEqual(a: unknown, b: unknown): boolean {
  if (a === b) return true
  if (typeof a === 'number' && typeof b === 'number') return a !== a && b !== b // NaN
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) return false
  const aIsArray = Array.isArray(a)
  if (aIsArray !== Array.isArray(b)) return false
  if (aIsArray) {
    const x = a as unknown[]
    const y = b as unknown[]
    if (x.length !== y.length) return false
    for (let i = 0; i < x.length; i++) if (!deepEqual(x[i], y[i])) return false
    return true
  }
  const x = a as Record<string, unknown>
  const y = b as Record<string, unknown>
  for (const k of Object.keys(x)) if (!deepEqual(x[k], y[k])) return false
  for (const k of Object.keys(y)) if (!(k in x) && y[k] !== undefined) return false
  return true
}

function isNoop(changes: readonly Change[]): boolean {
  return changes.every((c) => deepEqual(c.before, c.after))
}

/** The earlier entry's `before` and the later entry's `after` for every slot, in first-seen order. */
function mergeChanges(older: readonly Change[], newer: readonly Change[]): Change[] {
  const merged: Change[] = older.map((c) => {
    const later = newer.find((n) => n.slot === c.slot)
    return later ? { slot: c.slot, before: c.before, after: later.after } : c
  })
  for (const n of newer) if (!older.some((c) => c.slot === n.slot)) merged.push(n)
  return merged
}

/**
 * Push a new entry, or merge it into the top of `past` (same group, top not sealed, gap since the last merged change
 * within `windowMs`). A merge keeps the top's `before`, takes the new `after` and `label`, and moves `at` forward, so
 * a steady drag extends one entry. A merge that ends where it started removes the entry. Any recorded edit clears
 * `future`. The oldest entries beyond `limit` are dropped. An entry whose changes are all no-ops returns `h` itself.
 */
export function record(h: History, entry: NewEntry): History {
  if (isNoop(entry.changes)) return h
  const top = h.past[h.past.length - 1]
  if (
    top !== undefined &&
    entry.group !== undefined &&
    top.group === entry.group &&
    !top.sealed &&
    // A negative gap means the clock went backwards: the two edits cannot be judged to be one gesture, so they do not merge.
    entry.at >= top.at &&
    entry.at - top.at <= entry.windowMs
  ) {
    const changes = mergeChanges(top.changes, entry.changes)
    const before = h.past.slice(0, -1)
    if (isNoop(changes)) return { ...h, past: before, future: [] }
    const merged: Entry = { ...entry, changes, sealed: false }
    return { ...h, past: [...before, merged], future: [] }
  }
  const past = [...h.past, { ...entry, sealed: false }]
  return { ...h, past: past.length > h.limit ? past.slice(past.length - h.limit) : past, future: [] }
}

/** Stop the top entry from absorbing further changes. The same object when there is nothing to seal. */
export function seal(h: History): History {
  const top = h.past[h.past.length - 1]
  if (top === undefined || top.sealed) return h
  return { ...h, past: [...h.past.slice(0, -1), { ...top, sealed: true }] }
}

/** Moves the top of `past` to `future`; the caller applies each `change.before`. Seals the new top. null when empty. */
export function undo(h: History): { history: History; entry: Entry } | null {
  const entry = h.past[h.past.length - 1]
  if (entry === undefined) return null
  const sealed = seal({ ...h, past: h.past.slice(0, -1) })
  return { history: { ...sealed, future: [...h.future, entry] }, entry }
}

/** Moves the top of `future` back to `past` (sealed, so the next edit starts a new entry); the caller applies `after`. */
export function redo(h: History): { history: History; entry: Entry } | null {
  const top = h.future[h.future.length - 1]
  if (top === undefined) return null
  const entry: Entry = top.sealed ? top : { ...top, sealed: true }
  return { history: { ...h, past: [...h.past, entry], future: h.future.slice(0, -1) }, entry }
}

/** Removes every past and future entry that has a change in a slot `drop` matches. Same object when none match. */
export function forget(h: History, drop: (slot: SlotKey) => boolean): History {
  const keep = (e: Entry): boolean => !e.changes.some((c) => drop(c.slot))
  const past = h.past.filter(keep)
  const future = h.future.filter(keep)
  if (past.length === h.past.length && future.length === h.future.length) return h
  return { ...h, past, future }
}

export function canUndo(h: History): boolean {
  return h.past.length > 0
}

export function canRedo(h: History): boolean {
  return h.future.length > 0
}

export function peekUndo(h: History): Entry | undefined {
  return h.past[h.past.length - 1]
}

export function peekRedo(h: History): Entry | undefined {
  return h.future[h.future.length - 1]
}
