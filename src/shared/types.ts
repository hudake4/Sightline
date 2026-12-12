import type { CleaningFix, CleaningMode, CleaningPreview, CleaningResult, CleaningStep, CleaningStepDraft, StepStatus } from './cleaning'
import type { DbConnection, DbOrigin, DbTableRef, DbTablesResult } from './database'
import type { ImportEvent } from './import'
import type { ColumnChanges } from './refresh'
import type { SqlDef, SqlResult } from './sql'
import type { Workspace, WorkspaceOpenResult, WorkspaceSaveResult } from './workspace'
import type { UpdateState } from './updateState'

export type ColumnKind = 'numeric' | 'temporal' | 'boolean' | 'text'

export interface ColumnInfo {
  name: string
  type: string
  kind: ColumnKind
  /** True for calculated fields. */
  calculated?: boolean
  /**
   * Set on the numeric code Sightline derives from a text column (see shared/codes.ts): value n stands for
   * `labels[n - 1]`. Charts show the labels wherever the code would appear.
   */
  coded?: { source: string; labels: string[] }
}

export interface DatasetInfo {
  id: string
  name: string
  path: string
  rowCount: number
  columns: ColumnInfo[]
  /** Excel worksheet this dataset was read from; together with `path` it identifies the source. */
  sheet?: string
  /** Position of `sheet` in the workbook (0 = first). Pins saved before sheets existed meant the first sheet. */
  sheetIndex?: number
  /** 1-based row of `sheet` that supplied the column names (the row actually used), saved in workspaces. */
  headerRow?: number
  /** Layout problems found on import (merged cells, multi-row headers, skipped title rows...). */
  warnings?: string[]
  /** Set on joined datasets: how to rebuild them. Their `path` is derived from it (see shared/join.ts). */
  join?: JoinDef
  /** Set on datasets saved from a query of the SQL console (#60): the query that builds them. Their `path` is derived from it (see shared/sql.ts). */
  sql?: SqlDef
  /**
   * Set on datasets read from a database (#64): the connection (never its password) and the table. A snapshot, like a file:
   * Refresh reads the table again. Their `path` is derived from it (see shared/database.ts `dbRef`).
   */
  db?: DbOrigin
}

export type JoinType = 'inner' | 'left' | 'right' | 'full'

/** A join between two loaded datasets, referenced by their source key (`path`), so it can be re-created on restart. */
export interface JoinDef {
  left: string
  right: string
  /** Column pairs that must be equal: `left` names a column of the left dataset, `right` one of the right. */
  keys: { left: string; right: string }[]
  type: JoinType
}

export interface JoinPreview {
  columns: ColumnInfo[]
  rows: PreviewRow[]
  leftRows: number
  rightRows: number
  /** Rows where both sides matched; a key that repeats on either side counts every combination. */
  matched: number
  leftOnly: number
  rightOnly: number
  /** Row count of the result for the chosen join type. */
  resultRows: number
  /** Extra copies of left rows caused by duplicate keys on the right (fan-out), and vice versa. */
  leftRepeated: number
  rightRepeated: number
  /** Columns renamed because both datasets have a column of that name. */
  renamed: { side: 'left' | 'right'; from: string; to: string }[]
  warnings: string[]
}

export interface OpenResult {
  datasets: DatasetInfo[]
  errors: string[]
  /** Workbooks with several sheets that still need the user to choose; nothing is imported for them yet. */
  workbooks?: WorkbookInfo[]
  /** The user cancelled the import: the files before the cancel are in datasets, the rest were not loaded. */
  canceled?: boolean
}

export interface SheetPreviewRow {
  /** 1-based row number in the sheet. */
  row: number
  cells: string[]
}

export interface SheetInfo {
  name: string
  index: number
  hidden: boolean
  /** Non-empty rows below the suggested header row. */
  rowCount: number
  columnCount: number
  /** Suggested 1-based header row (first row about as wide as the table; skips titles). */
  headerRow: number
  preview: SheetPreviewRow[]
  warnings: string[]
}

export interface WorkbookInfo {
  path: string
  name: string
  sheets: SheetInfo[]
}

