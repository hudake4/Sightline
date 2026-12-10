import { DuckDBConnection, DuckDBInstance } from '@duckdb/node-api'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, extname, join } from 'node:path'
import type {
  Agg,
  BreakdownSpec,
  ChartResult,
  ChartRow,
  ChartSpec,
  DataPageRequest,
  DataPageResult,
  DataSort,
  ColumnInfo,
  ColumnKind,
  ColumnProfile,
  DatasetInfo,
  DatasetProfile,
  DriverResult,
  Filter,
  Histogram,
  JoinDef,
  PreviewRow,
  SheetChoice,
  TimeBin
} from '../shared/types'
import { ImportCanceledError, type ImportProgress } from '../shared/import.ts'
import { NULL_TOKEN, type DbColumn, type DbOrigin } from '../shared/database.ts'
import { isSuperseded } from '../shared/queryChannel.ts'
import type { SqlDef } from '../shared/sql.ts'
import { encodeText } from './calcFields.ts'
import { isBarSort, sortApplies } from '../shared/barSort.ts'
import { latestYears } from '../shared/calendar.ts'
import { isExtendedChart } from '../shared/charts/index.ts'
import { wellFields } from '../shared/charts/wells.ts'
import { activeOverlays, needsQuery } from '../shared/overlays.ts'
import { finite, overlayResult } from './overlays.ts'
import type { ForecastBin } from '../shared/forecast.ts'
import { CHART_QUERIES, type QueryContext } from './charts/index.ts'
import { extractSheet, type ExtractedSheet } from './excel.ts'
import { cancelChannel, currentLease, outsideLease, withChannel } from './queryChannels.ts'

const MAX_COLOR_SERIES = 7
const MAX_PROFILE_TOP = 8

export interface Dataset extends DatasetInfo {
  table: string
  /** The imported table, when `table` is something in front of it: the calculated-field view or the cleaned copy (cleaning.ts). */
  base?: string
  profile?: DatasetProfile
}

let instance: DuckDBInstance | null = null
let connection: DuckDBConnection | null = null
const datasets = new Map<string, Dataset>()
let counter = 0

async function conn(): Promise<DuckDBConnection> {
  if (!connection) {
    instance = await DuckDBInstance.create(':memory:')
    connection = await instance.connect()
    // Sightline needs no extension beyond those built in (CSV, Parquet, JSON, time zones). Without these a query that names
    // a function or type of a "known" extension (spatial, httpfs ...) would download and load it; the SQL console (#60) relies on
    // this being off. The settings are database-wide, so they cover every connection.
    await connection.run('SET autoinstall_known_extensions = false')
    await connection.run('SET autoload_known_extensions = false')
  }
  return connection
}

type Row = Record<string, unknown>

/** Runs on the shared connection, or on the leased one when called inside `cancellable` (see queryChannels.ts). */
export async function run(sql: string): Promise<Row[]> {
  const read = async (c: DuckDBConnection): Promise<Row[]> => (await c.runAndReadAll(sql)).getRowObjectsJson() as Row[]
  const lease = currentLease()
  return lease ? lease.exec(read) : read(await conn())
}

/**
 * Runs `fn` (a chart, drivers) as the current request of `channel`: a newer call with the same channel interrupts this
 * one, which then rejects with SupersededError. Its queries run on a connection of their own, so interrupting them
 * cannot disturb other work.
 */
export function cancellable<T>(channel: string, fn: () => Promise<T>): Promise<T> {
  return withChannel(channel, async () => {
    await conn()
    return instance!.connect()
  }, fn)
}

/** Rows of a query in batches, so a large result is never held in memory at once (exports). Values come as JSON. */
export async function* runStream(sql: string): AsyncGenerator<unknown[][]> {
  const c = await conn()
  const result = await c.stream(sql)
  for await (const rows of result.yieldRowsJson()) yield rows as unknown[][]
}

export const num = (v: unknown): number | null => {
  if (v === null || v === undefined) return null
  const n = Number(v)
  return Number.isFinite(n) ? n : null
}

export const ident = (name: string): string => `"${name.replace(/"/g, '""')}"`
export const lit = (value: string): string => `'${value.replace(/'/g, "''")}'`

export function kindOf(type: string): ColumnKind {
  const t = type.toUpperCase()
  if (t === 'BOOLEAN') return 'boolean'
  if (t === 'DATE' || t.startsWith('TIMESTAMP')) return 'temporal'
  if (/^(U?(TINY|SMALL|BIG|HUGE)?INT(EGER)?|FLOAT|DOUBLE|REAL|DECIMAL)/.test(t)) return 'numeric'
  return 'text'
}

// ---------------------------------------------------------------------------
// Import
// ---------------------------------------------------------------------------

/**
 * Options of `importFile(path, sheet?, options?)`. This is the one pipeline every way of loading a file goes through (Open
 * data, sheets, workspace restore, Refresh and Open from URL), so each knob below exists for one of those callers. Windows
 * reach it through an import operation (importIpc.ts `beginImport`), which supplies `signal` and `onProgress`.
 *
 *  - `signal`      Aborting it cancels the import: it rejects with ImportCanceledError right away, DuckDB is interrupted,
 *                  and whatever was half built (table, view, Excel temp folder) is removed as soon as DuckDB lets go.
 *                  The import runs on a connection of its own, so the shared connection stays free throughout.
 *  - `onProgress`  Called about four times a second with the phase, a 0..1 fraction (or null: indeterminate, see
 *                  ImportProgress) and elapsed time. Never called after the returned promise has settled.
 *  - `replaceId`   Re-imports into an existing dataset id (Refresh, also of a URL dataset). The new table is built under a fresh table name and
 *                  swapped in only when it is complete, so a failed or cancelled refresh leaves the old data untouched.
 *                  The dataset keeps its id but is otherwise new: calculated fields, cached profile and Insights state of
 *                  the old one are gone, and the caller re-applies its calculated fields with setCalculatedFields.
 *  - `origin`      What the dataset is *called* and where it *came from*, when that differs from the file being read,
 *                  e.g. a download in a temp folder whose origin is a URL. Becomes `name`/`path` of the DatasetInfo.
 *  - `format`      File extension to treat `path` as (".csv", ".parquet" ...), for temp files without a useful name.
 *  - `prepare`     Called with the finished dataset right before it is registered (and the one it replaces is dropped), so
 *                  Refresh can re-apply calculated fields and keep the name without a moment where the id answers with a
 *                  half-restored dataset. If it throws, or the import is cancelled meanwhile, nothing is registered.
 *  - `typed`       The file is a CSV written by main/database.ts (#64): no header, every value quoted text, NULL as NULL_TOKEN.
 *                  It is read with exactly these column names and types instead of detecting them.
 *  - `db`          Where a table of a database came from; kept on the dataset (never a password, see shared/database.ts).
 *
 * `sheet` picks the worksheet (and header row) of an Excel workbook; without it the first sheet with data is read.
 * Excel is written out as CSV by exceljs first, a step DuckDB cannot interrupt: cancelling then takes effect when that
 * step ends (the cancel flag is checked before and after it).
 */
