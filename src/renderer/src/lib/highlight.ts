import type { EChartsOption } from 'echarts'
import { codeOf } from '../../../shared/codes.ts'
import type { ChartSpec, ColumnInfo, Filter } from '../../../shared/types'

/**
 * Highlighting across dashboard cards (#59). Clicking a mark on a card set to "highlight" does not filter anything: the
 * filters the mark implies (the ones a click-to-filter would add, see `pickFilters`) are handed to the other cards from the
 * same file, and each card dims the marks that do not match them. A card the mark says nothing about is left as it is.
 */

/** How visible a dimmed mark stays. */
export const DIMMED = 0.22

/** The chart types whose marks can be matched to a picked value: their categories (or slices) are values of X. */
const BY_X = new Set<string>(['bar', 'line', 'area', 'pie'])
/** The chart types whose series are values of "Split by". */
const BY_SERIES = new Set<string>(['bar', 'line', 'area'])

type Shape = Pick<ChartSpec, 'chart' | 'x' | 'color' | 'timeBin'>

interface Matcher {
  /** Whether a category (or pie slice) of X is the picked one. */
  x?: (category: string) => boolean
  /** Whether a series is the picked one. */
  series?: (name: string) => boolean
}

/** Whether a label a chart shows is one of the values of an `in` filter on that column (a code is shown by its label). */
function holds(column: ColumnInfo | undefined, f: Filter, label: string): boolean {
  const value = column?.coded ? codeOf(column.coded.labels, label) : label
  return value !== null && (f.values ?? []).includes(value)
}

/**
 * What a card can tell apart in `filters`: the marks of its X field and the series of its Split-by field. A filter that is
 * not a list of values (a histogram's range), or is on another field, or on a date grouped differently from this card's,
 * says nothing about this card. Null when nothing applies, so the card is drawn as usual.
 */
export function highlightMatcher(spec: Shape, columns: ColumnInfo[], filters: Filter[]): Matcher | null {
  const out: Matcher = {}
  for (const f of filters) {
    if (f.op !== 'in' || !f.values) continue
    if (BY_X.has(spec.chart) && spec.x !== undefined && f.field === spec.x) {
      const column = columns.find((c) => c.name === spec.x)
      const bin = column?.kind === 'temporal' ? (spec.timeBin === 'none' ? 'month' : spec.timeBin) : undefined
      if (f.bin === undefined || f.bin === bin) out.x = (category) => holds(column, f, category)
    } else if (BY_SERIES.has(spec.chart) && spec.color !== undefined && f.field === spec.color) {
      const column = columns.find((c) => c.name === spec.color)
      out.series = (name) => holds(column, f, name)
    }
  }
  return out.x || out.series ? out : null
}

type Loose = Record<string, unknown>

/** The labels of the chart's category axis, whichever way the bars run. */
function categories(option: EChartsOption): string[] | null {
  for (const key of ['xAxis', 'yAxis'] as const) {
    const axis = option[key] as Loose | Loose[] | undefined
    if (axis && !Array.isArray(axis) && axis.type === 'category' && Array.isArray(axis.data)) return (axis.data as unknown[]).map(String)
  }
  return null
}

/** `option` with the marks that do not match `filters` dimmed. It is returned as it is when the card has nothing to match. */
export function highlightOption(option: EChartsOption, spec: Shape, columns: ColumnInfo[], filters: Filter[]): EChartsOption {
  const match = highlightMatcher(spec, columns, filters)
  if (!match || !Array.isArray(option.series)) return option
  const cats = categories(option)
  const dimX = match.x && cats ? match.x : undefined
  const dimSeries = match.series
  const pie = spec.chart === 'pie'
  if (!dimSeries && !dimX && !pie) return option

  const series = (option.series as Loose[]).map((s) => {
    if (s.type === 'pie' && match.x && Array.isArray(s.data)) {
      return {
        ...s,
        data: (s.data as Loose[]).map((d) => (match.x!(String(d.name)) ? d : { ...d, itemStyle: { ...(d.itemStyle as Loose | undefined), opacity: DIMMED } }))
      }
    }
    if ((s.type !== 'bar' && s.type !== 'line') || !Array.isArray(s.data)) return s
    const picked = dimSeries ? dimSeries(String(s.name)) : true
    if (!picked) return s.type === 'bar' ? { ...s, itemStyle: { ...(s.itemStyle as Loose | undefined), opacity: DIMMED } } : fade(s)
    if (!dimX || !cats) return s
    const data = (s.data as unknown[]).map((v, i) => {
      if (v === null || v === undefined) return v
      const on = dimX(cats[i] ?? '')
      if (s.type === 'bar') return on ? v : { value: v, itemStyle: { opacity: DIMMED } }
      // A line has no marks to dim, so the matching points are drawn large and the others as the chart drew them.
      return on ? { value: v, symbol: 'circle', symbolSize: 13 } : s.showSymbol === false ? { value: v, symbol: 'none' } : v
    })
    return s.type === 'line' ? { ...s, showSymbol: true, data } : { ...s, data }
  })
  return { ...option, series } as EChartsOption
}

/** A line (and its area, if it has one) drawn faint. */
function fade(s: Loose): Loose {
  return {
    ...s,
    lineStyle: { ...(s.lineStyle as Loose | undefined), opacity: DIMMED },
    itemStyle: { ...(s.itemStyle as Loose | undefined), opacity: DIMMED },
    ...(s.areaStyle ? { areaStyle: { ...(s.areaStyle as Loose), opacity: 0.04 } } : {})
  }
}
