import type { ClickAction } from '../../../shared/cardActions.ts'
import { dbRefLabel, isDbRef } from '../../../shared/database.ts'
import { isUrlRef, urlDisplayName } from '../../../shared/importUrl.ts'
import { parseSqlKey } from '../../../shared/sql.ts'
import type { ChartSpec, DatasetInfo } from '../../../shared/types'
import type { CardLayout, TextBlock } from './dashLayout.ts'

export type Tab = 'data' | 'profile' | 'explore' | 'insights' | 'sql' | 'dashboard'

export interface Pin {
  id: string
  title: string
  /** Pins follow the file, not the in-memory dataset id, so they survive restarts. Saved in the workspace as a dataset reference. */
  path: string
  /** Excel worksheet the chart was built on. Pins saved before sheets existed have none and mean the first sheet. */
  sheet?: string
  spec: Omit<ChartSpec, 'datasetId'>
  /** Apply the dashboard's shared filters to this chart; absent means yes, so older pins still inherit. */
  inheritFilters?: boolean
  /** Size preset on the dashboard grid; missing means half width, normal height. */
  layout?: CardLayout
  /** What clicking a mark on this card does (#59); absent means whatever the dashboard's "Click a mark to filter other charts" switch says. */
  click?: ClickAction
}

/**
 * Whether a pin belongs to a dataset: same file, and the same sheet for Excel (old pins match the first sheet). A dataset
 * opened from a web address has the address as its `path` (compared exactly, query string included), so its pins match
 * the same way.
 */
export function pinMatches(pin: Pick<Pin, 'path' | 'sheet'>, ds: Pick<DatasetInfo, 'path' | 'sheet' | 'sheetIndex'>): boolean {
  if (pin.path !== ds.path) return false
  if (pin.sheet === undefined) return ds.sheet === undefined || ds.sheetIndex === 0
  return pin.sheet === ds.sheet
}

/** Human label for what a pin needs opened, e.g. `book.xlsx / Q1`. */
export function pinSource(pin: Pick<Pin, 'path' | 'sheet'>): string {
  const sql = parseSqlKey(pin.path)
  if (sql) return sql.name
  if (isDbRef(pin.path)) return dbRefLabel(pin.path)
  const file = isUrlRef(pin.path) ? urlDisplayName(pin.path) : (pin.path.split(/[\\/]/).pop() ?? pin.path)
  return pin.sheet === undefined ? file : `${file} / ${pin.sheet}`
}

/** One entry in the dashboard's ordered list: a pinned chart or a text block. */
export type DashItem = Pin | TextBlock

export function defaultSpec(ds: DatasetInfo): ChartSpec {
  const time = ds.columns.find((c) => c.kind === 'temporal')
  const numeric = ds.columns.filter((c) => c.kind === 'numeric' && !c.coded && !/(^|_|\s)id$/i.test(c.name))
  const measure = numeric.find((c) => /sales|revenue|amount|total|price|profit|cost|value/i.test(c.name)) ?? numeric[0]
  const dim = ds.columns.find((c) => c.kind === 'text')
  const base: ChartSpec = { datasetId: ds.id, chart: 'bar', timeBin: 'month', agg: 'sum', filters: [], limit: 30 }
  if (time && measure) return { ...base, chart: 'line', x: time.name, y: measure.name }
  if (dim && measure) return { ...base, x: dim.name, y: measure.name }
  if (measure) return { ...base, chart: 'histogram', x: measure.name }
  return { ...base, x: dim?.name, agg: 'count' }
}
