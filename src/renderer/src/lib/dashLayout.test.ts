import { describe, expect, it } from 'vitest'
import {
  cleanLayout,
  insertAfter,
  layoutClass,
  moveBy,
  moveNextTo,
  newTextBlock,
  removeItem,
  resolveLayout,
  sanitizeItems,
  setLayout,
  setTextStyle,
  updateText,
  type LayoutItem
} from './dashLayout.ts'

const chart = (id: string, layout?: LayoutItem['layout']): LayoutItem & { path: string; spec: object } => ({
  id,
  path: 'a.csv',
  spec: { chart: 'bar', filters: [] },
  ...(layout ? { layout } : {})
})
const ids = (items: LayoutItem[]): string => items.map((i) => i.id).join(',')

describe('resolveLayout / layoutClass', () => {
  it('gives charts half width and text blocks full width, both normal height', () => {
    expect(resolveLayout(chart('a'))).toEqual({ w: 'half', h: 'normal' })
    expect(resolveLayout(newTextBlock('t', 'text'))).toEqual({ w: 'full', h: 'normal' })
    expect(layoutClass(chart('a'))).toBe('w-half h-normal')
  })

  it('ignores invalid stored values field by field', () => {
    expect(resolveLayout({ id: 'a', layout: { w: 'huge' as never, h: 'tall' } })).toEqual({ w: 'half', h: 'tall' })
    expect(layoutClass({ id: 'a', layout: { w: 'full', h: 'tall' } })).toBe('w-full h-tall')
  })
})

describe('moveBy', () => {
  const items = [chart('a'), chart('b'), chart('c')]

  it('moves an item and clamps at both ends', () => {
    expect(ids(moveBy(items, 'a', 1))).toBe('b,a,c')
    expect(ids(moveBy(items, 'c', -5))).toBe('c,a,b')
    expect(ids(moveBy(items, 'a', 99))).toBe('b,c,a')
  })

  it('returns the same array when nothing changes, and never mutates its input', () => {
    expect(moveBy(items, 'a', -1)).toBe(items)
    expect(moveBy(items, 'c', 1)).toBe(items)
    expect(moveBy(items, 'zzz', 1)).toBe(items)
    moveBy(items, 'a', 2)
    expect(ids(items)).toBe('a,b,c')
  })
})

describe('moveNextTo', () => {
  const items = [chart('a'), chart('b'), chart('c'), chart('d')]

  it('drops before or after the target', () => {
    expect(ids(moveNextTo(items, 'd', 'a', 'before'))).toBe('d,a,b,c')
    expect(ids(moveNextTo(items, 'a', 'c', 'after'))).toBe('b,c,a,d')
    expect(ids(moveNextTo(items, 'a', 'd', 'before'))).toBe('b,c,a,d')
  })

  it('is a no-op for itself, unknown ids and a drop where it already sits', () => {
    expect(moveNextTo(items, 'b', 'b', 'after')).toBe(items)
    expect(moveNextTo(items, 'x', 'a', 'after')).toBe(items)
    expect(moveNextTo(items, 'a', 'x', 'after')).toBe(items)
    expect(moveNextTo(items, 'b', 'c', 'before')).toBe(items)
    expect(moveNextTo(items, 'c', 'b', 'after')).toBe(items)
  })
})

describe('setLayout / removeItem / insertAfter', () => {
  it('merges only the fields given and leaves other items untouched', () => {
    const items = [chart('a', { w: 'full' }), chart('b')]
    const next = setLayout(items, 'a', { h: 'tall' })
    expect(next[0].layout).toEqual({ w: 'full', h: 'tall' })
    expect(next[1]).toBe(items[1])
    expect(items[0].layout).toEqual({ w: 'full' })
  })

  it('removes by id', () => {
    expect(ids(removeItem([chart('a'), chart('b')], 'a'))).toBe('b')
    expect(ids(removeItem([chart('a')], 'zzz'))).toBe('a')
  })

  it('inserts after a given id, or at the end when it is missing or not given', () => {
    const items = [chart('a'), chart('b')]
    expect(ids(insertAfter(items, chart('n'), 'a'))).toBe('a,n,b')
    expect(ids(insertAfter(items, chart('n'), 'b'))).toBe('a,b,n')
    expect(ids(insertAfter(items, chart('n'), 'zzz'))).toBe('a,b,n')
    expect(ids(insertAfter(items, chart('n')))).toBe('a,b,n')
    expect(ids(items)).toBe('a,b')
  })
})

