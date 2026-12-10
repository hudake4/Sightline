// The read-only SQL console (#60): what the window and the main process agree on. Pure (no DuckDB, no Electron), so the
// renderer can show the names a query may use and tests can check them without a database.
import { stem } from './join.ts'
import type { DatasetInfo } from './types'

/** Longest query the console accepts, in characters. */
export const SQL_MAX_CHARS = 20_000
/** Rows the console returns for display; the result says when there were more. */
export const SQL_MAX_ROWS = 10_000
/** Cells (rows x columns) the console returns for display, so a very wide result stays small too. */
export const SQL_MAX_CELLS = 1_000_000
/** Characters of one text cell kept for display; longer text is cut (an export or a saved dataset keeps all of it). */
export const SQL_MAX_CELL_CHARS = 10_000
/** A query still running after this long is stopped. */
export const SQL_TIMEOUT_MS = 30_000
/** Longest name a saved result may have. */
export const SQL_NAME_MAX = 100
export const SQL_DEFAULT_NAME = 'SQL result'

/** What a dataset made from a query remembers, so it can be rebuilt (the name is the dataset's own). */
export interface SqlDef {
  query: string
}

/** One column of a result. `numeric` columns are right-aligned and read as numbers. */
export interface SqlColumn {
  name: string
  type: string
  numeric: boolean
}

export type SqlCell = string | number | boolean | null

/** A finished query as shown in the window. */
export interface SqlResult {
  columns: SqlColumn[]
  rows: SqlCell[][]
  /** True when the query has more rows than `rows` holds (see SQL_MAX_ROWS and SQL_MAX_CELLS). */
  truncated: boolean
  /** Cells whose text was cut to SQL_MAX_CELL_CHARS. */
  cutCells: number
  ms: number
}

/** The names a query can use: one per loaded dataset. */
export interface SqlTable {
  id: string
  /** Name to write in a query. Always safe to use as is when `quoted` is false. */
  alias: string
  /** Name as it must be written: quoted when it would not parse as a plain name. */
  ref: string
  name: string
  columns: { name: string; type: string }[]
}

const KEYWORDS = new Set([
  'all', 'and', 'as', 'between', 'by', 'case', 'check', 'column', 'create', 'date', 'default', 'delete', 'desc', 'distinct', 'drop', 'else', 'end',
  'false', 'for', 'from', 'group', 'having', 'in', 'index', 'insert', 'into', 'is', 'join', 'key', 'like', 'limit', 'not', 'null', 'offset', 'on',
  'or', 'order', 'primary', 'select', 'set', 'table', 'then', 'time', 'timestamp', 'true', 'union', 'update', 'user', 'values', 'view', 'when',
  'where', 'window', 'with', 'year', 'month', 'day'
])

const PLAIN = /^[a-z_][a-z0-9_]*$/

/** A name as it is written in a query: as it is when that is safe, in double quotes otherwise. */
export function sqlRef(name: string): string {
  return PLAIN.test(name) && !KEYWORDS.has(name) ? name : `"${name.replace(/"/g, '""')}"`
}

/** Aliases that look like the app's own table names (t_12, t_12_calc ...) would shadow them, so they never occur. */
const INTERNAL = /^t_\d+/

/** The name a dataset gets in queries before clashes are settled: its name without extension, lowercase words joined by `_`. */
export function sqlBaseName(datasetName: string): string {
  let base = stem(datasetName)
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 60)
  if (base === '') base = 'data'
  if (/^\d/.test(base) || INTERNAL.test(base)) base = `d_${base}`
  return base
}

const idNumber = (id: string): number => Number(id.replace(/\D/g, '')) || 0

/**
 * Dataset id -> the name to use in a query. Names that would clash get `_2`, `_3` ...; the datasets are taken in the order
 * they were loaded (their id), so the same set of datasets always gets the same names, wherever the list is held.
 */
export function sqlAliases(datasets: Pick<DatasetInfo, 'id' | 'name'>[]): Map<string, string> {
  const used = new Set<string>()
  const out = new Map<string, string>()
  for (const d of [...datasets].sort((a, b) => idNumber(a.id) - idNumber(b.id))) {
    const base = sqlBaseName(d.name)
    let alias = base
    for (let n = 2; used.has(alias); n++) alias = `${base}_${n}`
    used.add(alias)
    out.set(d.id, alias)
  }
  return out
}

/** The tables of the console for the loaded datasets, in the order they are listed (the codes of text columns are left out). */
export function sqlTables(datasets: Pick<DatasetInfo, 'id' | 'name' | 'columns'>[]): SqlTable[] {
  const aliases = sqlAliases(datasets)
  return datasets.map((d) => {
    const alias = aliases.get(d.id)!
    return { id: d.id, alias, ref: sqlRef(alias), name: d.name, columns: d.columns.filter((c) => !c.coded).map((c) => ({ name: c.name, type: c.type })) }
  })
}

// ---- Datasets made from a query are identified by their name and query, like a join by its definition ----

const PREFIX = 'sql:'

/** Source key (`path`) of a dataset made from a query. Derived from the name and query alone, so the same result is found again after a restart. */
export function sqlKey(name: string, query: string): string {
  return PREFIX + JSON.stringify({ name, query })
}

export function parseSqlKey(key: string): { name: string; query: string } | null {
  if (!key.startsWith(PREFIX)) return null
  try {
    const v = JSON.parse(key.slice(PREFIX.length)) as { name?: unknown; query?: unknown }
    return typeof v.name === 'string' && typeof v.query === 'string' ? { name: v.name, query: v.query } : null
  } catch {
    return null
  }
}

/** A name for a saved result: tidy whitespace, no longer than SQL_NAME_MAX, the default when nothing is left. */
export function sqlResultName(raw: unknown): string {
  const name = (typeof raw === 'string' ? raw : '').replace(/\s+/g, ' ').trim().slice(0, SQL_NAME_MAX).trim()
  return name || SQL_DEFAULT_NAME
}
