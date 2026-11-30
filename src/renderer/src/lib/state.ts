import type { ChartSpec, DatasetInfo } from '../../../shared/types'

export type Tab = 'data' | 'profile' | 'explore' | 'insights' | 'dashboard'

export interface Pin {
  id: string
  title: string
  /** Pins follow the file, not the in-memory dataset id, so they survive restarts. */
  path: string
  spec: Omit<ChartSpec, 'datasetId'>
}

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

export function loadPins(): Pin[] {
  try {
    const raw = localStorage.getItem('sightline.pins')
    return raw ? (JSON.parse(raw) as Pin[]) : []
  } catch {
    return []
  }
}

export function savePins(pins: Pin[]): void {
  try {
    localStorage.setItem('sightline.pins', JSON.stringify(pins))
  } catch {
    /* storage unavailable: pins last for this session only */
  }
}
