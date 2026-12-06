import type { BarSort, ChartSpec, ColumnInfo } from './types'

/** What the sort needs to know about the X field: a column, or the renderer's `kind` and "is a code" flag. */
export type SortColumn = Pick<ColumnInfo, 'kind'> & { coded?: unknown }

/** The orders a bar chart's categories can be put in. A chart without one keeps today's order: value, high to low. */
export const BAR_SORTS: BarSort[] = ['value-desc', 'value-asc', 'alpha']

export const BAR_SORT_LABEL: Record<BarSort, string> = {
  'value-desc': 'Value, high to low',
  'value-asc': 'Value, low to high',
  alpha: 'Name, A to Z'
}

export function isBarSort(v: unknown): v is BarSort {
  return typeof v === 'string' && (BAR_SORTS as string[]).includes(v)
}

/**
 * True when the sort control applies: a bar chart whose X field is a category (text, true/false, or a code shown by its
 * labels). Dates and numbers keep their natural order on the axis.
 */
export function sortApplies(chart: ChartSpec['chart'], x: string | undefined, col: SortColumn | undefined): boolean {
  return chart === 'bar' && !!x && !!col && (col.kind === 'text' || col.kind === 'boolean' || !!col.coded)
}

/** The spec with its sort dropped where it cannot apply, so switching chart type or X field never leaves a stale one. */
export function fitSort<T extends Pick<ChartSpec, 'chart' | 'x' | 'sort'>>(spec: T, col: SortColumn | undefined): T {
  if (spec.sort === undefined || (isBarSort(spec.sort) && sortApplies(spec.chart, spec.x, col))) return spec
  return { ...spec, sort: undefined }
}
