import { describe, expect, it } from 'vitest'
import {
  HISTORY_LIMIT,
  canRedo,
  canUndo,
  createHistory,
  deepEqual,
  forget,
  peekRedo,
  peekUndo,
  record,
  redo,
  seal,
  undo,
  type History,
  type NewEntry
} from './history.ts'

// Time is always passed in (`at`); there are no timers in these tests.
function entry(slot: string, before: unknown, after: unknown, extra: Partial<NewEntry> = {}): NewEntry {
  return {
    changes: [{ slot, before, after }],
    label: `Set ${slot}`,
    where: { tab: 'dashboard' },
    windowMs: 0,
    at: 0,
    ...extra
  }
}

/** Deep-freeze so any mutation by the code under test throws in strict mode. */
function freezeDeep<T>(v: T): T {
  if (v !== null && typeof v === 'object' && !Object.isFrozen(v)) {
    Object.freeze(v)
    for (const k of Object.keys(v)) freezeDeep((v as Record<string, unknown>)[k])
  }
  return v
}

describe('record / undo / redo', () => {
  it('round-trips record -> undo -> redo', () => {
    const h1 = record(createHistory(), entry('a', 1, 2))
    expect(canUndo(h1)).toBe(true)
    expect(canRedo(h1)).toBe(false)
    expect(peekUndo(h1)?.label).toBe('Set a')

    const u = undo(h1)
    expect(u).not.toBeNull()
    expect(u?.entry.changes[0]).toEqual({ slot: 'a', before: 1, after: 2 })
    expect(canUndo(u!.history)).toBe(false)
    expect(canRedo(u!.history)).toBe(true)
    expect(peekRedo(u!.history)?.label).toBe('Set a')

    const r = redo(u!.history)
    expect(r?.entry.changes[0]).toEqual({ slot: 'a', before: 1, after: 2 })
    expect(r!.history.past).toHaveLength(1)
    expect(r!.history.future).toHaveLength(0)
  })

  it('undoes in reverse order and redoes in order', () => {
    let h = createHistory()
    h = record(h, entry('a', 1, 2, { label: 'one' }))
    h = record(h, entry('a', 2, 3, { label: 'two' }))
    h = record(h, entry('a', 3, 4, { label: 'three' }))
    const u1 = undo(h)!
    const u2 = undo(u1.history)!
    expect([u1.entry.label, u2.entry.label]).toEqual(['three', 'two'])
    const r1 = redo(u2.history)!
    expect(r1.entry.label).toBe('two')
    expect(peekUndo(r1.history)?.label).toBe('two')
    expect(peekRedo(r1.history)?.label).toBe('three')
  })

  it('clears the redo stack on a new edit', () => {
    let h = record(createHistory(), entry('a', 1, 2))
    h = undo(h)!.history
    expect(canRedo(h)).toBe(true)
    h = record(h, entry('a', 1, 5))
    expect(canRedo(h)).toBe(false)
    expect(h.past).toHaveLength(1)
  })

  it('returns null on an empty stack', () => {
    const h = createHistory()
    expect(undo(h)).toBeNull()
    expect(redo(h)).toBeNull()
    expect(peekUndo(h)).toBeUndefined()
    expect(peekRedo(h)).toBeUndefined()
    expect(canUndo(h)).toBe(false)
    expect(canRedo(h)).toBe(false)
  })

  it('does not record a no-op, and returns the same object', () => {
    const h = createHistory()
    expect(record(h, entry('a', 1, 1))).toBe(h)
    expect(record(h, entry('a', { x: 1, y: undefined }, { x: 1 }))).toBe(h)
    expect(record(h, { ...entry('a', 1, 1), changes: [] })).toBe(h)
    // A no-op does not clear redo either.
    const withFuture = undo(record(h, entry('a', 1, 2)))!.history
    expect(record(withFuture, entry('a', 3, 3))).toBe(withFuture)
  })

  it('records a multi-slot entry as one step', () => {
    const h = record(createHistory(), {
      ...entry('a', 1, 2),
      changes: [
        { slot: 'a', before: 1, after: 2 },
        { slot: 'b', before: 'x', after: 'y' }
      ]
    })
    expect(h.past).toHaveLength(1)
    expect(undo(h)?.entry.changes).toHaveLength(2)
  })

  it('keeps the where target and label for tooltips and view restoration', () => {
    const where = { tab: 'explore' as const, datasetId: 'd1' }
    const h = record(createHistory(), entry('spec:d1', 1, 2, { label: 'Change chart type', where }))
    expect(peekUndo(h)?.label).toBe('Change chart type')
    expect(peekUndo(h)?.where).toEqual(where)
    const u = undo(h)!
    expect(peekRedo(u.history)?.where).toEqual(where)
    expect(peekRedo(u.history)?.label).toBe('Change chart type')
  })
})

