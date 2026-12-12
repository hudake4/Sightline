import { describe, expect, it } from 'vitest'
import { TOAST_MAX_MS, TOAST_MIN_MS, toastDuration, withNote } from './toasts'

describe('toastDuration', () => {
  it('keeps a short note up for the minimum time', () => {
    expect(toastDuration('Saved')).toBeGreaterThanOrEqual(TOAST_MIN_MS)
    expect(toastDuration('')).toBe(TOAST_MIN_MS)
  })

  it('gives a longer note more time', () => {
    expect(toastDuration('x'.repeat(200))).toBeGreaterThan(toastDuration('x'.repeat(20)))
  })

  it('never keeps a note up longer than the maximum', () => {
    expect(toastDuration('x'.repeat(10_000))).toBe(TOAST_MAX_MS)
  })
})

describe('withNote', () => {
  it('appends a new note', () => {
    expect(withNote(['a'], 'b')).toEqual(['a', 'b'])
  })

  it('returns the same array for a note that is already showing', () => {
    const notes = ['a', 'b']
    expect(withNote(notes, 'a')).toBe(notes)
  })
})
