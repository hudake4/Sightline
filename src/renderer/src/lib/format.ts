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