describe('limit', () => {
  it('defaults to HISTORY_LIMIT (100)', () => {
    expect(HISTORY_LIMIT).toBe(100)
    expect(createHistory().limit).toBe(100)
  })

  it('drops the oldest entries beyond the limit', () => {
    let h = createHistory(3)
    for (let i = 0; i < 5; i++) h = record(h, entry('a', i, i + 1, { label: `e${i}` }))
    expect(h.past).toHaveLength(3)
    expect(h.past.map((e) => e.label)).toEqual(['e2', 'e3', 'e4'])
  })

  it('allows exactly 100 undos after 101 edits', () => {
    let h = createHistory()
    for (let i = 0; i < 101; i++) h = record(h, entry('a', i, i + 1))
    let n = 0
    for (let r = undo(h); r !== null; r = undo(r.history)) n++
    expect(n).toBe(100)
  })

  it('keeps future no longer than past', () => {
    let h = createHistory(3)
    for (let i = 0; i < 5; i++) h = record(h, entry('a', i, i + 1))
    while (canUndo(h)) h = undo(h)!.history
    expect(h.future).toHaveLength(3)
  })
})

describe('coalescing', () => {
  const g = (before: unknown, after: unknown, at: number, extra: Partial<NewEntry> = {}): NewEntry =>
    entry('a', before, after, { group: 'opacity:d1', windowMs: 500, at, ...extra })

  it('merges the same group inside the window and keeps the first before', () => {
    let h = record(createHistory(), g(1, 2, 0, { label: 'first' }))
    h = record(h, g(2, 3, 100, { label: 'second' }))
    h = record(h, g(3, 4, 200, { label: 'third' }))
    expect(h.past).toHaveLength(1)
    expect(h.past[0].changes).toEqual([{ slot: 'a', before: 1, after: 4 }])
    expect(h.past[0].label).toBe('third')
    expect(h.past[0].at).toBe(200)
  })

  it('measures the window from the last merged change, so a long drag stays one entry', () => {
    let h = createHistory()
    for (let i = 0; i < 20; i++) h = record(h, g(i, i + 1, i * 400))
    expect(h.past).toHaveLength(1)
    expect(h.past[0].changes[0]).toEqual({ slot: 'a', before: 0, after: 20 })
  })

  it('merges when the gap equals the window and splits when it is larger', () => {
    let h = record(createHistory(), g(1, 2, 0))
    h = record(h, g(2, 3, 500))
    expect(h.past).toHaveLength(1)
    h = record(h, g(3, 4, 1001))
    expect(h.past).toHaveLength(2)
    expect(h.past[1].changes[0]).toEqual({ slot: 'a', before: 3, after: 4 })
  })

  it('does not merge when the clock went backwards (a negative gap)', () => {
    let h = record(createHistory(), g(1, 2, 100000))
    h = record(h, g(2, 3, 0))
    expect(h.past).toHaveLength(2)
    expect(h.past[0].changes[0]).toEqual({ slot: 'a', before: 1, after: 2 })
    expect(h.past[1].changes[0]).toEqual({ slot: 'a', before: 2, after: 3 })
    // ... and the entry made after the jump merges with the one that follows it again
    h = record(h, g(3, 4, 100))
    expect(h.past).toHaveLength(2)
    expect(h.past[1].changes[0]).toEqual({ slot: 'a', before: 2, after: 4 })
  })

  it('starts a new entry for a different group', () => {
    let h = record(createHistory(), g(1, 2, 0))
    h = record(h, g(2, 3, 10, { group: 'opacity:d2' }))
    expect(h.past).toHaveLength(2)
  })

  it('never merges an entry without a group', () => {
    let h = record(createHistory(), entry('a', 1, 2, { windowMs: 1000, at: 0 }))
    h = record(h, entry('a', 2, 3, { windowMs: 1000, at: 1 }))
    expect(h.past).toHaveLength(2)
  })

  it('starts a new entry after seal', () => {
    let h = record(createHistory(), g(1, 2, 0))
    const sealed = seal(h)
    expect(sealed.past[0].sealed).toBe(true)
    h = record(sealed, g(2, 3, 10))
    expect(h.past).toHaveLength(2)
  })

  it('seal returns the same object when empty or already sealed', () => {
    const empty = createHistory()
    expect(seal(empty)).toBe(empty)
    const s = seal(record(empty, g(1, 2, 0)))
    expect(seal(s)).toBe(s)
  })

  it('does not merge into the new top after undo', () => {
    let h = record(createHistory(), g(1, 2, 0))
    h = record(h, entry('b', 'x', 'y'))
    h = undo(h)!.history
    expect(peekUndo(h)?.sealed).toBe(true)
    h = record(h, g(2, 3, 10))
    expect(h.past).toHaveLength(2)
  })

  it('does not merge into an entry that was redone', () => {
    let h = record(createHistory(), g(1, 2, 0))
    h = redo(undo(h)!.history)!.history
    expect(peekUndo(h)?.sealed).toBe(true)
    h = record(h, g(2, 3, 10))
    expect(h.past).toHaveLength(2)
  })

  it('removes the entry when the merge ends where it started', () => {
    let h = record(createHistory(), entry('base', 0, 1))
    h = record(h, g('', 'a', 0, { group: 'text:p1' }))
    h = record(h, g('a', 'ab', 100, { group: 'text:p1' }))
    h = record(h, g('ab', '', 200, { group: 'text:p1' }))
    expect(h.past).toHaveLength(1)
    expect(h.past[0].changes[0].slot).toBe('base')
  })

  it('merges slots independently and keeps each first before', () => {
    const two = (b1: number, a1: number, at: number): NewEntry => ({
      ...entry('a', b1, a1, { group: 'g', windowMs: 100, at }),
      changes: [
        { slot: 'a', before: b1, after: a1 },
        { slot: 'b', before: b1 * 10, after: a1 * 10 }
      ]
    })
    let h = record(createHistory(), two(1, 2, 0))
    h = record(h, two(2, 3, 50))
    expect(h.past).toHaveLength(1)
    expect(h.past[0].changes).toEqual([
      { slot: 'a', before: 1, after: 3 },
      { slot: 'b', before: 10, after: 30 }
    ])
  })

  it('clears future when it merges', () => {
    // Future can only exist behind a sealed top, so a merge cannot normally happen; record still guarantees it.
    const base: History = { ...record(createHistory(), g(1, 2, 0)), future: [{ ...entry('z', 0, 1), sealed: true }] }
    expect(record(base, g(2, 3, 10)).future).toHaveLength(0)
  })
})

