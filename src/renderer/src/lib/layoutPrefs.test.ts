import { describe, expect, it } from 'vitest'
import { COMPACT_WINDOW, driversOpenByDefault, fieldsHiddenByDefault, NARROW_WINDOW, railedByDefault, TINY_WINDOW } from './layoutPrefs'

describe('fieldsHiddenByDefault', () => {
  it('folds the field list away on a narrow window only', () => {
    expect(fieldsHiddenByDefault(1000)).toBe(true)
    expect(fieldsHiddenByDefault(COMPACT_WINDOW - 1)).toBe(true)
    expect(fieldsHiddenByDefault(COMPACT_WINDOW)).toBe(false)
    expect(fieldsHiddenByDefault(1920)).toBe(false)
  })

  it('lets a saved choice win', () => {
    expect(fieldsHiddenByDefault(1000, false)).toBe(false)
    expect(fieldsHiddenByDefault(1920, true)).toBe(true)
  })
})

describe('railedByDefault', () => {
  it('starts as the icon rail below the tiny-window width only', () => {
    expect(railedByDefault(TINY_WINDOW - 1)).toBe(true)
    expect(railedByDefault(TINY_WINDOW)).toBe(false)
    expect(railedByDefault(1400)).toBe(false)
  })

  it('lets a saved choice win', () => {
    expect(railedByDefault(800, false)).toBe(false)
    expect(railedByDefault(1400, true)).toBe(true)
  })
})

describe('driversOpenByDefault', () => {
  it('starts open on a wide window and closed on a narrow one', () => {
    expect(driversOpenByDefault(NARROW_WINDOW)).toBe(true)
    expect(driversOpenByDefault(1920)).toBe(true)
    expect(driversOpenByDefault(NARROW_WINDOW - 1)).toBe(false)
    expect(driversOpenByDefault(900)).toBe(false)
  })

  it('lets a saved choice win over the window width', () => {
    expect(driversOpenByDefault(900, true)).toBe(true)
    expect(driversOpenByDefault(1920, false)).toBe(false)
  })
})
