import { describe, expect, it } from 'vitest'
import { arrangeColumns, NO_VIEW, pinnedOffsets, pruneView, toggleHidden, togglePinned } from './dataColumns'

const cols = ['a', 'b', 'c', 'd'].map((name) => ({ name }))
const names = (xs: { name: string }[]): string => xs.map((x) => x.name).join(',')

describe('arrangeColumns', () => {
  it('shows every column in order when nothing is pinned or hidden', () => {
    expect(arrangeColumns(cols, NO_VIEW)).toEqual({ visible: cols, pinnedCount: 0 })
  })

  it('puts pinned columns first, in the order they were pinned, and leaves the rest in order', () => {
    const r = arrangeColumns(cols, { pinned: ['c', 'a'], hidden: [] })
    expect(names(r.visible)).toBe('c,a,b,d')
    expect(r.pinnedCount).toBe(2)
  })

  it('leaves hidden columns out and ignores names the dataset does not have', () => {
    const r = arrangeColumns(cols, { pinned: ['gone', 'b'], hidden: ['d', 'also gone'] })
    expect(names(r.visible)).toBe('b,a,c')
    expect(r.pinnedCount).toBe(1)
  })

  it('does not draw a column that is both pinned and hidden', () => {
    expect(names(arrangeColumns(cols, { pinned: ['a'], hidden: ['a'] }).visible)).toBe('b,c,d')
  })
})

describe('togglePinned', () => {
  it('pins at the end of the pinned columns and unpins again', () => {
    const one = togglePinned(NO_VIEW, 'b')
    const two = togglePinned(one, 'a')
    expect(two.pinned).toEqual(['b', 'a'])
    expect(togglePinned(two, 'b').pinned).toEqual(['a'])
  })

  it('shows a hidden column when it is pinned', () => {
    expect(togglePinned({ pinned: [], hidden: ['b', 'c'] }, 'b')).toEqual({ pinned: ['b'], hidden: ['c'] })
  })
})

describe('toggleHidden', () => {
  const all = ['a', 'b', 'c']

  it('hides a column, unpinning it, and shows it again', () => {
    const hidden = toggleHidden({ pinned: ['a'], hidden: [] }, 'a', all)
    expect(hidden).toEqual({ pinned: [], hidden: ['a'] })
    expect(toggleHidden(hidden, 'a', all)).toEqual({ pinned: [], hidden: [] })
  })

  it('keeps the last shown column', () => {
    const view = { pinned: [], hidden: ['a', 'b'] }
    expect(toggleHidden(view, 'c', all)).toBe(view)
  })

  it('still lets a hidden column come back when it is the only one hidden', () => {
    expect(toggleHidden({ pinned: [], hidden: ['b'] }, 'b', all).hidden).toEqual([])
  })
})

describe('pruneView', () => {
  it('drops columns that are gone and returns the same object when none are', () => {
    const view = { pinned: ['a', 'x'], hidden: ['y', 'c'] }
    expect(pruneView(view, ['a', 'b', 'c'])).toEqual({ pinned: ['a'], hidden: ['c'] })
    const fine = { pinned: ['a'], hidden: ['c'] }
    expect(pruneView(fine, ['a', 'b', 'c'])).toBe(fine)
  })
})

describe('pinnedOffsets', () => {
  it('sticks each pinned column where the one before it ends, after the row numbers', () => {
    expect(pinnedOffsets([100, 150, 90, 120], 3, 64)).toEqual([64, 164, 314])
    expect(pinnedOffsets([100], 0, 64)).toEqual([])
  })
})
