import type { ChartSpec, DatasetInfo } from '../../../shared/types'
import { sanitizeItems, type CardLayout, type TextBlock } from './dashLayout.ts'

export type Tab = 'data' | 'profile' | 'explore' | 'insights' | 'dashboard'

export interface Pin {
  id: string
  title: string
  /** Pins follow the file, not the in-memory dataset id, so they survive restarts. */
  path: string
  /** Excel worksheet the chart was built on. Pins saved before sheets existed have none and mean the first sheet. */
  sheet?: string
  spec: Omit<ChartSpec, 'datasetId'>
  /** Apply the dashboard's shared filters to this chart; absent means yes, so older pins still inherit. */
  inheritFilters?: boolean
  /** Size preset on the dashboard grid; missing means half width, normal height. */
  layout?: CardLayout
}

/** Whether a pin belongs to a dataset: same file, and the same sheet for Excel (old pins match the first sheet). */
export function pinMatches(pin: Pick<Pin, 'path' | 'sheet'>, ds: Pick<DatasetInfo, 'path' | 'sheet' | 'sheetIndex'>): boolean {
  if (pin.path !== ds.path) return false
  if (pin.sheet === undefined) return ds.sheet === undefined || ds.sheetIndex === 0
  return pin.sheet === ds.sheet
}

/** Human label for what a pin needs opened, e.g. `book.xlsx / Q1`. */
export function pinSource(pin: Pick<Pin, 'path' | 'sheet'>): string {
  const file = pin.path.split(/[\\/]/).pop() ?? pin.path
  return pin.sheet === undefined ? file : `${file} / ${pin.sheet}`
}

/** One entry in the dashboard's ordered list: a pinned chart or a text block. */
export type DashItem = Pin | TextBlock

export function defaultSpec(ds: DatasetInfo): ChartSpec {
  const time = ds.columns.find((c) => c.kind === 'temporal')
  const numeric = ds.columns.filter((c) => c.kind === 'numeric' && !/(^|_|\s)id$/i.test(c.name))
  const measure = numeric.find((c) => /sales|revenue|amount|total|price|profit|cost|value/i.test(c.name)) ?? numeric[0]
  const dim = ds.columns.find((c) => c.kind === 'text')
  const base: ChartSpec = { datasetId: ds.id, chart: 'bar', timeBin: 'month', agg: 'sum', filters: [], limit: 30 }
  if (time && measure) return { ...base, chart: 'line', x: time.name, y: measure.name }
  if (dim && measure) return { ...base, x: dim.name, y: measure.name }
  if (measure) return { ...base, chart: 'histogram', x: measure.name }
  return { ...base, x: dim?.name, agg: 'count' }
}

export function loadPins(): DashItem[] {
  try {
    const raw = localStorage.getItem('sightline.pins')
    return raw ? sanitizeItems<DashItem>(JSON.parse(raw)) : []
  } catch {
    return []
  }
}

export function savePins(pins: DashItem[]): void {
  try {
    localStorage.setItem('sightline.pins', JSON.stringify(pins))
  } catch {
    /* storage unavailable: pins last for this session only */
  }
}