export interface SheetChoice {
  name: string
  /** 1-based header row; omit to use the suggested one. */
  headerRow?: number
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
/** Chart types wired through the hand-written switches in db.ts, chartOption.ts, ChartView.tsx and ExploreView.tsx. */
export type LegacyChartType = 'bar' | 'line' | 'area' | 'scatter' | 'bubble' | 'histogram' | 'density' | 'pie' | 'heatmap' | 'waterfall' | 'funnel' | 'calendar'
/**
 * Chart types plugged in through the per-chart registries (src/shared/charts, src/main/charts, src/renderer/src/lib/charts).
 * Every member already has a module in each registry; see docs/chart-types-design.md.
 */
export type ExtendedChartType = 'sankey' | 'sunburst' | 'radar' | 'candlestick' | 'parallel' | 'scatterMatrix' | 'kpi' | 'map'
export type ChartType = LegacyChartType | ExtendedChartType
export type TimeBin = 'none' | 'year' | 'quarter' | 'month' | 'week' | 'day'
/** How a bar chart orders its categories: by measure (high to low, low to high) or by name. */
export type BarSort = 'value-desc' | 'value-asc' | 'alpha'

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
  /** Numeric field that sizes the points of a bubble chart. */
  size?: string
  /** Fill opacity of bubbles (0.1-1); cosmetic, so it never re-runs the query. */
  opacity?: number
  /**
   * Wells that hold several fields, or that have their own name (`levels`, `measures`, `open`...), keyed by well id.
   * Only the extended chart types read it; `x`, `y`, `color` and `size` stay top-level single-field wells. Each chart's
   * definition in src/shared/charts lists the wells it reads. Field order is meaningful (ring order, axis order...).
   */
  wells?: Record<string, string[]>
  /** Per-chart settings of the extended chart types (comparison period, map region...), keyed by the chart's own names. */
  options?: Record<string, string | number | boolean>
  /** Order of a bar chart's categories, applied in the query before the top-N cut. Unset means value, high to low. */
  sort?: BarSort
  /** Draw a least-squares trend line (with its R²) over scatter, bubble, line and area charts; see shared/overlays.ts. */
  trend?: boolean
  /** Horizontal reference lines (average, median, a fixed value) on charts with a value axis; see shared/overlays.ts. */
  refLines?: RefLine[]
  /** Project a line chart over dates forward as an estimate with a prediction band (#67); see shared/forecast.ts. */
  forecast?: boolean
  filters: Filter[]
  limit: number
}

/** A reference line across a chart. `average` and `median` are worked out by the query; `constant` is `value`. */
export interface RefLine {
  kind: 'average' | 'median' | 'constant'
  /** The level of a `constant` line. */
  value?: number
}

/** A fitted trend line, worked out in the query over every matching row (not the sampled points that are drawn). */
export interface TrendFit {
  /** The series (color value) the line belongs to; absent when the chart is not split by color. */
  c?: string
  /** Points the fit is based on. */
  n: number
  slope: number
  intercept: number
  /** Share of the variation in Y the line explains (0-1); null when Y does not vary. */
  r2: number | null
  /**
   * Ends of the line in chart coordinates: the smallest and largest X of the series and the fitted Y there. On a date
   * axis X is a timestamp in milliseconds and the slope is per day.
   */
  x0: number
  y0: number
  x1: number
  y1: number
}

/** The next periods of one series, projected from its history (Holt's linear smoothing). An estimate, never data. */
export interface ForecastBand {
  /** The series (color value) the forecast belongs to; absent when the chart is not split by color. */
  c?: string
  /** Periods with a value the forecast learned from. */
  n: number
  /** Periods between the first and last that had no value and were filled in by a straight line. */
  filled: number
  alpha: number
  beta: number
  /** Coverage of the interval, 0.95. */
  level: number
  /** The last period of the history (start of the period in ms, and its value): where the forecast line starts from. */
  anchor: { x: number; y: number }
  /** The projected periods in order: start of the period in ms, the estimate and the ends of its interval. */
  points: { x: number; y: number; lo: number; hi: number }[]
}

/** What a chart's forecast came to: a band per series that could be forecast, and the reason for each that could not. */
export interface ForecastResult {
  bands: ForecastBand[]
  refused: { c?: string; reason: string }[]
}

