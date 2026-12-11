import { describe, expect, it } from 'vitest'
import { categoryAxis, categoryLabelLayout, padForTiltedLabels, textWidth, type ChartContext } from './chartKit.ts'

const ctx = (width?: number): ChartContext => ({ dark: false, ...(width ? { width } : {}) })
const long = 'PARKING LOT / GARAGE (NON RESIDENTIAL)'
const labelOf = (axis: Record<string, unknown>): { width: number; rotate?: number } => axis.axisLabel as { width: number; rotate?: number }

describe('categoryLabelLayout', () => {
  it('measures the text it has to fit (estimated without a canvas)', () => {
    expect(textWidth('')).toBe(0)
    expect(textWidth('abcd')).toBeLessThan(textWidth('abcdefgh'))
  })

  it('keeps the old fixed width while the chart size is not known', () => {
    expect(categoryLabelLayout(ctx(), [long], 'y').width).toBe(120)
    expect(categoryLabelLayout(ctx(), ['Hi'], 'y').width).toBeLessThan(120)
  })

  it('gives side labels the room their names need, up to 40% of the chart', () => {
    const need = Math.ceil(textWidth(long)) + 4
    expect(need).toBeGreaterThan(120)
    expect(categoryLabelLayout(ctx(1000), [long, 'STREET'], 'y').width).toBe(need)
    // A narrow chart caps it, but never below the old width.
    expect(categoryLabelLayout(ctx(400), [long], 'y').width).toBe(160)
    expect(categoryLabelLayout(ctx(200), [long], 'y').width).toBe(120)
  })

  it('shows more of a side label as the chart gets wider', () => {
    const at = (w: number): number => categoryLabelLayout(ctx(w), [long], 'y').width
    expect(at(500)).toBeGreaterThan(at(400))
    expect(at(900)).toBeGreaterThanOrEqual(at(500))
  })

  it('leaves bottom labels level when they fit side by side', () => {
    const l = categoryLabelLayout(ctx(1000), ['Mon', 'Tue', 'Wed'], 'x')
    expect(l.rotate).toBeUndefined()
    expect(l.width).toBe(Math.ceil(textWidth('Mon')) + 4)
  })

  it('tilts a few long bottom labels instead of cutting them, and only when allowed', () => {
    const names = Array.from({ length: 6 }, (_, i) => `${long} ${i}`)
    const l = categoryLabelLayout(ctx(700), names, 'x')
    expect(l.rotate).toBe(35)
    expect(l.width).toBe(160)
    expect(categoryLabelLayout(ctx(700), names, 'x', false).rotate).toBeUndefined()
  })

  it('thins many bottom labels rather than tilting them', () => {
    const dates = Array.from({ length: 200 }, (_, i) => `2026-01-${String(i).padStart(3, '0')}`)
    expect(categoryLabelLayout(ctx(900), dates, 'x').rotate).toBeUndefined()
  })
})

describe('padForTiltedLabels', () => {
  const grid = { left: 8, right: 16, top: 16, bottom: 8, containLabel: true }
  const option = (data: string[], rotate?: number) => ({ grid, xAxis: { type: 'category' as const, data, axisLabel: { rotate, width: 120 } } })

  it('makes room at the left for a tilted name that hangs past the edge', () => {
    const padded = padForTiltedLabels(option(['A', long, 'C', 'D', 'E', 'F', 'G', 'H'], 35), ctx(300))
    expect((padded.grid as { left: number }).left).toBeGreaterThan(8)
  })

  it('leaves the grid alone for level labels, short names and an unknown width', () => {
    const level = option([long, 'B'], 0)
    expect(padForTiltedLabels(level, ctx(600))).toBe(level)
    const short = option(['A', 'B', 'C'], 35)
    expect(padForTiltedLabels(short, ctx(900))).toBe(short)
    const tilted = option([long, 'B'], 35)
    expect(padForTiltedLabels(tilted, ctx())).toBe(tilted)
  })
})

describe('categoryAxis', () => {
  it('treats a reversed axis as the side one', () => {
    expect(labelOf(categoryAxis(ctx(1000), [long], true)).width).toBe(Math.ceil(textWidth(long)) + 4)
    expect(labelOf(categoryAxis(ctx(1000), [long, 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i', 'j', 'k', 'l', 'm'], false)).width).toBeLessThanOrEqual(160)
  })
})
