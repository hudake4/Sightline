import { describe, expect, it } from 'vitest'
import {
  CARD_PX,
  cleanCols,
  cleanLayout,
  colsOf,
  customHeight,
  MIN_COLS,
  widthPatch,
  drawnHeight,
  PAPER_CHART_PX,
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

describe('grid columns', () => {
  it('half is 6 of 12 and full is 12; text blocks default to the whole row', () => {
    expect(colsOf(chart('a'))).toBe(6)
    expect(colsOf(chart('a', { w: 'full' }))).toBe(12)
    expect(colsOf(newTextBlock('t', 'text'))).toBe(12)
  })

  it('a stored column count wins over w, and decides whether the card counts as full', () => {
    expect(colsOf(chart('a', { w: 'full', cols: 4 }))).toBe(4)
    expect(resolveLayout(chart('a', { cols: 8 }))).toEqual({ w: 'half', h: 'normal' })
    expect(layoutClass(chart('a', { cols: 12 }))).toBe('w-full h-normal')
    expect(layoutClass(chart('a', { cols: 3 }))).toBe('w-half h-normal')
  })

  it('ignores a column count that is not a whole number from 3 to 12', () => {
    for (const bad of [2, 13, 4.5, '4', Number.NaN, null]) expect(colsOf(chart('a', { cols: bad as never }))).toBe(6)
    expect(cleanCols(3)).toBe(3)
    expect(cleanCols(12)).toBe(12)
    expect(cleanCols(0)).toBeUndefined()
  })

  it('widthPatch stores half and full the way older versions read them, and anything else as a column count', () => {
    expect(widthPatch(12)).toEqual({ w: 'full', cols: undefined })
    expect(widthPatch(6)).toEqual({ w: 'half', cols: undefined })
    expect(widthPatch(4)).toEqual({ w: undefined, cols: 4 })
    expect(widthPatch(1)).toEqual({ w: undefined, cols: MIN_COLS })
    expect(widthPatch(99)).toEqual({ w: 'full', cols: undefined })
  })

  it('setting a width with widthPatch replaces the old one, whichever way it was stored', () => {
    const [third] = setLayout([chart('a', { w: 'full', h: 'tall' })], 'a', widthPatch(4))
    expect(colsOf(third)).toBe(4)
    expect(resolveLayout(third).h).toBe('tall')
    const [back] = setLayout([third], 'a', widthPatch(12))
    expect(colsOf(back)).toBe(12)
  })

  it('survives cleaning a stored layout and a round trip through JSON', () => {
    expect(cleanLayout({ cols: 8 })).toEqual({ cols: 8 })
    expect(cleanLayout({ cols: 8, h: 'tall' })).toEqual({ cols: 8, h: 'tall' })
    expect(cleanLayout({ cols: 99 })).toBeUndefined()
    const [kept] = setLayout([chart('a')], 'a', widthPatch(8))
    expect(sanitizeItems(JSON.parse(JSON.stringify([kept])))).toEqual([{ ...kept, layout: { cols: 8 } }])
  })
})

describe('dragged height', () => {
  it('is kept, rounded and clamped to what a page can hold', () => {
    expect(customHeight(chart('a', { px: 412.6 }))).toBe(413)
    expect(customHeight(chart('a', { px: 5000 }))).toBe(CARD_PX.max)
    expect(customHeight(chart('a', { px: 10 }))).toBe(CARD_PX.min)
  })

  it('is absent unless it is a finite number', () => {
    expect(customHeight(chart('a'))).toBeUndefined()
    expect(customHeight(chart('a', { px: Number.NaN }))).toBeUndefined()
    expect(customHeight(chart('a', { px: '400' as never }))).toBeUndefined()
  })

  it('survives cleaning a stored layout, alone or beside the presets', () => {
    expect(cleanLayout({ px: 480 })).toEqual({ px: 480 })
    expect(cleanLayout({ w: 'full', h: 'tall', px: 480 })).toEqual({ w: 'full', h: 'tall', px: 480 })
    expect(cleanLayout({ px: 'tall' })).toBeUndefined()
  })

  it('is drawn as dragged on screen and no taller than a PDF page can hold on paper', () => {
    expect(drawnHeight(800, false)).toBe(800)
    expect(drawnHeight(800, true)).toBe(PAPER_CHART_PX)
    expect(drawnHeight(300, true)).toBe(300)
    expect(drawnHeight(undefined, true)).toBeUndefined()
  })

  it('is cleared by choosing a preset height again', () => {
    const [a] = setLayout([chart('a', { w: 'full', px: 480 })], 'a', { h: 'tall', px: undefined })
    expect(customHeight(a)).toBeUndefined()
    expect(resolveLayout(a)).toEqual({ w: 'full', h: 'tall' })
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