describe('forget', () => {
  const build = (): History => {
    let h = createHistory()
    h = record(h, entry('a', 1, 2, { label: 'a1' }))
    h = record(h, entry('b', 1, 2, { label: 'b1' }))
    h = record(h, entry('a', 2, 3, { label: 'a2' }))
    h = record(h, entry('c', 1, 2, { label: 'c1' }))
    return undo(h)!.history // c1 moves to future
  }

  it('removes matching entries from past and future and keeps the order of the rest', () => {
    const h = forget(build(), (s) => s === 'a' || s === 'c')
    expect(h.past.map((e) => e.label)).toEqual(['b1'])
    expect(h.future).toHaveLength(0)
  })

  it('removes an entry if any of its changes matches', () => {
    const h = record(createHistory(), {
      ...entry('a', 1, 2),
      changes: [
        { slot: 'a', before: 1, after: 2 },
        { slot: 'b', before: 1, after: 2 }
      ]
    })
    expect(forget(h, (s) => s === 'b').past).toHaveLength(0)
  })

  it('returns the same object when nothing matches', () => {
    const h = build()
    expect(forget(h, () => false)).toBe(h)
  })
})

describe('deepEqual', () => {
  it('compares nested objects and arrays', () => {
    expect(deepEqual({ a: [1, { b: 2 }], c: 'x' }, { c: 'x', a: [1, { b: 2 }] })).toBe(true)
    expect(deepEqual({ a: [1, { b: 2 }] }, { a: [1, { b: 3 }] })).toBe(false)
    expect(deepEqual([1, 2, 3], [1, 2])).toBe(false)
    expect(deepEqual([1, 2], [2, 1])).toBe(false)
  })

  it('treats an undefined key as missing', () => {
    expect(deepEqual({ a: 1, x: undefined }, { a: 1 })).toBe(true)
    expect(deepEqual({ a: 1 }, { a: 1, x: undefined })).toBe(true)
    expect(deepEqual({ a: 1, x: null }, { a: 1 })).toBe(false)
    expect(deepEqual({ a: { x: undefined } }, { a: {} })).toBe(true)
  })

  it('short-cuts on reference equality', () => {
    const big = { a: [1, 2, 3] }
    expect(deepEqual(big, big)).toBe(true)
    // A getter that would throw proves the same reference is never walked.
    const trap = {}
    Object.defineProperty(trap, 'boom', {
      enumerable: true,
      get() {
        throw new Error('walked')
      }
    })
    expect(deepEqual(trap, trap)).toBe(true)
  })

  it('does not confuse arrays, objects, null and primitives', () => {
    expect(deepEqual([], {})).toBe(false)
    expect(deepEqual(null, {})).toBe(false)
    expect(deepEqual(null, undefined)).toBe(false)
    expect(deepEqual(0, '0')).toBe(false)
    expect(deepEqual(NaN, NaN)).toBe(true)
    expect(deepEqual(undefined, undefined)).toBe(true)
  })
})

