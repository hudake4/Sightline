import { describe, expect, it } from 'vitest'
import { describeStep, sanitizeCleaningSteps, type CleaningStep } from './cleaning.ts'

describe('sanitizeCleaningSteps', () => {
  it('keeps valid steps of every kind, in order', () => {
    const steps: CleaningStep[] = [
      { id: 'a', kind: 'removeDuplicates' },
      { id: 'b', kind: 'convertType', column: 'amount', to: 'number', enabled: false },
      { id: 'c', kind: 'convertType', column: 'when', to: 'date' },
      { id: 'd', kind: 'mergeVariants', column: 'region' },
      { id: 'e', kind: 'fillMissing', column: 'units', with: 'median' },
      { id: 'f', kind: 'fillMissing', column: 'city', with: 'value', value: 'Unknown', enabled: true },
      { id: 'g', kind: 'dropMissing', column: 'units' }
    ]
    expect(sanitizeCleaningSteps(steps)).toEqual({ steps, dropped: 0 })
  })

  it('keeps a step of an unknown kind exactly as it is', () => {
    const future = { id: 'x', kind: 'blankValues', column: 'c', values: ['n/a'], enabled: false }
    const out = sanitizeCleaningSteps([future, { id: 'a', kind: 'removeDuplicates' }])
    expect(out.dropped).toBe(0)
    expect(out.steps).toEqual([future, { id: 'a', kind: 'removeDuplicates' }])
  })

  it('drops malformed steps and counts them', () => {
    const out = sanitizeCleaningSteps([
      { id: 'ok', kind: 'removeDuplicates' },
      { kind: 'removeDuplicates' }, // no id
      { id: '', kind: 'removeDuplicates' }, // empty id
      { id: 'k' }, // no kind
      { id: 'n', kind: 7 }, // kind not a string
      { id: 'c1', kind: 'convertType', column: 'a', to: 'boolean' }, // bad target
      { id: 'c2', kind: 'convertType', to: 'number' }, // no column
      { id: 'm', kind: 'mergeVariants', column: '' }, // empty column
      { id: 'f1', kind: 'fillMissing', column: 'a', with: 'mode' }, // bad mode
      { id: 'f2', kind: 'fillMissing', column: 'a', with: 'value' }, // value needed
      { id: 'f3', kind: 'fillMissing', column: 'a', with: 'value', value: { x: 1 } }, // bad value
      { id: 'e', kind: 'dropMissing', column: 'a', enabled: 'yes' }, // bad enabled
      null,
      'text',
      42,
      ['a']
    ])
    expect(out.steps).toEqual([{ id: 'ok', kind: 'removeDuplicates' }])
    expect(out.dropped).toBe(15)
  })

  it('drops a second step that reuses an id', () => {
    const out = sanitizeCleaningSteps([
      { id: 'a', kind: 'removeDuplicates' },
      { id: 'a', kind: 'dropMissing', column: 'c' }
    ])
    expect(out).toEqual({ steps: [{ id: 'a', kind: 'removeDuplicates' }], dropped: 1 })
  })

  it('strips fields it does not know from known kinds', () => {
    const out = sanitizeCleaningSteps([{ id: 'a', kind: 'dropMissing', column: 'c', junk: 1 }])
    expect(out.steps).toEqual([{ id: 'a', kind: 'dropMissing', column: 'c' }])
  })

  it('handles junk input', () => {
    expect(sanitizeCleaningSteps(undefined)).toEqual({ steps: [], dropped: 0 })
    expect(sanitizeCleaningSteps(null)).toEqual({ steps: [], dropped: 0 })
    expect(sanitizeCleaningSteps([])).toEqual({ steps: [], dropped: 0 })
    expect(sanitizeCleaningSteps('steps')).toEqual({ steps: [], dropped: 1 })
    expect(sanitizeCleaningSteps({ id: 'a', kind: 'removeDuplicates' })).toEqual({ steps: [], dropped: 1 })
    expect(sanitizeCleaningSteps(7)).toEqual({ steps: [], dropped: 1 })
  })
})

describe('describeStep', () => {
  it('describes every kind', () => {
    expect(describeStep({ id: '1', kind: 'removeDuplicates' })).toBe('Remove duplicate rows')
    expect(describeStep({ id: '1', kind: 'convertType', column: 'amount_text', to: 'number' })).toBe('Convert amount_text to numbers')
    expect(describeStep({ id: '1', kind: 'convertType', column: 'when', to: 'date' })).toBe('Convert when to dates')
    expect(describeStep({ id: '1', kind: 'mergeVariants', column: 'region' })).toBe('Merge spellings of region (most common spelling wins)')
    expect(describeStep({ id: '1', kind: 'fillMissing', column: 'units', with: 'median' })).toBe('Fill empty units with the median')
    expect(describeStep({ id: '1', kind: 'fillMissing', column: 'units', with: 'mean' })).toBe('Fill empty units with the average')
    expect(describeStep({ id: '1', kind: 'fillMissing', column: 'city', with: 'mostCommon' })).toBe('Fill empty city with the most common value')
    expect(describeStep({ id: '1', kind: 'fillMissing', column: 'city', with: 'value', value: 'Unknown' })).toBe('Fill empty city with “Unknown”')
    expect(describeStep({ id: '1', kind: 'fillMissing', column: 'n', with: 'value', value: 0 })).toBe('Fill empty n with “0”')
    expect(describeStep({ id: '1', kind: 'dropMissing', column: 'units' })).toBe('Drop rows where units is empty')
  })

  it('describes a step of an unknown kind', () => {
    const future = { id: 'x', kind: 'blankValues' } as unknown as CleaningStep
    expect(describeStep(future)).toBe('Unsupported step (blankValues)')
  })
})