export interface ImportOptions {
  signal?: AbortSignal
  onProgress?: (p: ImportProgress) => void
  replaceId?: string
  origin?: { path?: string; name?: string }
  format?: string
  prepare?: (ds: Dataset) => Promise<void>
  typed?: DbColumn[]
  db?: DbOrigin
}

const PROGRESS_POLL_MS = 250
/** Imports that were cancelled and are still stopping, so tests and shutdown can wait for the clean-up. */
const stopping = new Set<Promise<unknown>>()

/** Resolves once every cancelled import has really stopped and removed what it built (the import itself rejects sooner). */
export async function importsSettled(): Promise<void> {
  while (stopping.size > 0) await Promise.allSettled([...stopping])
}

/** A CSV from main/database.ts: no header, no type detection (the types come from the database), NULL spelled as NULL_TOKEN. */
function typedCsv(path: string, columns: DbColumn[]): string {
  const cols = columns.map((c) => `${lit(c.name)}: ${lit(c.type)}`).join(', ')
  return `read_csv(${lit(path)}, columns={${cols}}, header=false, delim=',', quote='"', escape='"', nullstr=${lit(NULL_TOKEN)}, auto_detect=false)`
}

function importSource(ext: string, path: string, typed?: DbColumn[]): string | null {
  if (typed) return ext === '.csv' ? typedCsv(path, typed) : null
  switch (ext) {
    case '.csv':
    case '.tsv':
    case '.txt':
      return `read_csv(${lit(path)}, sample_size=-1)`
    case '.parquet':
      return `read_parquet(${lit(path)})`
    case '.json':
    case '.ndjson':
    case '.jsonl':
      return `read_json_auto(${lit(path)})`
    default:
      return null
  }
}

/** Everything a dataset can have built on its imported table `raw`: the calculated-field view, the cleaned copy (#65) and its staging table. */
async function dropBuilt(raw: string): Promise<void> {
  await run(`DROP VIEW IF EXISTS ${raw}_calc`)
  await run(`DROP TABLE IF EXISTS ${raw}_clean_next`)
  await run(`DROP TABLE IF EXISTS ${raw}_clean`)
  await run(`DROP TABLE IF EXISTS ${raw}`)
}

async function dropTables(ds: Dataset): Promise<void> {
  await dropBuilt(ds.base ?? ds.table)
}

export async function importFile(path: string, sheet?: SheetChoice, opts: ImportOptions = {}): Promise<DatasetInfo> {
  const { signal, onProgress, replaceId, origin } = opts
  const ext = (opts.format ?? extname(path)).toLowerCase()
  const isExcel = ext === '.xlsx' || ext === '.xlsm'
  const shown = origin?.path ?? path
  if (!isExcel && importSource(ext, path, opts.typed) === null) throw new Error(`Unsupported file type "${ext || basename(path)}"`)
  if (signal?.aborted) throw new ImportCanceledError()
  const replacing = replaceId === undefined ? undefined : get(replaceId)
  const n = ++counter
  const id = replaceId ?? `ds${n}`
  const table = `t_${n}`
  const key = `import:${n}` // one channel per import: a second import must never replace (cancel) this one
  const t0 = performance.now()
  let best = 0
  let known = false // DuckDB has given a percentage at least once
  let finished = false // set the moment the caller learns the outcome (or cancels): no progress after that
  const report = (phase: ImportProgress['phase'], fraction: number | null = null, rows: number | null = null): void => {
    if (finished) return
    if (fraction !== null) {
      known = true
      best = Math.max(best, fraction)
    }
    // Once DuckDB has given a percentage, never fall back to "unknown" or go backwards (later pipelines restart at 0).
    onProgress?.({ phase, fraction: known ? (phase === 'finishing' ? 1 : best) : null, rows, elapsedMs: performance.now() - t0 })
  }
  const aborted = (): void => {
    if (signal?.aborted) throw new ImportCanceledError()
  }
  /** Removes everything a half-finished import (or its `prepare`, which may clean the data) can have created. Safe to repeat; runs on the shared connection. */
  const dropStaged = (): Promise<void> => outsideLease(() => dropBuilt(table)).catch(() => undefined)

  /** The whole load, on the import's own leased connection. Resolves with a dataset that is not registered yet. */
  const stage = async (): Promise<Dataset> => {
    const lease = currentLease()!
    let tempDir: string | null = null
    let excel: ExtractedSheet | null = null
    let timer: ReturnType<typeof setInterval> | undefined
    try {
      aborted()
      let source: string
      if (isExcel) {
        report('preparing')
        tempDir = await mkdtemp(join(tmpdir(), 'sightline-'))
        excel = await extractSheet(path, sheet, tempDir)
        aborted() // exceljs cannot be interrupted; check once it is done, before DuckDB starts
        source = `read_csv(${lit(excel.csv)}, header=true, sample_size=-1)`
      } else source = importSource(ext, path, opts.typed)!
      // DuckDB tracks progress per connection when asked; without it `progress` stays at -1. Silence its console bar.
      await run('PRAGMA enable_progress_bar')
      await run('PRAGMA disable_print_progress_bar')
      await run('PRAGMA progress_bar_time=0')
      report('reading')
      timer = setInterval(() => {
        try {
          const p = lease.conn?.progress
          report('reading', p && p.percentage >= 0 ? Math.min(p.percentage / 100, 1) : null, p && p.percentage >= 0 ? Number(p.rows_processed) : null)
        } catch {
          // Progress is a courtesy; never let it break an import.
        }
      }, PROGRESS_POLL_MS)
      await run(`CREATE TABLE ${table} AS SELECT * FROM ${source}`)
      clearInterval(timer)
      report('finishing')
      // Excel stores dates as timestamps; narrow columns that are all midnight back to DATE.
      for (const r of await run(`DESCRIBE ${table}`)) {
        if (String(r.column_type) !== 'TIMESTAMP') continue
        const c = ident(String(r.column_name))
        const [chk] = await run(`SELECT coalesce(bool_and(${c} = date_trunc('day', ${c})), false) ok FROM ${table}`)
        if (chk.ok) await run(`ALTER TABLE ${table} ALTER ${c} TYPE DATE`)
      }
      const described = await run(`DESCRIBE ${table}`)
      const columns: ColumnInfo[] = described.map((r) => ({
        name: String(r.column_name),
        type: String(r.column_type),
        kind: kindOf(String(r.column_type))
      }))
      const [{ n: rowCount }] = await run(`SELECT count(*)::DOUBLE n FROM ${table}`)
      const ds: Dataset = { id, table, name: origin?.name ?? basename(shown), path: shown, rowCount: Number(rowCount), columns, ...(opts.db ? { db: opts.db } : {}) }
      if (excel) {
        ds.sheet = excel.sheet
        ds.sheetIndex = excel.sheetIndex
        ds.headerRow = excel.headerRow
        if (excel.warnings.length > 0) ds.warnings = excel.warnings
        if (sheet) ds.name = `${ds.name} / ${excel.sheet}`
      }
      await encodeText(ds)
      return ds
    } catch (e) {
      await dropStaged()
      throw e
    } finally {
      if (timer) clearInterval(timer)
      // The pooled connection goes back to chart queries: leave it as it was. Plain `run` would refuse (the lease may be cancelled).
      await lease.conn?.run('PRAGMA disable_progress_bar').catch(() => undefined)
      if (tempDir) await rm(tempDir, { recursive: true, force: true })
    }
  }

  type Outcome = { ds: Dataset } | { error: unknown }
  const settled: Promise<Outcome> = cancellable(key, stage).then(
    (ds) => ({ ds }),
    (error: unknown) => ({ error })
  )
  let cancelRequested = false
  let onAbort = (): void => undefined
  const cancelled = new Promise<'canceled'>((resolve) => {
    onAbort = () => {
      cancelRequested = true
      finished = true
      cancelChannel(key) // interrupts the statement running on this import's own connection, nothing else
      resolve('canceled')
    }
    signal?.addEventListener('abort', onAbort, { once: true })
  })
  // A cancelled lease never delivers a result, but the table may exist by now (finished just as it was interrupted).
  const tail = settled.then(() => (cancelRequested ? dropStaged() : undefined))
  stopping.add(tail)
  void tail.finally(() => stopping.delete(tail))

  const first = await Promise.race([settled, cancelled])
  finished = true
  signal?.removeEventListener('abort', onAbort)
  if (first === 'canceled') throw new ImportCanceledError()
  if ('error' in first) throw isSuperseded(first.error) || signal?.aborted ? new ImportCanceledError() : first.error
  if (signal?.aborted) {
    await dropStaged()
    throw new ImportCanceledError()
  }
  // Complete: register it, then retire the dataset it replaces (if any).
  const ds = first.ds
  if (opts.prepare) {
    try {
      await opts.prepare(ds)
    } catch (e) {
      await dropStaged()
      throw e
    }
    if (signal?.aborted) {
      await dropStaged()
      throw new ImportCanceledError()
    }
  }
  datasets.set(id, ds)
  if (replacing) await dropTables(replacing).catch(() => undefined)
  const { table: _t, base: _b, profile: _p, ...info } = ds
  return info
}

