import { describe, expect, it } from 'vitest'
import { driversOpenByDefault, NARROW_WINDOW } from './layoutPrefs'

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
