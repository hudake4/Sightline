import type { ChartRow } from '../../../shared/types'

/** Pure data shaping for the waterfall and funnel charts; chartOption.ts turns the result into ECharts options. */

export const TOTAL_NAME = 'Total'

export type StepKind = 'increase' | 'decrease' | 'total'

export interface WaterfallStep {
  name: string
  kind: StepKind
  /** Signed change this category makes; for the total bar, the final running total. */
  delta: number
  /** Running total before and after this bar. */
  start: number
  end: number
  /**
   * The bar as a stack: a transparent `base` (up from zero when positive, down when negative) followed by the visible
   * part above zero (`pos`) and below zero (`neg`). A bar that crosses zero has both, with `base` 0.
   */
  base: number
  pos: number
  neg: number
}

const keyOf = (v: unknown): string => String(v ?? '(null)')

/**
 * Categories in waterfall order. Dates and numbers keep their X order; categories go largest first, so the biggest
 * increases lead and the biggest decreases come last, with "Other" always just before the total.
 */
export function waterfallOrder(rows: ChartRow[], ordered: boolean): { name: string; value: number }[] {
  const out = rows.map((r) => ({ name: keyOf(r.x), value: r.y ?? 0 }))
  if (ordered) return out
  const rank = (n: string): number => (n === 'Other' ? 1 : 0)
  return out.sort((a, b) => rank(a.name) - rank(b.name) || b.value - a.value)
}

/** Steps for each category followed by the total bar. The first bar starts at zero and every bar starts where the last ended. */
export function waterfallSteps(items: { name: string; value: number }[]): WaterfallStep[] {
  const stack = (start: number, end: number): Pick<WaterfallStep, 'base' | 'pos' | 'neg'> => {
    const lo = Math.min(start, end)
    const hi = Math.max(start, end)
    if (lo >= 0) return { base: lo, pos: hi - lo, neg: 0 }
    if (hi <= 0) return { base: hi, pos: 0, neg: lo - hi }
    return { base: 0, pos: hi, neg: lo }
  }
  const steps: WaterfallStep[] = []
  let running = 0
  for (const it of items) {
    const start = running
    running += it.value
    steps.push({ name: it.name, kind: it.value >= 0 ? 'increase' : 'decrease', delta: it.value, start, end: running, ...stack(start, running) })
  }
  steps.push({ name: TOTAL_NAME, kind: 'total', delta: running, start: 0, end: running, ...stack(0, running) })
  return steps
}

export interface FunnelStage {
  name: string
  value: number
  /** Value as a share of the first (largest) stage. */
  ofFirst: number
  /** Value as a share of the previous stage; null for the first stage. */
  step: number | null
}

/** Funnel stages sorted by value, largest first. A funnel can't draw empty or negative stages, so those are left out. */
export function funnelStages(rows: ChartRow[]): FunnelStage[] {
  const sorted = rows.map((r) => ({ name: keyOf(r.x), value: r.y ?? 0 })).filter((r) => r.value > 0).sort((a, b) => b.value - a.value)
  return sorted.map((s, i) => ({ ...s, ofFirst: s.value / sorted[0].value, step: i === 0 ? null : s.value / sorted[i - 1].value }))
}