export async function closeDataset(id: string): Promise<void> {
  const ds = datasets.get(id)
  if (!ds) return
  await dropTables(ds)
  datasets.delete(id)
}

export function get(id: string): Dataset {
  const ds = datasets.get(id)
  if (!ds) throw new Error('Dataset is no longer loaded')
  return ds
}

function column(ds: Dataset, name: string | undefined, label: string): ColumnInfo {
  const col = ds.columns.find((c) => c.name === name)
  if (!col) throw new Error(`Unknown ${label} field "${name}"`)
  return col
}

// Joins (join.ts) read the loaded tables and materialise their result as a new dataset.
export function loadedDatasets(): Dataset[] {
  return [...datasets.values()]
}

/**
 * Builds a dataset from a query: a join (`join`) or a query of the SQL console (`sql`, #60). `select` may end with a comment or
 * a semicolon, so it is always followed by a line break. Nothing is left behind when the query fails.
 */
export async function materialize(select: string, name: string, path: string, join?: JoinDef, sql?: SqlDef): Promise<DatasetInfo> {
  const id = `ds${++counter}`
  const table = `t_${counter}`
  try {
    await run(`CREATE TABLE ${table} AS ${select}\n`)
    const columns: ColumnInfo[] = (await run(`DESCRIBE ${table}`)).map((r) => ({
      name: String(r.column_name),
      type: String(r.column_type),
      kind: kindOf(String(r.column_type))
    }))
    const [{ n }] = await run(`SELECT count(*)::DOUBLE n FROM ${table}`)
    const ds: Dataset = { id, table, name, path, rowCount: Number(n), columns, ...(join ? { join } : {}), ...(sql ? { sql } : {}) }
    datasets.set(id, ds)
    try {
      await encodeText(ds)
    } catch (e) {
      datasets.delete(id)
      throw e
    }
    const { table: _t, base: _b, profile: _p, ...info } = ds
    return info
  } catch (e) {
    await outsideLease(() => dropBuilt(table)).catch(() => undefined)
    throw e
  }
}

// ---------------------------------------------------------------------------
// SQL building
// ---------------------------------------------------------------------------

const BINS: TimeBin[] = ['year', 'quarter', 'month', 'week', 'day']

function binExpr(col: string, bin: TimeBin): string {
  const unit = bin === 'none' ? 'day' : bin
  if (!BINS.includes(unit)) throw new Error('Invalid time bin')
  return `strftime(date_trunc('${unit}', ${ident(col)}), '%Y-%m-%d')`
}

/** The unit a chart groups dates by (`dimExpr` reads 'none' as month); checked, as it goes into SQL text. */
function timeUnit(bin: TimeBin): TimeBin {
  const unit = bin === 'none' ? 'month' : bin
  if (!BINS.includes(unit)) throw new Error('Invalid time bin')
  return unit
}

/** Aggregates whose marks stack when a bar chart is split by color. */
const ADDITIVE_AGGS = new Set<Agg>(['sum', 'count', 'countd'])

