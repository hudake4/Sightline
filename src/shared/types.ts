export type ColumnKind = 'numeric' | 'temporal' | 'boolean' | 'text'

export interface ColumnInfo {
  name: string
  type: string
  kind: ColumnKind
}

export interface DatasetInfo {
  id: string
  name: string
  path: string
  rowCount: number
  columns: ColumnInfo[]
}

export interface OpenResult {
  datasets: DatasetInfo[]
  errors: string[]
}

export interface Histogram {
  start: number
  end: number
  counts: number[]
}

export interface ColumnProfile {
  name: string
  kind: ColumnKind
  type: string
  count: number
  nulls: number
  distinct: number
  min: number | string | null
  max: number | string | null
  mean?: number | null
  stddev?: number | null
  q1?: number | null
  median?: number | null
  q3?: number | null
  outliers?: number
  histogram?: Histogram
  top?: { value: string; count: number }[]
}

export interface DatasetProfile {
  rowCount: number
  duplicateRows: number
  columns: ColumnProfile[]
}

export type Agg = 'sum' | 'avg' | 'min' | 'max' | 'median' | 'count' | 'countd'
export type ChartType = 'bar' | 'line' | 'area' | 'scatter' | 'histogram' | 'pie' | 'heatmap'
export type TimeBin = 'none' | 'year' | 'quarter' | 'month' | 'week' | 'day'

export interface Filter {
  field: string
  /** 'in' matches any of `values`; 'range' uses min/max (numeric or ISO date). */
  op: 'in' | 'range'
  values?: string[]
  min?: number | string
  max?: number | string
  /** For 'in' on a temporal field: match values after truncating the field to this bin. */
  bin?: TimeBin
}

export interface ChartSpec {
  datasetId: string
  chart: ChartType
  x?: string
  timeBin: TimeBin
  y?: string
  agg: Agg
  color?: string
  filters: Filter[]
  limit: number
}

export interface ChartRow {
  x: string | number | null
  y: number | null
  c?: string | null
  /** Upper edge of a histogram bin. */
  x2?: number
}

export interface ChartResult {
  rows: ChartRow[]
  /** True when categories were cut off or points were sampled. */
  truncated: boolean
  /** Row count of the filtered dataset. */
  matched: number
}

export type InsightSeverity = 'info' | 'notable' | 'warning'

export interface Insight {
  id: string
  severity: InsightSeverity
  category: 'quality' | 'correlation' | 'outlier' | 'trend' | 'distribution'
  title: string
  detail: string
  /** Chart the user can open to inspect the finding. */
  chart?: Partial<ChartSpec>
}

export interface DriverResult {
  dimension: string
  /** Share of variance in the measure explained by this dimension (0-1). */
  explained: number
  distinct: number
  top: { value: string; measure: number; share: number | null; count: number }[]
}

export interface BreakdownSpec {
  datasetId: string
  measure: string
  agg: Agg
  filters: Filter[]
}

export type PreviewRow = Record<string, string | number | boolean | null>

export interface SightlineApi {
  openDialog(): Promise<OpenResult>
  launchPaths(): Promise<string[]>
  openPaths(paths: string[]): Promise<OpenResult>
  pathForFile(file: File): string
  profile(datasetId: string): Promise<DatasetProfile>
  chart(spec: ChartSpec): Promise<ChartResult>
  distinctValues(datasetId: string, field: string, limit: number): Promise<string[]>
  insights(datasetId: string): Promise<Insight[]>
  drivers(spec: BreakdownSpec): Promise<DriverResult[]>
  preview(datasetId: string, limit: number): Promise<PreviewRow[]>
  exportPdf(defaultName: string): Promise<string | null>
  closeDataset(datasetId: string): Promise<void>
}

