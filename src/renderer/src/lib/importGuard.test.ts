import { describe, expect, it } from 'vitest'
import { BUSY_NOTICE, withBusyNotice } from './importGuard'

describe('withBusyNotice', () => {
  it('adds the busy notice to what is shown', () => {
    expect(withBusyNotice([])).toEqual([BUSY_NOTICE])
    expect(withBusyNotice(['a warning'])).toEqual(['a warning', BUSY_NOTICE])
  })

  it('never repeats the notice and does not change its input', () => {
    const shown = ['a warning', BUSY_NOTICE]
    const next = withBusyNotice(shown)
    expect(next).toEqual(shown)
    expect(next).not.toBe(shown)
    expect(withBusyNotice(withBusyNotice([]))).toEqual([BUSY_NOTICE])
  })

  it('says what to do', () => {
    expect(BUSY_NOTICE).toBe('Finish or cancel the current import first.')
  })
})