export function where(ds: Dataset, filters: Filter[]): string {
  const parts: string[] = []
  for (const f of filters) {
    const col = column(ds, f.field, 'filter')
    const c = ident(col.name)
    if (f.op === 'in') {
      const values = f.values ?? []
      if (values.length === 0) continue
      if (col.kind === 'numeric') {
        const nums = values.map(Number).filter(Number.isFinite)
        parts.push(nums.length ? `CAST(${c} AS DOUBLE) IN (${nums.join(',')})` : 'FALSE')
        continue
      }
      const expr = col.kind === 'temporal' && f.bin && f.bin !== 'none' ? binExpr(col.name, f.bin) : `CAST(${c} AS VARCHAR)`
      const real = values.filter((v) => v !== '(null)').map(lit)
      const clauses: string[] = []
      if (real.length) clauses.push(`${expr} IN (${real.join(',')})`)
      if (values.includes('(null)')) clauses.push(`${c} IS NULL`)
      parts.push(`(${clauses.join(' OR ')})`)
    } else {
      const bounds: string[] = []
      if (col.kind === 'numeric') {
        if (f.min !== undefined && Number.isFinite(Number(f.min))) bounds.push(`CAST(${c} AS DOUBLE) >= ${Number(f.min)}`)
        if (f.max !== undefined && Number.isFinite(Number(f.max))) bounds.push(`CAST(${c} AS DOUBLE) <= ${Number(f.max)}`)
      } else if (col.kind === 'temporal') {
        const iso = /^\d{4}-\d{2}-\d{2}([ T][\d:.]+)?$/
        if (typeof f.min === 'string' && iso.test(f.min)) bounds.push(`${c} >= CAST(${lit(f.min)} AS TIMESTAMP)`)
        if (typeof f.max === 'string' && iso.test(f.max)) bounds.push(`${c} <= CAST(${lit(f.max)} AS TIMESTAMP)`)
      }
      if (bounds.length) parts.push(`(${bounds.join(' AND ')})`)
    }
  }
  return parts.length ? `WHERE ${parts.join(' AND ')}` : ''
}

function and(base: string, extra: string): string {
  return base ? `${base} AND ${extra}` : `WHERE ${extra}`
}

function aggExpr(agg: Agg, col: ColumnInfo | undefined): string {
  if (!col || agg === 'count') return 'count(*)::DOUBLE'
  const c = ident(col.name)
  switch (agg) {
    case 'countd':
      return `count(DISTINCT ${c})::DOUBLE`
    case 'sum':
    case 'avg':
    case 'min':
    case 'max':
    case 'median':
      if (col.kind !== 'numeric') throw new Error(`"${col.name}" must be numeric for ${agg}`)
      return `${agg}(CAST(${c} AS DOUBLE))::DOUBLE`
    default:
      throw new Error('Invalid aggregation')
  }
}

/** A code column read as its dictionary label, so charts group and name it like the text it came from. */
function labelExpr(col: ColumnInfo): string {
  const whens = (col.coded?.labels ?? []).map((l, i) => `WHEN ${i + 1} THEN ${lit(l)}`).join(' ')
  return `COALESCE(CASE CAST(${ident(col.name)} AS INTEGER) ${whens} END, '(null)')`
}

function dimExpr(col: ColumnInfo, bin: TimeBin): string {
  const c = ident(col.name)
  if (col.coded) return labelExpr(col)
  if (col.kind === 'temporal') return binExpr(col.name, bin === 'none' ? 'month' : bin)
  if (col.kind === 'numeric') return `CAST(${c} AS DOUBLE)`
  return `COALESCE(CAST(${c} AS VARCHAR), '(null)')`
}

/** Group expression for a color dimension: the top series keep their names, the rest fold into "Other". */
async function colorExpr(ds: Dataset, col: ColumnInfo, filters: string, yAgg: string, fold: boolean): Promise<string> {
  const base = col.coded ? labelExpr(col) : col.kind === 'temporal' ? binExpr(col.name, 'month') : `COALESCE(CAST(${ident(col.name)} AS VARCHAR), '(null)')`
  if (!fold) return base
  const top = await run(
    `SELECT ${base} v FROM ${ds.table} ${filters} GROUP BY 1 ORDER BY ${yAgg} DESC, 1 LIMIT ${MAX_COLOR_SERIES + 1}`
  )
  if (top.length <= MAX_COLOR_SERIES) return base
  const keep = top.slice(0, MAX_COLOR_SERIES).map((r) => lit(String(r.v)))
  return `CASE WHEN ${base} IN (${keep.join(',')}) THEN ${base} ELSE 'Other' END`
}

async function matchedRows(ds: Dataset, filters: string): Promise<number> {
  const [r] = await run(`SELECT count(*)::DOUBLE n FROM ${ds.table} ${filters}`)
  return Number(r.n)
}

function binCount(n: number): number {
  return Math.min(40, Math.max(8, Math.ceil(Math.sqrt(n))))
}

async function histogramRows(
  ds: Dataset,
  col: ColumnInfo,
  filters: string,
  colorSql?: string
): Promise<{ rows: ChartRow[]; matched: number }> {
  const c = `CAST(${ident(col.name)} AS DOUBLE)`
  const nonNull = and(filters, `${ident(col.name)} IS NOT NULL`)
  const [s] = await run(`SELECT min(${c}) lo, max(${c}) hi, count(*)::DOUBLE n FROM ${ds.table} ${nonNull}`)
  const n = Number(s.n)
  if (n === 0) return { rows: [], matched: 0 }
  const lo = Number(s.lo)
  const hi = Number(s.hi)
  const bins = lo === hi ? 1 : binCount(n)
  const width = lo === hi ? 1 : (hi - lo) / bins
  const bucket = `LEAST(FLOOR((${c} - ${lo}) / ${width}), ${bins - 1})`
  const rows = await run(
    `SELECT ${bucket}::INTEGER b, ${colorSql ? `${colorSql} c,` : ''} count(*)::DOUBLE y
     FROM ${ds.table} ${nonNull} GROUP BY ${colorSql ? '1, 2' : '1'} ORDER BY 1`
  )
  return {
    matched: n,
    rows: rows.map((r) => ({
      x: lo + Number(r.b) * width,
      x2: lo + (Number(r.b) + 1) * width,
      y: Number(r.y),
      ...(colorSql ? { c: String(r.c) } : {})
    }))
  }
}

/**
 * Waterfall and funnel rows: one aggregate per X value. Dates and numbers stay in X order (capped like a bar chart);
 * categories are ranked by size and everything past `limit` folds into "Other", so the waterfall total and the
 * funnel's first stage stay true to the data. A waterfall ranks by magnitude so large decreases survive the cut.
 */