describe('text blocks', () => {
  it('starts empty with the requested style', () => {
    expect(newTextBlock('t1', 'heading')).toEqual({ id: 't1', kind: 'text', style: 'heading', text: '' })
  })

  it('updateText and setTextStyle only touch text blocks', () => {
    const items = [chart('a'), newTextBlock('t', 'text')]
    expect(updateText(items, 'a', 'x')[0]).toBe(items[0])
    expect(updateText(items, 't', 'Hello')[1]).toMatchObject({ text: 'Hello', style: 'text' })
    expect(setTextStyle(items, 'a', 'heading')[0]).toBe(items[0])
    expect(setTextStyle(items, 't', 'heading')[1]).toMatchObject({ style: 'heading', text: '' })
  })
})

describe('cleanLayout', () => {
  it('keeps valid width and height values only', () => {
    expect(cleanLayout({ w: 'full', h: 'tall' })).toEqual({ w: 'full', h: 'tall' })
    expect(cleanLayout({ w: 'full', h: 'giant' })).toEqual({ w: 'full' })
  })

  it('returns undefined when nothing valid is left', () => {
    expect(cleanLayout({ w: 'x', h: 3 })).toBeUndefined()
    expect(cleanLayout(null)).toBeUndefined()
    expect(cleanLayout('full')).toBeUndefined()
    expect(cleanLayout(undefined)).toBeUndefined()
  })
})

describe('sanitizeItems', () => {
  it('returns an empty list for anything that is not a list', () => {
    expect(sanitizeItems(undefined)).toEqual([])
    expect(sanitizeItems({ id: 'a' })).toEqual([])
    expect(sanitizeItems('nope')).toEqual([])
  })

  it('drops malformed entries and duplicate ids, keeping order', () => {
    const raw = [
      chart('a'),
      null,
      42,
      { id: '', path: 'a.csv', spec: {} },
      { id: 'noSpec', path: 'a.csv' },
      { id: 'noPath', spec: {} },
      chart('a'),
      { id: 't', kind: 'text', text: 'Hi' },
      chart('b')
    ]
    expect(ids(sanitizeItems(raw))).toBe('a,t,b')
  })

  it('rebuilds text blocks: unknown style becomes text, non-string text becomes empty, bad layout is dropped', () => {
    const [block] = sanitizeItems<LayoutItem>([{ id: 't', kind: 'text', style: 'banner', text: 7, layout: { w: 'wide' }, extra: 'dropped' }])
    expect(block).toEqual({ id: 't', kind: 'text', style: 'text', text: '' })
    const [heading] = sanitizeItems<LayoutItem>([{ id: 'h', kind: 'text', style: 'heading', text: 'Title', layout: { w: 'half' } }])
    expect(heading).toEqual({ id: 'h', kind: 'text', style: 'heading', text: 'Title', layout: { w: 'half' } })
  })

  it('leaves pinned charts untouched apart from their layout', () => {
    const old = { id: 'p', title: 'Sales', path: 'a.csv', spec: { chart: 'bar', filters: [] }, sheet: 'S1' }
    const [kept] = sanitizeItems<LayoutItem>([old])
    expect(kept).toEqual(old)
    expect('layout' in kept).toBe(false)
    const [fixed] = sanitizeItems<LayoutItem>([{ ...old, layout: { w: 'full', h: 'weird' } }])
    expect(fixed).toEqual({ ...old, layout: { w: 'full' } })
    const [cleared] = sanitizeItems<LayoutItem>([{ ...old, layout: { w: 'weird' } }])
    expect('layout' in cleared).toBe(false)
  })
})
