import { chartDef } from '../../../shared/charts/index.ts'
import { defaultTitle } from '../../../shared/charts/wells.ts'
import type { Agg, ChartSpec, ColumnKind } from '../../../shared/types'

const compactFmt = new Intl.NumberFormat('en-US', { notation: 'compact', maximumFractionDigits: 1 })
const fullFmt = new Intl.NumberFormat('en-US', { maximumFractionDigits: 2 })
// Ratios such as margins live below 1, where one decimal would collapse axis ticks into duplicates.
const smallFmt = new Intl.NumberFormat('en-US', { maximumSignificantDigits: 2 })

export const compact = (n: number): string => (Math.abs(n) < 1 ? smallFmt.format(n) : compactFmt.format(n))
export const full = (n: number | null | undefined): string => (n === null || n === undefined ? '–' : fullFmt.format(n))
// Densities are tiny (the area under a curve is 1), so show significant digits rather than decimals.
const densityFmt = new Intl.NumberFormat('en-US', { maximumSignificantDigits: 3 })
export const density = (n: number | null | undefined): string => (n === null || n === undefined ? '–' : densityFmt.format(n))
export const percent =(n: number, digits = 0): string => `${(n * 100).toFixed(digits)}%`

/**
 * A date or timestamp as the charts name it: the day as `2024-03-09`, and the time after it only when it is not midnight
 * (`2024-03-09 14:30`, with seconds only when there are some). Anything that is not date-shaped comes back as it was.
 */
export function dateText(v: unknown): string {
  const s = String(v)
  const m = /^(\d{4}-\d{2}-\d{2})[ T](\d{2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?(.*)$/.exec(s)
  if (!m) return s
  const [, day, hh, mm, ss = '00', zone] = m
  if (hh === '00' && mm === '00' && ss === '00') return day
  return `${day} ${hh}:${mm}${ss === '00' ? '' : `:${ss}`}${zone}`
}

/** What a table cell shows for a value of a column of this kind: numbers and dates in the charts' own format, `null` for no value. */
export function cellText(kind: ColumnKind, v: unknown): string | null {
  if (v === null || v === undefined) return null
  if (kind === 'numeric') return full(Number(v))
  if (kind === 'temporal') return dateText(v)
  return String(v)
}

/** True for the kinds of column whose values line up to the right in a table (numbers and dates). */
export const alignsRight = (kind: ColumnKind): boolean => kind === 'numeric' || kind === 'temporal'

export const AGG_LABEL: Record<Agg, string> = {
  sum: 'Sum',
  avg: 'Average',
  median: 'Median',
  min: 'Min',
  max: 'Max',
  count: 'Count',
  countd: 'Distinct count'
}

export const NUMERIC_AGGS: Agg[] = ['sum', 'avg', 'median', 'min', 'max', 'count', 'countd']
export const GENERIC_AGGS: Agg[] = ['count', 'countd']

export function measureLabel(spec: Pick<ChartSpec, 'y' | 'agg'>): string {
  if (!spec.y || spec.agg === 'count') return 'Count of records'
  return `${AGG_LABEL[spec.agg]} of ${spec.y}`
}

export function kindGlyph(kind: ColumnKind): string {
  switch (kind) {
    case 'numeric':
      return '#'
    case 'temporal':
      return '◷'
    case 'boolean':
      return '◐'
    default:
      return 'Aa'
  }
}

export function chartTitle(spec: ChartSpec): string {
  const def = chartDef(spec.chart)
  if (def) return def.title ? def.title(spec) : defaultTitle(def, spec)
  const by = spec.color ? ` by ${spec.color}` : ''
  switch (spec.chart) {
    case 'histogram':
      return `Distribution of ${spec.x ?? '…'}${by}`
    case 'scatter':
      return `${spec.y ?? '…'} vs ${spec.x ?? '…'}${by}`
    case 'bubble':
      return `${spec.y ?? '…'} vs ${spec.x ?? '…'}, sized by ${spec.size ?? '…'}${by}`
    case 'density':
      return `Density of ${spec.x ?? '…'}${by}`
    case 'heatmap':
      return `${measureLabel(spec)}: ${spec.x ?? '…'} × ${spec.color ?? '…'}`
    case 'calendar':
      return `${measureLabel(spec)} by day of ${spec.x ?? '…'}`
    default:
      return `${measureLabel(spec)}${spec.x ? ` by ${spec.x}` : ''}${by}`
  }
}
