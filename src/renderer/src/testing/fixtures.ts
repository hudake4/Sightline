// Small builders for the data the renderer works with, so a component test says only what it cares about.
import type { ChartSpec, ColumnInfo, ColumnKind, DatasetInfo } from '../../../shared/types'

export function column(name: string, kind: ColumnKind = 'text', extra: Partial<ColumnInfo> = {}): ColumnInfo {
  const type = kind === 'numeric' ? 'DOUBLE' : kind === 'temporal' ? 'DATE' : kind === 'boolean' ? 'BOOLEAN' : 'VARCHAR'
  return { name, type, kind, ...extra }
}

/** A sales-like dataset: a date, a region, a category and two numbers (one of them an id). */
export function dataset(extra: Partial<DatasetInfo> = {}): DatasetInfo {
  return {
    id: 'ds1',
    name: 'sales.csv',
    path: 'C:\\data\\sales.csv',
    rowCount: 1200,
    columns: [column('order_date', 'temporal'), column('region'), column('category'), column('revenue', 'numeric'), column('order_id', 'numeric')],
    ...extra
  }
}

export function spec(extra: Partial<ChartSpec> = {}): ChartSpec {
  return { datasetId: 'ds1', chart: 'bar', timeBin: 'month', agg: 'sum', filters: [], limit: 30, ...extra }
}