export interface ChartRow {
  x: string | number | null
  y: number | null
  c?: string | null
  /** Upper edge of a histogram bin. */
  x2?: number
  /** Size value of a bubble point. */
  s?: number
  /** Values of several dimensions, in well order (Sankey steps, sunburst rings). Nulls read '(null)' like `x`. */
  path?: string[]
  /** Values of several measures, in well order (radar axes, OHLC, parallel axes, scatter-matrix columns). */
  v?: (number | null)[]
  /** Rows of the dataset the mark stands for (a map point: every row at that location or in that cell). */
  n?: number
}

export interface ChartResult {
  rows: ChartRow[]
  /** True when categories were cut off or points were sampled. */
  truncated: boolean
  /** Row count of the filtered dataset. */
  matched: number
  /** Scalar results that are not rows (a KPI's headline value and its prior period...), keyed by the chart's own names. */
  stats?: Record<string, number | null>
  /** Trend lines the spec asked for, one per series; absent when none was requested or none could be fitted. */
  trend?: TrendFit[]
  /** Levels of the `average` and `median` reference lines the spec asked for (null when there is nothing to average). */
  reference?: { average?: number | null; median?: number | null }
  /** The forecast the spec asked for (#67); absent when none was requested. Never part of `rows`, so exports of the data skip it. */
  forecast?: ForecastResult
}

export type InsightSeverity = 'info' | 'notable' | 'warning'

export type InsightCategory = 'quality' | 'correlation' | 'outlier' | 'trend' | 'distribution' | 'segment'

export interface InsightFact {
  label: string
  value: string
}

export interface Insight {
  id: string
  severity: InsightSeverity
  category: InsightCategory
  title: string
  /** One or two sentences saying what was found. */
  detail: string
  /** The numbers behind the finding. */
  facts?: InsightFact[]
  /** Concrete values that show the problem (misspellings, extreme values, rows that failed to parse...). */
  examples?: string[]
  /** Fields the finding is about. */
  columns?: string[]
  /** Why it matters and what to do about it. */
  advice?: string
  /** Strength of the evidence (0-1); orders findings of the same severity. */
  score?: number
  /** Chart the user can open to inspect the finding. */
  chart?: Partial<ChartSpec>
  /** One-click cleaning steps that fix the finding (#65); each becomes a button. */
  fixes?: CleaningFix[]
}

