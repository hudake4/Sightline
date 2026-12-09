// Forecasting (#67): Holt smoothing over a regular grid of periods, gap handling, the minimum-history rule and the interval.
import { describe, expect, it } from 'vitest'
import { forecastSeries, horizonFor, MAX_GAP_SHARE, MIN_PERIODS, periodLabel, stepPeriod, type SeriesPoint } from './forecast.ts'

const DAY = 86_400_000
const day0 = Date.UTC(2024, 0, 1)
const days = (ys: (number | null)[]): SeriesPoint[] => ys.flatMap((y, i) => (y === null ? [] : [{ t: day0 + i * DAY, y }]))
const months = (ys: (number | null)[]): SeriesPoint[] => ys.flatMap((y, i) => (y === null ? [] : [{ t: stepPeriod(day0, 'month', i), y }]))
/** A deterministic wobble so a series is not a perfect line. */
const wobble = (i: number): number => 3 * Math.sin(i * 12.9898) + 2 * Math.cos(i * 4.1414)
const linear = (n: number, slope = 2, start = 10): number[] => Array.from({ length: n }, (_, i) => start + slope * i)

describe('stepPeriod and periodLabel', () => {
  it('steps by calendar periods, not by a fixed number of days', () => {
    expect(periodLabel(stepPeriod(Date.UTC(2024, 0, 1), 'month'))).toBe('2024-02-01')
    expect(periodLabel(stepPeriod(Date.UTC(2024, 0, 1), 'month', 13))).toBe('2025-02-01')
    expect(periodLabel(stepPeriod(Date.UTC(2024, 10, 1), 'quarter'))).toBe('2025-02-01')
    expect(periodLabel(stepPeriod(Date.UTC(2024, 0, 1), 'year', 2))).toBe('2026-01-01')
    expect(periodLabel(stepPeriod(Date.UTC(2024, 0, 1), 'week'))).toBe('2024-01-08')
    expect(periodLabel(stepPeriod(Date.UTC(2024, 1, 28), 'day', 2))).toBe('2024-03-01')
  })
})

describe('horizonFor', () => {
  it('is a quarter of the history, between 3 and 12 periods', () => {
    expect([8, 12, 24, 48, 200].map(horizonFor)).toEqual([3, 3, 6, 12, 12])
  })
})

