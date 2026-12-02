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
  ColumnInfo,
  ColumnKind,
  ColumnProfile,
  DatasetInfo,
  DatasetProfile,
  DriverResult,
  Filter,
  Histogram,
  Insight,
  JoinDef,
  PreviewRow,
  SheetChoice,
  TimeBin
} from '../shared/types'
import { encodeText } from './calcFields.ts'
import { extractSheet, type ExtractedSheet } from './excel.ts'

const MAX_COLOR_SERIES = 7
const MAX_PROFILE_TOP = 8

export interface Dataset extends DatasetInfo {
  table: string
  /** Underlying table when calculated fields put a view (`table`) in front of it. */
  base?: string
  profile?: DatasetProfile
}

let connection: DuckDBConnection | null = null
const datasets = new Map<string, Dataset>()
let counter = 0

async function conn(): Promise<DuckDBConnection> {
  if (!connection) {
    const instance = await DuckDBInstance.create(':memory:')
    connection = await instance.connect()
  }
  return connection
}

type Row = Record<string, unknown>

export async function run(sql: string): Promise<Row[]> {
  const c = await conn()
  const reader = await c.runAndReadAll(sql)
  return reader.getRowObjectsJson() as Row[]
}

const num = (v: unknown): number | null => {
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

/** `sheet` picks the worksheet (and header row) of an Excel workbook; without it the first sheet with data is read. */
export async function importFile(path: string, sheet?: SheetChoice): Promise<DatasetInfo> {
  const ext = extname(path).toLowerCase()
  const id = `ds${++counter}`
  const table = `t_${counter}`
  let tempDir: string | null = null
  let excel: ExtractedSheet | null = null
  try {
    let source: string
    switch (ext) {
      case '.csv':
      case '.tsv':
      case '.txt':
        source = `read_csv(${lit(path)}, sample_size=-1)`
        break
      case '.parquet':
        source = `read_parquet(${lit(path)})`
        break
      case '.json':
      case '.ndjson':
      case '.jsonl':
        source = `read_json_auto(${lit(path)})`
        break
      case '.xlsx':
      case '.xlsm': {
        tempDir = await mkdtemp(join(tmpdir(), 'sightline-'))
        excel = await extractSheet(path, sheet, tempDir)
        source = `read_csv(${lit(excel.csv)}, header=true, sample_size=-1)`
        break
      }
      default:
        throw new Error(`Unsupported file type "${ext || basename(path)}"`)
    }
    await run(`CREATE TABLE ${table} AS SELECT * FROM ${source}`)
  } finally {
    if (tempDir) await rm(tempDir, { recursive: true, force: true })
  }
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
  const [{ n }] = await run(`SELECT count(*)::DOUBLE n FROM ${table}`)
  const ds: Dataset = { id, table, name: basename(path), path, rowCount: Number(n), columns }
  if (excel) {
    ds.sheet = excel.sheet
    ds.sheetIndex = excel.sheetIndex
    if (excel.warnings.length > 0) ds.warnings = excel.warnings
    if (sheet) ds.name = `${ds.name} / ${excel.sheet}`
  }
  datasets.set(id, ds)
  await encodeText(ds)
  const { table: _t, base: _b, profile: _p, ...info } = ds
  return info
}

export async function closeDataset(id: string): Promise<void> {
  const ds = datasets.get(id)
  if (!ds) return
  if (ds.base) await run(`DROP VIEW IF EXISTS ${ds.table}`)
  await run(`DROP TABLE IF EXISTS ${ds.base ?? ds.table}`)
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

export async function materialize(select: string, name: string, path: string, join?: JoinDef): Promise<DatasetInfo> {
  const id = `ds${++counter}`
  const table = `t_${counter}`
  await run(`CREATE TABLE ${table} AS ${select}`)
  const columns: ColumnInfo[] = (await run(`DESCRIBE ${table}`)).map((r) => ({
    name: String(r.column_name),
    type: String(r.column_type),
    kind: kindOf(String(r.column_type))
  }))
  const [{ n }] = await run(`SELECT count(*)::DOUBLE n FROM ${table}`)
  const ds: Dataset = { id, table, name, path, rowCount: Number(n), columns, ...(join ? { join } : {}) }
  datasets.set(id, ds)
  await encodeText(ds)
  const { table: _t, base: _b, profile: _p, ...info } = ds
  return info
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

function where(ds: Dataset, filters: Filter[]): string {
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

export async function chart(spec: ChartSpec): Promise<ChartResult> {
  const ds = get(spec.datasetId)
  const filters = where(ds, spec.filters)
  const matched = await matchedRows(ds, filters)
  const xCol = spec.x ? column(ds, spec.x, 'X') : undefined
  const yCol = spec.y ? column(ds, spec.y, 'Y') : undefined
  const cCol = spec.color ? column(ds, spec.color, 'color') : undefined
  const agg: Agg = yCol ? spec.agg : 'count'
  const yAgg = aggExpr(agg, yCol)
  const limit = Math.min(Math.max(Math.floor(spec.limit) || 30, 1), 500)

  if (spec.chart === 'histogram') {
    if (!xCol || xCol.kind !== 'numeric') throw new Error('A histogram needs a numeric X field')
    const cs = cCol ? await colorExpr(ds, cCol, filters, 'count(*)', true) : undefined
    const h = await histogramRows(ds, xCol, filters, cs)
    return { rows: h.rows, truncated: false, matched }
  }

  if (spec.chart === 'scatter') {
    if (!xCol || !yCol || xCol.kind !== 'numeric' || yCol.kind !== 'numeric') {
      throw new Error('A scatter plot needs numeric X and Y fields')
    }
    const cs = cCol ? await colorExpr(ds, cCol, filters, 'count(*)', true) : undefined
    const w = and(filters, `${ident(xCol.name)} IS NOT NULL AND ${ident(yCol.name)} IS NOT NULL`)
    const sample = 5000
    const rows = await run(
      `SELECT CAST(${ident(xCol.name)} AS DOUBLE) x, CAST(${ident(yCol.name)} AS DOUBLE) y${cs ? `, ${cs} c` : ''}
       FROM (SELECT * FROM ${ds.table} ${w}) USING SAMPLE ${sample} ROWS`
    )
    return {
      rows: rows.map((r) => ({ x: Number(r.x), y: Number(r.y), ...(cs ? { c: String(r.c) } : {}) })),
      truncated: matched > sample,
      matched
    }
  }

  // Aggregated charts: bar, line, area, pie, heatmap.
  const xe = xCol ? dimExpr(xCol, spec.timeBin) : lit('All')
  const ordered = !xCol || xCol.kind !== 'text' && xCol.kind !== 'boolean'
  const isHeat = spec.chart === 'heatmap'
  if (isHeat && (!xCol || !cCol)) throw new Error('A heatmap needs an X field and a Color field')
  const ce = cCol ? await colorExpr(ds, cCol, filters, yAgg, !isHeat) : undefined

  // With a color split, keep only the top X categories overall so each series stays comparable.
  let w = filters
  if (xCol && cCol && !ordered) {
    w = and(
      filters,
      `${xe} IN (SELECT ${xe} FROM ${ds.table} ${filters} GROUP BY 1 ORDER BY ${yAgg} DESC, 1 LIMIT ${limit})`
    )
  }
  // Position of the measure in the select list: x, [c], y
  const group = ce ? '1, 2' : '1'
  // Code labels sort by their code (Low, Medium, High), not alphabetically.
  const rank = xCol?.coded ? `min(CAST(${ident(xCol.name)} AS INTEGER))` : null
  const order = rank ? (ce ? `${rank}, 2` : rank) : ordered || ce ? group : '2 DESC, 1'
  const cap = ce ? 2000 : ordered ? 500 : limit
  const rows = await run(
    `SELECT ${xe} x, ${ce ? `${ce} c,` : ''} ${yAgg} y FROM ${ds.table} ${w}
     GROUP BY ${group} ORDER BY ${order} LIMIT ${cap + 1}`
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
    }))
  }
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
// Insights
// ---------------------------------------------------------------------------

const pct = (n: number): string => `${(n * 100).toFixed(n < 0.1 ? 1 : 0)}%`
const fmt = (n: number): string => (Math.abs(n) >= 1000 ? n.toLocaleString('en-US', { maximumFractionDigits: 0 }) : String(+n.toFixed(2)))

export async function insights(id: string): Promise<Insight[]> {
  const ds = get(id)
  const p = await profile(id)
  const out: Insight[] = []

  // Data quality
  if (p.duplicateRows > 0) {
    out.push({
      id: 'dupes',
      severity: p.duplicateRows / p.rowCount > 0.05 ? 'warning' : 'info',
      category: 'quality',
      title: `${fmt(p.duplicateRows)} duplicate rows`,
      detail: `${pct(p.duplicateRows / p.rowCount)} of rows are exact copies of another row. Aggregates like sums and counts will be inflated unless that is intended.`
    })
  }
  for (const col of p.columns) {
    const total = col.count + col.nulls
    if (total === 0) continue
    const missing = col.nulls / total
    if (missing >= 0.05) {
      out.push({
        id: `missing-${col.name}`,
        severity: missing >= 0.3 ? 'warning' : 'notable',
        category: 'quality',
        title: `${col.name} is ${pct(missing)} empty`,
        detail: `${fmt(col.nulls)} of ${fmt(total)} rows have no value. Charts that use this field silently skip those rows.`
      })
    }
    if (col.count > 0 && col.distinct === 1) {
      out.push({
        id: `constant-${col.name}`,
        severity: 'info',
        category: 'quality',
        title: `${col.name} never changes`,
        detail: `Every non-empty row has the same value, so it cannot explain differences in anything else.`
      })
    }
    if (col.kind === 'text' && col.count > 20 && col.distinct === col.count) {
      out.push({
        id: `unique-${col.name}`,
        severity: 'info',
        category: 'quality',
        title: `${col.name} looks like an identifier`,
        detail: `Every value is unique, so it is better used to count rows than to group or color a chart.`
      })
    }
  }

  // Distribution: outliers, skew, dominant categories
  for (const col of p.columns) {
    if (col.kind === 'numeric' && col.count > 20) {
      const share = (col.outliers ?? 0) / col.count
      if (share >= 0.01) {
        out.push({
          id: `outliers-${col.name}`,
          severity: share >= 0.05 ? 'notable' : 'info',
          category: 'outlier',
          title: `${col.name} has ${fmt(col.outliers ?? 0)} outliers`,
          detail: `${pct(share)} of values fall more than 1.5×IQR outside the middle half of the data (${fmt(col.q1 ?? 0)} to ${fmt(col.q3 ?? 0)}). Averages are likely pulled by them; the median is ${fmt(col.median ?? 0)}.`,
          chart: { chart: 'histogram', x: col.name }
        })
      } else if (col.stddev && col.mean !== null && col.median !== null && col.mean !== undefined && col.median !== undefined) {
        const skew = (col.mean - col.median) / col.stddev
        if (Math.abs(skew) > 0.5) {
          out.push({
            id: `skew-${col.name}`,
            severity: 'info',
            category: 'distribution',
            title: `${col.name} is skewed ${skew > 0 ? 'right' : 'left'}`,
            detail: `The mean (${fmt(col.mean)}) sits well ${skew > 0 ? 'above' : 'below'} the median (${fmt(col.median)}), so a few ${skew > 0 ? 'large' : 'small'} values dominate the average.`,
            chart: { chart: 'histogram', x: col.name }
          })
        }
      }
    }
    if ((col.kind === 'text' || col.kind === 'boolean') && col.top?.length && col.count > 0 && col.distinct > 1) {
      const share = col.top[0].count / col.count
      if (share >= 0.6) {
        out.push({
          id: `dominant-${col.name}`,
          severity: 'info',
          category: 'distribution',
          title: `${col.name} is dominated by "${col.top[0].value}"`,
          detail: `${pct(share)} of rows share that value across ${fmt(col.distinct)} distinct values.`,
          chart: { chart: 'bar', x: col.name, agg: 'count' }
        })
      }
    }
  }

  // Correlations
  const numeric = p.columns.filter((c) => c.kind === 'numeric' && c.distinct > 2 && (c.stddev ?? 0) > 0).slice(0, 25)
  if (numeric.length >= 2) {
    const pairs: [string, string][] = []
    for (let i = 0; i < numeric.length; i++) for (let j = i + 1; j < numeric.length; j++) pairs.push([numeric[i].name, numeric[j].name])
    const exprs = pairs.map(([a, b], k) => `corr(CAST(${ident(a)} AS DOUBLE), CAST(${ident(b)} AS DOUBLE)) c${k}`)
    const [r] = await run(`SELECT ${exprs.join(', ')} FROM ${ds.table}`)
    const found = pairs
      .map(([a, b], k) => ({ a, b, r: num(r[`c${k}`]) }))
      .filter((x): x is { a: string; b: string; r: number } => x.r !== null && Math.abs(x.r) >= 0.5)
      .sort((x, y) => Math.abs(y.r) - Math.abs(x.r))
      .slice(0, 8)
    for (const f of found) {
      const strong = Math.abs(f.r) >= 0.8
      out.push({
        id: `corr-${f.a}-${f.b}`,
        severity: strong ? 'notable' : 'info',
        category: 'correlation',
        title: `${f.a} and ${f.b} move ${f.r > 0 ? 'together' : 'in opposite directions'}`,
        detail: `Correlation of ${f.r.toFixed(2)} (${strong ? 'strong' : 'moderate'}, ${f.r > 0 ? 'positive' : 'negative'}). Correlation alone does not show that one causes the other.`,
        chart: { chart: 'scatter', x: f.a, y: f.b }
      })
    }
  }

  // Trends over time
  const time = ds.columns.find((c) => c.kind === 'temporal')
  if (time) {
    const t = ident(time.name)
    const [span] = await run(`SELECT date_diff('day', CAST(min(${t}) AS DATE), CAST(max(${t}) AS DATE))::DOUBLE d FROM ${ds.table}`)
    const days = num(span.d) ?? 0
    const bin: TimeBin = days >= 730 ? 'month' : days >= 90 ? 'week' : 'day'
    const measures = numeric.filter((c) => !/(^|_|\s)id$/i.test(c.name)).slice(0, 6)
    for (const m of measures) {
      const mc = `CAST(${ident(m.name)} AS DOUBLE)`
      const [r] = await run(
        `WITH b AS (SELECT date_trunc('${bin}', ${t}) b, avg(${mc}) v FROM ${ds.table} WHERE ${t} IS NOT NULL GROUP BY 1),
              n AS (SELECT row_number() OVER (ORDER BY b) rn, v FROM b)
         SELECT count(*)::DOUBLE k, corr(rn, v) r, arg_min(v, rn) first, arg_max(v, rn) last FROM n`
      )
      const k = num(r.k) ?? 0
      const rr = num(r.r)
      const first = num(r.first)
      const last = num(r.last)
      if (k >= 6 && rr !== null && Math.abs(rr) >= 0.5 && first !== null && last !== null && first !== 0) {
        const change = (last - first) / Math.abs(first)
        out.push({
          id: `trend-${m.name}`,
          severity: Math.abs(rr) >= 0.8 ? 'notable' : 'info',
          category: 'trend',
          title: `Average ${m.name} is trending ${rr > 0 ? 'up' : 'down'} over ${time.name}`,
          detail: `Across ${k} ${bin}s the average moved from ${fmt(first)} to ${fmt(last)} (${change > 0 ? '+' : ''}${pct(change)}), trend strength r = ${rr.toFixed(2)}.`,
          chart: { chart: 'line', x: time.name, timeBin: bin, y: m.name, agg: 'avg' }
        })
      }
    }
  }

  const rank = { warning: 0, notable: 1, info: 2 } as const
  return out.sort((a, b) => rank[a.severity] - rank[b.severity])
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
  const prof = await profile(spec.datasetId)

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
