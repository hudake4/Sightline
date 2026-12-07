import { describe, expect, it } from 'vitest'
import { MAX_CODES, codeOf, codeText, orderLabels } from './codes.ts'

describe('orderLabels', () => {
  it('orders by a known scale when every value belongs to one', () => {
    expect(orderLabels(['High', 'Low', 'Medium'])).toEqual(['Low', 'Medium', 'High'])
    expect(orderLabels(['Fri', 'Mon', 'Wed'])).toEqual(['Mon', 'Wed', 'Fri'])
    expect(orderLabels(['Strongly agree', 'Disagree', 'Neutral'])).toEqual(['Disagree', 'Neutral', 'Strongly agree'])
  })

  it('matches scale words ignoring case and surrounding spaces, and keeps the original spelling', () => {
    expect(orderLabels([' HIGH', 'low ', 'Medium'])).toEqual(['low ', 'Medium', ' HIGH'])
  })

  it('falls back to A to Z, numerically aware, when one value is not on a scale', () => {
    expect(orderLabels(['Low', 'High', 'Banana'])).toEqual(['Banana', 'High', 'Low'])
    expect(orderLabels(['item 10', 'item 2', 'item 1'])).toEqual(['item 1', 'item 2', 'item 10'])
  })

  it('is deterministic for values that differ only by case', () => {
    expect(orderLabels(['b', 'B', 'a'])).toEqual(orderLabels(['B', 'a', 'b']))
  })

  it('handles zero or one value without treating it as a scale', () => {
    expect(orderLabels([])).toEqual([])
    expect(orderLabels(['High'])).toEqual(['High'])
  })

  it('does not mutate its input', () => {
    const input = ['High', 'Low']
    orderLabels(input)
    expect(input).toEqual(['High', 'Low'])
  })
})

describe('codeText', () => {
  const labels = ['Low', 'Medium', 'High']

  it('names an exact code by its label (codes start at 1)', () => {
    expect(codeText(1, labels)).toBe('Low')
    expect(codeText(3, labels)).toBe('High')
  })

  it('names a fraction by the nearest label, with the number rounded to two places', () => {
    expect(codeText(1.7, labels)).toBe('1.7 (≈ Medium)')
    expect(codeText(2.345, labels)).toBe('2.35 (≈ Medium)')
  })

  it('is null outside the dictionary', () => {
    expect(codeText(0, labels)).toBeNull()
    expect(codeText(4, labels)).toBeNull()
    expect(codeText(-1, labels)).toBeNull()
    expect(codeText(1, [])).toBeNull()
  })
})

describe('codeOf', () => {
  it('is the 1-based code as the text a filter carries', () => {
    expect(codeOf(['Low', 'Medium', 'High'], 'Medium')).toBe('2')
    expect(codeOf(['Low', 'Medium', 'High'], 'Low')).toBe('1')
  })

  it('is null for a label that is not in the dictionary, and matches exactly', () => {
    expect(codeOf(['Low', 'High'], 'Medium')).toBeNull()
    expect(codeOf(['Low', 'High'], 'low')).toBeNull()
  })

  it('round-trips with codeText', () => {
    const labels = orderLabels(['High', 'Low', 'Medium'])
    for (const l of labels) expect(codeText(Number(codeOf(labels, l)), labels)).toBe(l)
  })
})

describe('MAX_CODES', () => {
  it('stays a sane limit for a readable legend', () => {
    expect(MAX_CODES).toBeGreaterThan(1)
    expect(MAX_CODES).toBeLessThanOrEqual(100)
  })
})
