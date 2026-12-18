// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { applyOrder, isCustom, loadProfileOrder, moveBy, moveNextTo, orderKey, saveProfileOrder } from './profileOrder'

const names = ['a', 'b', 'c', 'd']

describe('applyOrder', () => {
  it('keeps the dataset order when nothing was saved', () => {
    expect(applyOrder(names, undefined)).toBe(names)
    expect(applyOrder(names, [])).toBe(names)
  })

  it('follows the saved order', () => {
    expect(applyOrder(names, ['d', 'b', 'a', 'c'])).toEqual(['d', 'b', 'a', 'c'])
  })

  it('drops columns that are gone and puts new columns after the saved ones, in dataset order', () => {
    expect(applyOrder(['a', 'b', 'x', 'y'], ['b', 'gone', 'a'])).toEqual(['b', 'a', 'x', 'y'])
  })

  it('ignores a repeated name', () => {
    expect(applyOrder(names, ['b', 'b', 'a'])).toEqual(['b', 'a', 'c', 'd'])
  })
})

describe('isCustom', () => {
  it('is false only for the dataset order', () => {
    expect(isCustom(names, names)).toBe(false)
    expect(isCustom(['b', 'a', 'c', 'd'], names)).toBe(true)
    expect(isCustom(['a', 'b'], names)).toBe(true)
  })
})

describe('moveBy', () => {
  it('moves a name and stops at both ends', () => {
    expect(moveBy(names, 'a', 1)).toEqual(['b', 'a', 'c', 'd'])
    expect(moveBy(names, 'd', -9)).toEqual(['d', 'a', 'b', 'c'])
    expect(moveBy(names, 'a', 9)).toEqual(['b', 'c', 'd', 'a'])
  })

  it('returns the same array when nothing changes, and never changes its input', () => {
    expect(moveBy(names, 'a', -1)).toBe(names)
    expect(moveBy(names, 'd', 1)).toBe(names)
    expect(moveBy(names, 'zzz', 1)).toBe(names)
    moveBy(names, 'a', 2)
    expect(names).toEqual(['a', 'b', 'c', 'd'])
  })
})

describe('moveNextTo', () => {
  it('drops before or after the target, from either side', () => {
    expect(moveNextTo(names, 'd', 'a', 'before')).toEqual(['d', 'a', 'b', 'c'])
    expect(moveNextTo(names, 'a', 'c', 'after')).toEqual(['b', 'c', 'a', 'd'])
    expect(moveNextTo(names, 'a', 'd', 'before')).toEqual(['b', 'c', 'a', 'd'])
  })

  it('is a no-op for itself, unknown names and a drop where it already sits', () => {
    expect(moveNextTo(names, 'b', 'b', 'after')).toBe(names)
    expect(moveNextTo(names, 'x', 'a', 'after')).toBe(names)
    expect(moveNextTo(names, 'a', 'x', 'after')).toBe(names)
    expect(moveNextTo(names, 'b', 'c', 'before')).toBe(names)
    expect(moveNextTo(names, 'c', 'b', 'after')).toBe(names)
  })
})

describe('remembering an order', () => {
  beforeEach(() => localStorage.clear())

  it('tells files and worksheets apart', () => {
    expect(orderKey({ path: 'f.xlsx', sheet: 'A' })).not.toBe(orderKey({ path: 'f.xlsx', sheet: 'B' }))
    expect(orderKey({ path: 'f.csv' })).not.toBe(orderKey({ path: 'g.csv' }))
  })

  it('saves, loads and forgets an order per file', () => {
    saveProfileOrder('one', ['b', 'a'])
    saveProfileOrder('two', ['c'])
    expect(loadProfileOrder('one')).toEqual(['b', 'a'])
    saveProfileOrder('one', null)
    expect(loadProfileOrder('one')).toBeUndefined()
    expect(loadProfileOrder('two')).toEqual(['c'])
  })

  it('keeps only the most recently saved files', () => {
    for (let i = 0; i < 60; i++) saveProfileOrder(`file${i}`, ['x'])
    expect(loadProfileOrder('file0')).toBeUndefined()
    expect(loadProfileOrder('file59')).toEqual(['x'])
  })

  it('ignores stored data that is not an order', () => {
    localStorage.setItem('sightline.profileOrder', JSON.stringify({ ok: ['a'], bad: [1, 2], worse: 'x' }))
    expect(loadProfileOrder('ok')).toEqual(['a'])
    expect(loadProfileOrder('bad')).toBeUndefined()
    expect(loadProfileOrder('worse')).toBeUndefined()
    localStorage.setItem('sightline.profileOrder', '[1]')
    expect(loadProfileOrder('ok')).toBeUndefined()
    localStorage.setItem('sightline.profileOrder', '{not json')
    expect(loadProfileOrder('ok')).toBeUndefined()
  })

  it('carries on without storage', () => {
    const get = vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('denied')
    })
    const set = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('denied')
    })
    expect(loadProfileOrder('one')).toBeUndefined()
    expect(() => saveProfileOrder('one', ['a'])).not.toThrow()
    get.mockRestore()
    set.mockRestore()
  })
})