export interface InsightReport {
  insights: Insight[]
  /** Limits of the analysis: checks that could not run, columns that were left out, fields that were chosen automatically. */
  notes: string[]
  rows: number
  columns: number
  /** Time the analysis took. */
  ms: number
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

export interface DataSort {
  column: string
  dir: 'asc' | 'desc'
}

/** One page of the Data tab. `limit` defaults to 100 and is capped at 500; `search` matches any shown column, ignoring case. */
export interface DataPageRequest {
  datasetId: string
  offset: number
  limit?: number
  sort?: DataSort | null
  search?: string
}

export interface DataPageResult {
  rows: PreviewRow[]
  /** Rows matching the search (all rows without one), not just this page. */
  total: number
  offset: number
  limit: number
  sort: DataSort | null
  /** The search as applied (trimmed). */
  search: string
}

/** A calculated field definition; plain data so it can be saved with a workspace. */
export interface CalcField {
  name: string
  expression: string
}

/** Live check of one calculated field: its result type and the first rows, or why it is invalid. */
export type CalcCheck =
  | {
      ok: true
      type: string
      kind: ColumnKind
      /** Fields the expression reads followed by the field itself; `rows` follow this order. */
      columns: string[]
      rows: (string | number | boolean | null)[][]
      nonNull: number
      total: number
    }
  | { ok: false; error: string; target: 'name' | 'expression'; at?: number }

export type CalcResult = { ok: true; dataset: DatasetInfo } | { ok: false; error: string; field: string }

/**
 * How a Refresh ended (#50). On success the dataset keeps its id; `dataset` is the new data with the calculated fields
 * that still work applied, and `calcFields` are exactly those (the rest are in `calcFailures`, with why). Otherwise nothing
 * changed: the old data is still loaded.
 */
export type RefreshResult =
  | { ok: true; dataset: DatasetInfo; changes: ColumnChanges; calcFields: CalcField[]; calcFailures: { name: string; error: string }[]; cleaningStatus?: StepStatus[] }
  | { ok: false; canceled: boolean; error: string }

/** File formats of the data exports. */
export type ExportFormat = 'csv' | 'xlsx'

/** A table to export: what the Table view of a chart (or the Insights list) shows. Cells are plain values. */
export interface ExportTable {
  columns: { label: string; numeric?: boolean }[]
  rows: (string | number | boolean | null)[][]
}

/** How an export ended. The file name always comes from the save dialog; `canceled` means the user closed it. */
export type ExportResult =
  | {
      status: 'saved'
      file: string
      /** Data rows written (not counting the header). */
      rows: number
      /** Rows the data has in all, when fewer were written (Excel's row limit). */
      totalRows?: number
      /** Things the user should know about the file: truncated rows, shortened cells... */
      notes: string[]
    }
  | { status: 'canceled' }
  | { status: 'failed'; error: string }

/** Picture and page exports of the dashboard (the PDF has its own call). */
export type DashboardExportFormat = 'png' | 'html'

/** How a dashboard export ended; the file always comes from the save dialog and `canceled` means the user closed it. */
export type DashboardExportResult =
  | { status: 'saved'; file: string; bytes: number; notes: string[] }
  | { status: 'canceled' }
  | { status: 'failed'; error: string }

export interface SightlineApi {
  openDialog(): Promise<OpenResult>
  launchPaths(): Promise<string[]>
  openPaths(paths: string[]): Promise<OpenResult>
  /**
   * Downloads the file at an https address and opens it as a dataset whose path is that address (#49). Progress arrives as
   * import events (phase `downloading`) and `cancelImport` stops it; a problem comes back in `errors`, a cancel as `canceled`.
   */
  openUrl(url: string): Promise<OpenResult>
  /**
   * Connects to a database and lists its tables (#64). The password is sent once, used for this connection and kept in the main
   * process's memory for the session; it is never saved. Without `password` the one remembered for this session is used (see
   * `dbSession`). A problem comes back as `{ ok: false, error }`, worded for the user.
   */
  dbTables(connection: DbConnection, password?: string): Promise<DbTablesResult>
  /** Reads the chosen tables with the connection `dbTables` just opened (or an earlier one this session) into datasets. Progress and Cancel work as for `openUrl`. */
  dbOpen(connection: DbConnection, tables: DbTableRef[]): Promise<OpenResult>
  /** Whether the main process still holds a password for this connection (so the dialog need not ask again). Never returns the password. */
  dbSession(connection: DbConnection): Promise<boolean>
  /** Asks where a SQLite file is; null when cancelled. */
  dbPickFile(): Promise<string | null>
  /** Import the chosen sheets of a workbook returned in `OpenResult.workbooks`, one dataset per sheet. */
  openSheets(path: string, choices: SheetChoice[]): Promise<OpenResult>
  pathForFile(file: File): string
  profile(datasetId: string): Promise<DatasetProfile>
  /**
   * With a `channel`, this request replaces the one still running on the same channel: that one is interrupted and
   * rejects with a message containing SUPERSEDED_MARKER (see shared/queryChannel.ts), which callers should ignore.
   */
  chart(spec: ChartSpec, channel?: string): Promise<ChartResult>
  /** Interrupts the request running on `channel`, e.g. when the view that asked for it goes away. */
  cancelQueries(channel: string): void
  distinctValues(datasetId: string, field: string, limit: number): Promise<string[]>
  insights(datasetId: string): Promise<InsightReport>
  drivers(spec: BreakdownSpec, channel?: string): Promise<DriverResult[]>
  preview(datasetId: string, limit: number): Promise<PreviewRow[]>
  /** A sorted, searched page of rows for the Data tab, with the total number of matching rows. */
  dataPage(req: DataPageRequest): Promise<DataPageResult>
  exportPdf(defaultName: string): Promise<string | null>
  /** Saves the dashboard as one PNG or a self-contained HTML page after asking where; `defaultName` has no extension. */
  exportDashboard(format: DashboardExportFormat, defaultName: string): Promise<DashboardExportResult>
  closeDataset(datasetId: string): Promise<void>
  /** Opens a workspace file, or asks for one when `file` is omitted. Loads its datasets. */
  workspaceOpen(file?: string): Promise<WorkspaceOpenResult>
  /** The workspace passed on the command line, else the autosaved last session, else nothing. */
  workspaceStartup(): Promise<WorkspaceOpenResult>
  /** Saves to `file`; asks where when `file` is null or `saveAs` is set. */
  workspaceSave(workspace: Workspace, file: string | null, saveAs: boolean): Promise<WorkspaceSaveResult>
  sessionSave(workspace: Workspace, file: string | null): Promise<void>
  /** File picker for a missing source; returns the chosen path. */
  locateFile(name: string): Promise<string | null>
  /** `editing` names the existing field being changed, so it may keep its name and only sees fields defined before it. */
  checkCalculatedField(datasetId: string, field: CalcField, editing?: string): Promise<CalcCheck>
  /** Replaces the dataset's calculated fields; all are validated before any change is applied. */
  setCalculatedFields(datasetId: string, fields: CalcField[]): Promise<CalcResult>
  /**
   * Data cleaning (#65). What one candidate step would do on top of the dataset's current cleaning, without changing
   * anything. With a `channel`, a newer request replaces the one still running there (see `chart`).
   */
  previewCleaning(datasetId: string, draft: CleaningStepDraft, channel?: string): Promise<CleaningPreview>
  /**
   * Replaces the dataset's cleaning steps (all of them, in order, including those switched off). `strict` (the default)
   * refuses when a calculated field would stop working; `restore` skips such fields and reports them in `calcFailures`.
   */
  setCleaningSteps(datasetId: string, steps: CleaningStep[], mode?: CleaningMode): Promise<CleaningResult>
  joinPreview(def: JoinDef): Promise<JoinPreview>
  createJoin(def: JoinDef): Promise<DatasetInfo>
  /**
   * Runs a read-only query of the SQL console (#60) against the loaded datasets (named as in `sqlTables`). Only SELECT-style
   * queries are accepted. A newer call replaces the one still running (see `chart`); `cancelQueries('sql')` stops it.
   */
  runSql(query: string): Promise<SqlResult>
  /** Builds a dataset from a query (the same checks as `runSql`); the same name and query give the dataset already loaded. */
  saveSql(query: string, name: string): Promise<DatasetInfo>
  /** Saves every row of a query's result after asking where; `defaultName` has no extension. */
  exportSql(query: string, format: ExportFormat, defaultName: string): Promise<ExportResult>
  /** Saves a table (a chart's Table view, the findings list) after asking where; `defaultName` has no extension. */
  exportTable(table: ExportTable, format: ExportFormat, defaultName: string): Promise<ExportResult>
  /** Saves the dataset's rows that pass `filters` (calculated fields included, automatic codes left out) after asking where. */
  exportDataset(datasetId: string, filters: Filter[], format: ExportFormat, defaultName: string): Promise<ExportResult>
  /** Auto-update (issue #52). The current state, for a renderer that mounted after the main process announced it. */
  updateState(): Promise<UpdateState>
  /** Called on every state change; returns the unsubscribe function. */
  onUpdateState(cb: (state: UpdateState) => void): () => void
  /** Restarts into the downloaded update; false when there is none. */
  installUpdate(): Promise<boolean>
  /** Opens the release page of the newer version (portable build); the page is chosen in the main process. */
  openReleasePage(): Promise<boolean>
  /**
   * Progress of imports (open files, sheets, workspace), sent while they run; see shared/import.ts. Returns the function
   * that removes the listener. Like `onUpdateState`, it is made by the one `subscribe` helper in preload/index.ts, the
   * pattern for any further main-to-window event.
   */
  onImportProgress(listener: (event: ImportEvent) => void): () => void
  /** Cancels the operation named by ImportEvent.op: the running import is interrupted and the rest of its files are skipped. */
  cancelImport(op: string): void
  /**
   * Re-reads the dataset's file (same sheet and header row) into the same id, keeping its calculated fields where they still
   * work. Reports progress and can be cancelled like any import; a failure or cancel leaves the old data loaded.
   */
  refreshDataset(datasetId: string): Promise<RefreshResult>
}