async function flowRows(
  ds: Dataset,
  xCol: ColumnInfo,
  bin: TimeBin,
  filters: string,
  yAgg: string,
  limit: number,
  byMagnitude: boolean,
  matched: number
): Promise<ChartResult> {
  const xe = dimExpr(xCol, bin)
  const ordered = xCol.kind !== 'text' && xCol.kind !== 'boolean'
  if (ordered) {
    const cap = 500
    const rows = await run(`SELECT ${xe} x, ${yAgg} y FROM ${ds.table} ${filters} GROUP BY 1 ORDER BY 1 LIMIT ${cap + 1}`)
    return { matched, truncated: rows.length > cap, rows: rows.slice(0, cap).map((r) => ({ x: r.x as string | number | null, y: num(r.y) })) }
  }
  const rank = byMagnitude ? `abs(${yAgg})` : yAgg
  const top = await run(`SELECT ${xe} v FROM ${ds.table} ${filters} GROUP BY 1 ORDER BY ${rank} DESC, 1 LIMIT ${limit + 1}`)
  const fold = top.length > limit
  const group = fold ? `CASE WHEN ${xe} IN (${top.slice(0, limit).map((r) => lit(String(r.v))).join(',')}) THEN ${xe} ELSE 'Other' END` : xe
  const rows = await run(`SELECT ${group} x, ${yAgg} y FROM ${ds.table} ${filters} GROUP BY 1 ORDER BY ${byMagnitude ? 'abs(y)' : 'y'} DESC, 1`)
  return { matched, truncated: fold, rows: rows.map((r) => ({ x: r.x as string | number | null, y: num(r.y) })) }
}

const DENSITY_POINTS = 128
const DENSITY_BINS = 4096

/**
 * Gaussian kernel density estimate of a numeric field on a fixed grid, one curve per color series. Every curve
 * integrates to 1, so groups of different sizes compare by shape. The bandwidth is Silverman's rule of thumb per series,
 * never narrower than a grid cell; rows are pre-binned finely so the cost does not grow with the row count.
 */
async function densityRows(
  ds: Dataset,
  col: ColumnInfo,
  filters: string,
  colorSql?: string
): Promise<ChartRow[]> {
  const v = `CAST(${ident(col.name)} AS DOUBLE)`
  const nonNull = and(filters, `${ident(col.name)} IS NOT NULL AND isfinite(${v})`)
  const c = colorSql ?? `''`
  const stats = await run(
    `SELECT ${c} c, count(*)::DOUBLE n, stddev_samp(${v}) sd, quantile_cont(${v}, 0.75) - quantile_cont(${v}, 0.25) iqr,
            min(${v}) lo, max(${v}) hi
     FROM ${ds.table} ${nonNull} GROUP BY 1`
  )
  if (stats.length === 0) return []
  const lo = Math.min(...stats.map((s) => Number(s.lo)))
  const hi = Math.max(...stats.map((s) => Number(s.hi)))
  const cell = hi > lo ? (hi - lo) / (DENSITY_POINTS - 1) : 1
  const series = stats.map((s) => {
    const n = Number(s.n)
    const sd = num(s.sd) ?? 0
    const iqr = num(s.iqr) ?? 0
    let spread = Math.min(sd, iqr / 1.34)
    if (!(spread > 0)) spread = sd || cell
    return { c: String(s.c), n, lo: Number(s.lo), hi: Number(s.hi), h: Math.max(0.9 * spread * Math.pow(n, -0.2), cell) }
  })
  const start = Math.min(...series.map((s) => s.lo - 3 * s.h))
  const end = Math.max(...series.map((s) => s.hi + 3 * s.h))
  const step = (end - start) / (DENSITY_POINTS - 1)
  const width = (end - start) / DENSITY_BINS
  const dbl = (n: number): string => `CAST(${n} AS DOUBLE)`
  const params = series.map((s) => `(${lit(s.c)}, ${dbl(s.h)}, ${dbl(s.n)})`).join(', ')
  const rows = await run(
    `WITH b AS (
       SELECT ${c} c, LEAST(FLOOR((${v} - ${dbl(start)}) / ${dbl(width)}), ${DENSITY_BINS - 1})::INTEGER i, count(*)::DOUBLE n
       FROM ${ds.table} ${nonNull} GROUP BY 1, 2
     ), p(c, h, n) AS (VALUES ${params}), g AS (SELECT ${dbl(start)} + range * ${dbl(step)} x FROM range(${DENSITY_POINTS}))
     SELECT p.c c, g.x x, sum(b.n * exp(-0.5 * pow((g.x - (${dbl(start)} + (b.i + 0.5) * ${dbl(width)})) / p.h, 2))) / (p.n * p.h * sqrt(2 * pi())) y
     FROM b JOIN p ON b.c = p.c CROSS JOIN g GROUP BY p.c, g.x, p.h, p.n ORDER BY 1, 2`
  )
  return rows.map((r) => ({ x: Number(r.x), y: Number(r.y), ...(colorSql ? { c: String(r.c) } : {}) }))
}

/** One row per day (always daily, whatever the time bin) for the latest years of a date field; undated rows are skipped. */
async function calendarRows(ds: Dataset, col: ColumnInfo, filters: string, yAgg: string): Promise<{ rows: ChartRow[]; truncated: boolean }> {
  const c = ident(col.name)
  const day = `CAST(${c} AS DATE)`
  const dated = and(filters, `${c} IS NOT NULL AND isfinite(${c})`)
  const found = await run(`SELECT DISTINCT year(${day})::INTEGER y FROM ${ds.table} ${dated}`)
  const { years, truncated } = latestYears(found.map((r) => Number(r.y)))
  if (years.length === 0) return { rows: [], truncated: false }
  const rows = await run(
    `SELECT strftime(${day}, '%Y-%m-%d') x, ${yAgg} y FROM ${ds.table} ${and(dated, `year(${day}) >= ${years[0]}`)}
     GROUP BY 1 ORDER BY 1`
  )
  return { rows: rows.map((r) => ({ x: String(r.x), y: num(r.y) })), truncated }
}

const clampLimit = (limit: number): number => Math.min(Math.max(Math.floor(limit) || 30, 1), 500)

/** What an extended chart type's query module receives (see src/main/charts/types.ts). Exported for tests. */
export async function chartContext(spec: ChartSpec): Promise<QueryContext> {
  const ds = get(spec.datasetId)
  const filters = where(ds, spec.filters)
  const matched = await matchedRows(ds, filters)
  const yCol = spec.y ? column(ds, spec.y, 'Y') : undefined
  const agg: Agg = yCol ? spec.agg : 'count'
  return {
    spec,
    ds,
    where: filters,
    matched,
    limit: clampLimit(spec.limit),
    agg,
    yAgg: aggExpr(agg, yCol),
    well: (id) => wellFields(spec, id).map((f) => column(ds, f, id)),
    sql: { run, ident, lit, num, and, aggExpr, dimExpr, colorExpr: (col, w, yAgg, fold) => colorExpr(ds, col, w, yAgg, fold) }
  }
}

