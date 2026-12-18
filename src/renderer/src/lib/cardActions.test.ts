import { describe, expect, it } from 'vitest'
import { cleanClickAction, effectiveClick } from '../../../shared/cardActions.ts'
import { sameHighlight, setClick } from './cardActions.ts'
import type { DashItem, Pin } from './state.ts'

const pin = (id: string, extra: Partial<Pin> = {}): Pin => ({ id, title: id, path: 'a.csv', spec: { chart: 'bar', timeBin: 'month', agg: 'sum', filters: [], limit: 30 }, ...extra })

describe('effectiveClick', () => {
  it('follows the dashboard switch when the card has no setting, so cards behave as they did before', () => {
    expect(effectiveClick(undefined, false)).toBe('off')
    expect(effectiveClick(undefined, true)).toBe('filter')
  })

  it('lets the card’s own setting win over the switch', () => {
    expect(effectiveClick('highlight', false)).toBe('highlight')
    expect(effectiveClick('off', true)).toBe('off')
    expect(effectiveClick('filter', false)).toBe('filter')
  })
})

describe('cleanClickAction', () => {
  it('keeps the known actions and drops anything else', () => {
    expect(cleanClickAction('filter')).toBe('filter')
    expect(cleanClickAction('highlight')).toBe('highlight')
    expect(cleanClickAction('off')).toBe('off')
    expect(cleanClickAction('')).toBeUndefined()
    expect(cleanClickAction('navigate')).toBeUndefined()
    expect(cleanClickAction(true)).toBeUndefined()
  })
})

describe('setClick', () => {
  const items: DashItem[] = [pin('a'), { id: 't', kind: 'text', style: 'text', text: '' } as unknown as DashItem, pin('b', { click: 'filter' })]

  it('sets the action on one chart and leaves the rest as they were', () => {
    const out = setClick(items, 'a', 'highlight')
    expect((out[0] as Pin).click).toBe('highlight')
    expect(out[1]).toBe(items[1])
    expect(out[2]).toBe(items[2])
  })

  it('removes the field when the card goes back to the dashboard switch', () => {
    const out = setClick(items, 'b', undefined)
    expect('click' in out[2]).toBe(false)
  })

  it('ignores a text block', () => {
    expect(setClick(items, 't', 'filter')[1]).toBe(items[1])
  })
})

describe('sameHighlight', () => {
  const h = { key: 'a.csv', source: 'p1', filters: [{ field: 'Region', op: 'in' as const, values: ['West'] }] }

  it('is true for the same marks of the same card, and false otherwise', () => {
    expect(sameHighlight(h, { ...h, filters: [{ field: 'Region', op: 'in', values: ['West'] }] })).toBe(true)
    expect(sameHighlight(null, h)).toBe(false)
    expect(sameHighlight(h, { ...h, source: 'p2' })).toBe(false)
    expect(sameHighlight(h, { ...h, filters: [{ field: 'Region', op: 'in', values: ['East'] }] })).toBe(false)
  })
})