describe('forecastSeries', () => {
  it('continues a straight line exactly, with an interval of no width', () => {
    const out = forecastSeries(days(linear(20)), 'day')
    expect(out.ok).toBe(true)
    if (!out.ok) return
    const { points, anchor } = out.band
    expect(points).toHaveLength(horizonFor(20))
    expect(anchor).toEqual({ x: day0 + 19 * DAY, y: 48 })
    points.forEach((p, i) => {
      expect(p.x).toBe(day0 + (20 + i) * DAY)
      expect(p.y).toBeCloseTo(10 + 2 * (20 + i), 6)
      expect(p.hi - p.lo).toBeLessThan(1e-6)
    })
  })

  it('is deterministic: the same history always gives the same numbers', () => {
    const history = days(linear(30).map((y, i) => y + wobble(i)))
    expect(forecastSeries(history, 'day')).toEqual(forecastSeries(history, 'day'))
    expect(forecastSeries([...history].reverse(), 'day')).toEqual(forecastSeries(history, 'day'))
  })

  it('follows a rising and a falling series, and puts the estimate inside its interval', () => {
    for (const slope of [3, -3]) {
      const out = forecastSeries(days(linear(36, slope, 200).map((y, i) => y + wobble(i))), 'day')
      expect(out.ok).toBe(true)
      if (!out.ok) continue
      const { points, anchor } = out.band
      expect(Math.sign(points[points.length - 1].y - anchor.y)).toBe(Math.sign(slope))
      for (const p of points) {
        expect(p.lo).toBeLessThan(p.y)
        expect(p.hi).toBeGreaterThan(p.y)
        expect(p.y - p.lo).toBeCloseTo(p.hi - p.y, 9)
      }
    }
  })

  it('widens the interval the further ahead it looks', () => {
    const out = forecastSeries(days(linear(40).map((y, i) => y + 5 * wobble(i))), 'day')
    expect(out.ok).toBe(true)
    if (!out.ok) return
    const widths = out.band.points.map((p) => p.hi - p.lo)
    expect(widths[0]).toBeGreaterThan(0)
    for (let i = 1; i < widths.length; i++) expect(widths[i]).toBeGreaterThan(widths[i - 1])
  })

  it('refuses a series shorter than the minimum, and accepts one of exactly the minimum', () => {
    const short = forecastSeries(days(linear(MIN_PERIODS - 1)), 'day')
    expect(short).toEqual({ ok: false, reason: `it has ${MIN_PERIODS - 1} periods of data and at least ${MIN_PERIODS} are needed` })
    expect(forecastSeries([], 'day')).toMatchObject({ ok: false })
    expect(forecastSeries(days([5]), 'day')).toEqual({ ok: false, reason: 'it has 1 period of data and at least 8 are needed' })
    expect(forecastSeries(days(linear(MIN_PERIODS)), 'day').ok).toBe(true)
  })

  it('does not count missing or non-finite values toward the minimum', () => {
    const points = [...days(linear(MIN_PERIODS - 1)), { t: day0 + 99 * DAY, y: Number.NaN }, { t: day0 + 100 * DAY, y: Infinity }]
    expect(forecastSeries(points, 'day')).toMatchObject({ ok: false })
  })

  it('fills a gap in the middle by a straight line between its neighbours and says how many it filled', () => {
    const ys = linear(20)
    const gappy = days(ys.map((y, i) => (i === 7 || i === 8 ? null : y)))
    const out = forecastSeries(gappy, 'day')
    expect(out.ok).toBe(true)
    if (!out.ok) return
    expect(out.band.n).toBe(18)
    expect(out.band.filled).toBe(2)
    // The interpolated points lie on the line the data follows, so the forecast is the same as without the gap.
    const whole = forecastSeries(days(ys), 'day')
    expect(whole.ok && out.band.points.map((p) => p.y)).toEqual(whole.ok ? whole.band.points.map((p) => p.y) : [])
  })

  it('steps through months of different lengths without counting a short month as a gap', () => {
    const out = forecastSeries(months(linear(24, 5, 100).map((y, i) => y + wobble(i))), 'month')
    expect(out.ok).toBe(true)
    if (!out.ok) return
    expect(out.band.filled).toBe(0)
    expect(out.band.points.map((p) => periodLabel(p.x))).toEqual(['2026-01-01', '2026-02-01', '2026-03-01', '2026-04-01', '2026-05-01', '2026-06-01'])
  })

  it('refuses a series with too many periods missing', () => {
    const ys = linear(20)
    const tooMany = days(ys.map((y, i) => (i % 2 === 1 && i < 15 ? null : y)))
    const out = forecastSeries(tooMany, 'day')
    expect(out.ok).toBe(false)
    if (out.ok) return
    expect(out.reason).toMatch(/have no data/)
    // Just under the limit is fine.
    const allowed = Math.floor(MAX_GAP_SHARE * 20)
    const ok = forecastSeries(days(ys.map((y, i) => (i >= 1 && i <= allowed - 1 ? null : y))), 'day')
    expect(ok.ok).toBe(true)
  })

  it('refuses dates that do not sit on the chart’s periods', () => {
    const off = days(linear(10)).map((p, i) => (i === 4 ? { ...p, t: p.t + DAY / 2 } : p))
    expect(forecastSeries(off, 'day')).toEqual({ ok: false, reason: 'its dates do not line up with the chart’s periods' })
  })

  it('gives a flat series a flat forecast, and handles a huge or tiny scale', () => {
    const flat = forecastSeries(days(Array(12).fill(7)), 'day')
    expect(flat.ok && flat.band.points.every((p) => Math.abs(p.y - 7) < 1e-9)).toBe(true)
    for (const scale of [1e-9, 1e12]) {
      const out = forecastSeries(days(linear(20).map((y, i) => (y + wobble(i)) * scale)), 'day')
      expect(out.ok).toBe(true)
    }
  })

  it('uses the horizon it is given', () => {
    const out = forecastSeries(days(linear(20)), 'day', 5)
    expect(out.ok && out.band.points).toHaveLength(5)
  })
})
