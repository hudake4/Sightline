import { describe, expect, it } from 'vitest'
import { CHART_TYPES } from '../../../shared/charts/index.ts'
import { CHART_GROUPS, groupCharts } from './chartGroups'

describe('chart picker groups', () => {
  it('name every chart type exactly once', () => {
    const named = CHART_GROUPS.flatMap((g) => g.types)
    expect(new Set(named).size).toBe(named.length)
    expect([...named].sort()).toEqual([...CHART_TYPES].sort())
  })

  it('keep the picker order and put an unnamed type in a final section', () => {
    const charts = [{ type: 'map' as const }, { type: 'bar' as const }, { type: 'mystery' as never }]
    const groups = groupCharts(charts)
    expect(groups.map((g) => g.label)).toEqual(['Compare', 'Geo', 'More'])
    expect(groups[2].items).toEqual([{ type: 'mystery' }])
  })
})