export async function chart(spec: ChartSpec): Promise<ChartResult> {
  if (isExtendedChart(spec.chart)) {
    const query = CHART_QUERIES[spec.chart]
    return query(await chartContext(spec))
  }
  const ds = get(spec.datasetId)
  const filters = where(ds, spec.filters)
  const matched = await matchedRows(ds, filters)
  const xCol = spec.x ? column(ds, spec.x, 'X') : undefined
  const yCol = spec.y ? column(ds, spec.y, 'Y') : undefined
  const cCol = spec.color ? column(ds, spec.color, 'color') : undefined
  const agg: Agg = yCol ? spec.agg : 'count'
  const yAgg = aggExpr(agg, yCol)
  const limit = clampLimit(spec.limit)

  if (spec.chart === 'histogram') {
    if (!xCol || xCol.kind !== 'numeric') throw new Error('A histogram needs a numeric X field')
    const cs = cCol ? await colorExpr(ds, cCol, filters, 'count(*)', true) : undefined
    const h = await histogramRows(ds, xCol, filters, cs)
    return { rows: h.rows, truncated: false, matched }
  }

  if (spec.chart === 'density') {
    if (!xCol || xCol.kind !== 'numeric') throw new Error('A density plot needs a numeric X field')
    const cs = cCol ? await colorExpr(ds, cCol, filters, 'count(*)', true) : undefined
    return { rows: await densityRows(ds, xCol, filters, cs), truncated: false, matched }
  }

  if (spec.chart === 'scatter' || spec.chart === 'bubble') {
    const bubble = spec.chart === 'bubble'
    const sCol = bubble && spec.size ? column(ds, spec.size, 'size') : undefined
    if (!xCol || !yCol || xCol.kind !== 'numeric' || yCol.kind !== 'numeric') {
      throw new Error(`A ${bubble ? 'bubble chart' : 'scatter plot'} needs numeric X and Y fields`)
    }
    if (bubble && sCol?.kind !== 'numeric') throw new Error('A bubble chart needs a numeric Size field')
    const cs = cCol ? await colorExpr(ds, cCol, filters, 'count(*)', true) : undefined
    const w = and(filters, [xCol, yCol, sCol].flatMap((f) => (f ? [`${ident(f.name)} IS NOT NULL`] : [])).join(' AND '))
    const sample = 5000
    const rows = await run(
      `SELECT CAST(${ident(xCol.name)} AS DOUBLE) x, CAST(${ident(yCol.name)} AS DOUBLE) y${sCol ? `, CAST(${ident(sCol.name)} AS DOUBLE) s` : ''}${cs ? `, ${cs} c` : ''}
       FROM (SELECT * FROM ${ds.table} ${w}) USING SAMPLE ${sample} ROWS`
    )
    // Trend and reference lines describe every matching row, not just the sampled points that are drawn.
    const active = activeOverlays(spec, xCol)
    let overlays: Pick<ChartResult, 'trend' | 'reference'> = {}
    if (needsQuery(active)) {
      const [px, py] = [`CAST(${ident(xCol.name)} AS DOUBLE)`, `CAST(${ident(yCol.name)} AS DOUBLE)`]
      const source = `SELECT ${px} x, ${py} y${cs ? `, ${cs} c` : ''} FROM ${ds.table} ${and(w, finite(px, py))}`
      overlays = await overlayResult(run, active, { fitSource: source, levelSource: source, series: !!cs, temporal: false })
    }
    return {
      rows: rows.map((r) => ({ x: Number(r.x), y: Number(r.y), ...(sCol ? { s: Number(r.s) } : {}), ...(cs ? { c: String(r.c) } : {}) })),
      truncated: matched > sample,
      matched,
      ...overlays
    }
  }

  if (spec.chart === 'waterfall' || spec.chart === 'funnel') {
    if (!xCol) throw new Error(`A ${spec.chart} chart needs an X field`)
    return flowRows(ds, xCol, spec.timeBin, filters, yAgg, limit, spec.chart === 'waterfall', matched)
  }

  if (spec.chart === 'calendar') {
    if (!xCol || xCol.kind !== 'temporal') throw new Error('A calendar heatmap needs a date X field')
    return { ...(await calendarRows(ds, xCol, filters, yAgg)), matched }
  }

  // Aggregated charts: bar, line, area, pie, heatmap.
  const xe =xCol ? dimExpr(xCol, spec.timeBin) : lit('All')
  // A bar chart's categories can be sorted by the user: the sort then picks the top-N as well as the order.
  const sort = sortApplies(spec.chart, spec.x, xCol) && isBarSort(spec.sort) ? spec.sort : undefined
  const ordered = !xCol || (xCol.kind !== 'text' && xCol.kind !== 'boolean' && !sort)
  const isHeat = spec.chart === 'heatmap'
  if (isHeat && (!xCol || !cCol)) throw new Error('A heatmap needs an X field and a Color field')
  const ce = cCol ? await colorExpr(ds, cCol, filters, yAgg, !isHeat) : undefined

  // Category order for a sort, as ORDER BY terms over the grouped category (`xe`) and its measure (`yAgg`).
  // Value sorts break ties by name; names compare case-insensitively, then by exact text, so the order is stable.
  const byCategory = sort === 'alpha' ? `lower(${xe}), ${xe}` : `${yAgg} ${sort === 'value-asc' ? 'ASC' : 'DESC'} NULLS LAST, ${xe}`

  // With a color split, keep only the top X categories overall so each series stays comparable.
  let w = filters
  if (xCol && cCol && !ordered && !sort) {
    w = and(
      filters,
      `${xe} IN (SELECT ${xe} FROM ${ds.table} ${filters} GROUP BY 1 ORDER BY ${yAgg} DESC, 1 LIMIT ${limit})`
    )
  }
  // Position of the measure in the select list: x, [c], y
  const group = ce ? '1, 2' : '1'
  // Code labels sort by their code (Low, Medium, High), not alphabetically.
  const rank = xCol?.coded && !sort ? `min(CAST(${ident(xCol.name)} AS INTEGER))` : null
  const order = rank ? (ce ? `${rank}, 2` : rank) : sort ? byCategory : ordered || ce ? group : '2 DESC, 1'
  const cap = ce ? 2000 : ordered ? 500 : limit
  const grouped = `SELECT ${xe} x, ${ce ? `${ce} c,` : ''} ${yAgg} y FROM ${ds.table} ${w} GROUP BY ${group}`
  // A sorted color split ranks whole categories (the sort over their overall measure), keeps the first `limit` of them,
  // and lists each category's series together, in that rank order.
  const rows = await run(
    sort && ce
      ? `SELECT g.x, g.c, g.y FROM (${grouped}) g
         JOIN (SELECT cat, pos FROM (SELECT ${xe} cat, row_number() OVER (ORDER BY ${byCategory}) pos FROM ${ds.table} ${filters} GROUP BY 1) WHERE pos <= ${limit}) r ON g.x = r.cat
         ORDER BY r.pos, g.c LIMIT ${cap + 1}`
      : `${grouped} ORDER BY ${order} LIMIT ${cap + 1}`
  )
  let cut = rows.length > cap
  if (ce && xCol && !ordered) {
    const [d] = await run(`SELECT count(DISTINCT ${xe})::DOUBLE n FROM ${ds.table} ${filters}`)
    cut = Number(d.n) > limit
  }
  return {
    matched,
    truncated: cut,
    rows: rows.slice(0, cap).map((r) => ({
      x: r.x as string | number | null,
      y: num(r.y),
      ...(ce ? { c: String(r.c) } : {})
    })),
    ...(await aggregatedOverlays(ds, spec, { xCol, xe, ce, yAgg, agg, w, filters, group, cap, ordered, cut: rows.length > cap }))
  }
}