describe('immutability', () => {
  it('never mutates its inputs', () => {
    const value = freezeDeep({ nested: { n: 1 }, list: [1, 2] })
    const changed = freezeDeep({ nested: { n: 2 }, list: [1, 2] })
    let h: History = freezeDeep(createHistory(2))
    h = freezeDeep(record(h, freezeDeep(entry('a', value, changed, { group: 'g', windowMs: 100, at: 0 }))))
    h = freezeDeep(record(h, freezeDeep(entry('a', changed, value, { group: 'g', windowMs: 100, at: 10 }))))
    h = freezeDeep(record(h, freezeDeep(entry('b', 1, 2))))
    h = freezeDeep(record(h, freezeDeep(entry('c', 1, 2))))
    const sealed = freezeDeep(seal(h))
    const u = freezeDeep(undo(sealed)!)
    const r = freezeDeep(redo(u.history)!)
    freezeDeep(forget(r.history, (s) => s === 'b'))
    expect(h.past).toHaveLength(2)
    expect(sealed).not.toBe(h)
    expect(h.past[1].sealed).toBe(false)
  })

  it('shares the recorded values by reference instead of copying them', () => {
    const before = { deep: { v: 1 } }
    const after = { deep: { v: 2 } }
    const h = record(createHistory(), entry('a', before, after))
    expect(h.past[0].changes[0].before).toBe(before)
    expect(h.past[0].changes[0].after).toBe(after)
  })
})