/**
 * Overlays of bar, line and area charts. The average and median describe every category / period (also those cut off by the
 * top-N), with one value per drawn mark: per series, except for stacked bars, whose marks are the stack totals. The trend
 * is fitted to the points that are drawn (the same first `cap` periods), over X as a number or, for dates, as days. A forecast
 * (#67) continues those same points, series by series; when the chart cut the history short (`cut`) it is refused.
 */
async function aggregatedOverlays(
  ds: Dataset,
  spec: ChartSpec,
  q: { xCol: ColumnInfo | undefined; xe: string; ce: string | undefined; yAgg: string; agg: Agg; w: string; filters: string; group: string; cap: number; ordered: boolean; cut: boolean }
): Promise<Pick<ChartResult, 'trend' | 'reference' | 'forecast'>> {
  const active = activeOverlays(spec, q.xCol)
  if (!needsQuery(active)) return {}
  const stacked = spec.chart === 'bar' && !!q.ce && ADDITIVE_AGGS.has(q.agg)
  const split = q.ce && !stacked
  const levels = `SELECT ${q.xe} x, ${split ? `${q.ce} c,` : ''} ${q.yAgg} y FROM ${ds.table} ${q.filters} GROUP BY ${split ? '1, 2' : '1'}`
  let fitSource: string | undefined
  const col = q.xCol
  if ((active.trend || active.forecast) && col && q.ordered) {
    const x = col.kind === 'temporal' ? `epoch(CAST(date_trunc('${timeUnit(spec.timeBin)}', ${ident(col.name)}) AS TIMESTAMP)) / 86400.0` : `CAST(${ident(col.name)} AS DOUBLE)`
    fitSource = `SELECT x, y${q.ce ? ', c' : ''} FROM (SELECT ${x} x, ${q.ce ? `${q.ce} c,` : ''} ${q.yAgg} y FROM ${ds.table} ${q.w} GROUP BY ${q.group} ORDER BY ${q.group} LIMIT ${q.cap}) WHERE ${finite('x', 'y')}`
  }
  return overlayResult(run, active, {
    fitSource,
    levelSource: `SELECT y FROM (${levels}) WHERE y IS NOT NULL AND isfinite(y)`,
    series: !!q.ce,
    temporal: col?.kind === 'temporal',
    forecast: { bin: timeUnit(spec.timeBin) as ForecastBin, ...(q.cut ? { cutAt: q.cap } : {}) }
  })
}

export async function distinctValues(id: string, field: string, limit: number): Promise<string[]> {
  const ds = get(id)
  const col = column(ds, field, 'filter')
  const c = ident(col.name)
  const rows = await run(
    `SELECT COALESCE(CAST(${c} AS VARCHAR), '(null)') v FROM ${ds.table} GROUP BY 1 ORDER BY count(*) DESC, 1 LIMIT ${Math.min(limit, 500)}`
  )
  return rows.map((r) => String(r.v))
}

export async function preview(id: string, limit: number): Promise<PreviewRow[]> {
  const ds = get(id)
  // The data as imported plus calculated fields; the numeric codes are chart helpers, not data.
  const codes = ds.columns.filter((c) => c.coded).map((c) => ident(c.name))
  const except = codes.length ? ` EXCLUDE (${codes.join(', ')})` : ''
  return (await run(`SELECT *${except} FROM ${ds.table} LIMIT ${Math.min(Math.max(limit, 1), 1000)}`)) as PreviewRow[]
}

export const DATA_PAGE_DEFAULT = 100
export const DATA_PAGE_MAX = 500
export const DATA_SEARCH_MAX = 200

/**
 * One page of the Data tab: the rows (without the numeric codes of text columns), the number of rows that match the
 * search, and the sort applied. Column names are checked against the dataset and quoted with `ident`; the search text
 * is quoted with `lit` and compared with `contains`, so `%`, `_` and `\` in it are plain characters.
 */
export async function dataPage(req: DataPageRequest): Promise<DataPageResult> {
  const ds = get(req.datasetId)
  const cols = ds.columns.filter((c) => !c.coded)
  const num0 = (v: unknown, fallback: number): number => (typeof v === 'number' && Number.isFinite(v) ? Math.floor(v) : fallback)
  const limit = Math.min(Math.max(num0(req.limit, DATA_PAGE_DEFAULT), 1), DATA_PAGE_MAX)
  const offset = Math.max(num0(req.offset, 0), 0)

  const needle = typeof req.search === 'string' ? req.search.trim().slice(0, DATA_SEARCH_MAX) : ''
  const where = needle
    ? `WHERE ${cols.map((c) => `contains(lower(CAST(${ident(c.name)} AS VARCHAR)), lower(${lit(needle)}))`).join(' OR ')}`
    : ''

  let order = ''
  let sort: DataSort | null = null
  if (req.sort) {
    const col = cols.find((c) => c.name === req.sort?.column)
    if (!col) throw new Error(`Unknown sort field "${req.sort.column}"`)
    const dir = req.sort.dir === 'desc' ? 'DESC' : 'ASC'
    sort = { column: col.name, dir: dir === 'DESC' ? 'desc' : 'asc' }
    const key = col.kind === 'text' ? `lower(CAST(${ident(col.name)} AS VARCHAR))` : ident(col.name)
    // Ties are broken by every column, so equal keys always come out in the same order and pages never overlap or skip.
    const ties = cols.map((c) => `${ident(c.name)} ASC NULLS LAST`)
    order = `ORDER BY ${key} ${dir} NULLS LAST, ${ties.join(', ')}`
  }

  const codes = ds.columns.filter((c) => c.coded).map((c) => ident(c.name))
  const except = codes.length ? ` EXCLUDE (${codes.join(', ')})` : ''
  const [t] = await run(`SELECT count(*)::DOUBLE n FROM ${ds.table} ${where}`)
  const rows = (await run(`SELECT *${except} FROM ${ds.table} ${where} ${order} LIMIT ${limit} OFFSET ${offset}`)) as PreviewRow[]
  return { rows, total: Number(t.n), offset, limit, sort, search: needle }
}

// ---------------------------------------------------------------------------
// Profiling
// ---------------------------------------------------------------------------

async function profileColumn(ds: Dataset, col: ColumnInfo): Promise<ColumnProfile> {
  const c = ident(col.name)
  const base: ColumnProfile = {
    name: col.name,
    kind: col.kind,
    type: col.type,
    count: 0,
    nulls: 0,
    distinct: 0,
    min: null,
    max: null
  }
  const [g] = await run(
    `SELECT count(${c})::DOUBLE n, (count(*) - count(${c}))::DOUBLE nulls, count(DISTINCT ${c})::DOUBLE d FROM ${ds.table}`
  )
  base.count = Number(g.n)
  base.nulls = Number(g.nulls)
  base.distinct = Number(g.d)

  if (col.kind === 'numeric') {
    const d = `CAST(${c} AS DOUBLE)`
    const [s] = await run(
      `SELECT min(${d}) lo, max(${d}) hi, avg(${d}) mean, stddev_samp(${d}) sd,
              quantile_cont(${d}, 0.25) q1, quantile_cont(${d}, 0.5) med, quantile_cont(${d}, 0.75) q3 FROM ${ds.table}`
    )
    base.min = num(s.lo)
    base.max = num(s.hi)
    base.mean = num(s.mean)
    base.stddev = num(s.sd)
    base.q1 = num(s.q1)
    base.median = num(s.med)
    base.q3 = num(s.q3)
    if (base.q1 !== null && base.q3 !== null) {
      const iqr = base.q3 - base.q1
      const [o] = await run(
        `SELECT count(*)::DOUBLE n FROM ${ds.table} WHERE ${d} < ${base.q1 - 1.5 * iqr} OR ${d} > ${base.q3 + 1.5 * iqr}`
      )
      base.outliers = Number(o.n)
    }
    if (base.count > 0) {
      const h = await histogramRows(ds, col, '')
      const lo = h.rows[0]?.x as number
      const hi = h.rows[h.rows.length - 1]?.x2 as number
      const width = h.rows.length > 0 ? (h.rows[0].x2 as number) - lo : 1
      const n = lo === hi ? 1 : Math.round((hi - lo) / width)
      const counts = new Array<number>(n).fill(0)
      for (const r of h.rows) counts[Math.min(n - 1, Math.round(((r.x as number) - lo) / width))] = r.y ?? 0
      const hist: Histogram = { start: lo, end: hi, counts }
      base.histogram = hist
    }
  } else if (col.kind === 'temporal') {
    const [s] = await run(`SELECT CAST(min(${c}) AS VARCHAR) lo, CAST(max(${c}) AS VARCHAR) hi FROM ${ds.table}`)
    base.min = s.lo === null ? null : String(s.lo)
    base.max = s.hi === null ? null : String(s.hi)
  } else {
    const top = await run(
      `SELECT CAST(${c} AS VARCHAR) v, count(*)::DOUBLE n FROM ${ds.table} WHERE ${c} IS NOT NULL
       GROUP BY 1 ORDER BY 2 DESC, 1 LIMIT ${MAX_PROFILE_TOP}`
    )
    base.top = top.map((r) => ({ value: String(r.v), count: Number(r.n) }))
  }
  return base
}

export async function profile(id: string): Promise<DatasetProfile> {
  const ds = get(id)
  if (ds.profile) return ds.profile
  const [d] = await run(`SELECT count(*)::DOUBLE n FROM (SELECT DISTINCT * FROM ${ds.table})`)
  const columns: ColumnProfile[] = []
  // Codes repeat their text column; profiling them would only add noise (and correlations between categories).
  for (const col of ds.columns) if (!col.coded) columns.push(await profileColumn(ds, col))
  ds.profile = { rowCount: ds.rowCount, duplicateRows: ds.rowCount - Number(d.n), columns }
  return ds.profile
}

// ---------------------------------------------------------------------------
// Drivers: which dimensions explain differences in a measure
// ---------------------------------------------------------------------------

export async function drivers(spec: BreakdownSpec): Promise<DriverResult[]> {
  const ds = get(spec.datasetId)
  const m = column(ds, spec.measure, 'measure')
  if (m.kind !== 'numeric') throw new Error('Measure must be numeric')
  const agg: Agg = ['sum', 'avg', 'min', 'max', 'median'].includes(spec.agg) ? spec.agg : 'sum'
  const mc = `CAST(${ident(m.name)} AS DOUBLE)`
  const base = and(where(ds, spec.filters), `${ident(m.name)} IS NOT NULL`)
  const [t] = await run(`SELECT avg(${mc}) mean, var_pop(${mc}) * count(*) sst FROM ${ds.table} ${base}`)
  const sst = num(t.sst) ?? 0
  const grand = num(t.mean) ?? 0
  const results: DriverResult[] = []
  // The profile is the same for every request and cached, so it is not cancelled with this one.
  const prof = await outsideLease(() => profile(spec.datasetId))

  for (const col of ds.columns) {
    if (col.kind !== 'text' && col.kind !== 'boolean') continue
    if (col.name === m.name) continue
    const pc = prof.columns.find((c) => c.name === col.name)
    if (!pc || pc.distinct < 2 || pc.distinct > 60) continue
    const d = `COALESCE(CAST(${ident(col.name)} AS VARCHAR), '(null)')`
    const groups = await run(
      `SELECT ${d} v, count(*)::DOUBLE n, avg(${mc}) mean, ${aggExpr(agg, m)} val FROM ${ds.table} ${base} GROUP BY 1`
    )
    let ssb = 0
    for (const g of groups) ssb += Number(g.n) * (Number(g.mean) - grand) ** 2
    const additive = agg === 'sum'
    const totalVal = groups.reduce((s, g) => s + (num(g.val) ?? 0), 0)
    const totalN = groups.reduce((s, g) => s + Number(g.n), 0)
    results.push({
      dimension: col.name,
      explained: sst > 0 ? Math.min(1, ssb / sst) : 0,
      distinct: groups.length,
      top: groups
        .map((g) => ({
          value: String(g.v),
          measure: num(g.val) ?? 0,
          share: additive ? (totalVal !== 0 ? (num(g.val) ?? 0) / totalVal : null) : totalN > 0 ? Number(g.n) / totalN : null,
          count: Number(g.n)
        }))
        .sort((a, b) => b.measure - a.measure)
        .slice(0, 6)
    })
  }
  return results.sort((a, b) => b.explained - a.explained)
}
