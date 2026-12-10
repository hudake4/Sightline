// The read-only SQL console (#60): power users ask a question the chart builder cannot, in SQL, against the loaded datasets.
//
// What stops a query from doing anything but read, in layers (hostile-sql.mts tries to get through every one):
//
//   1. Parsing. DuckDB's own parser (`json_serialize_sql`) turns the text into a tree and accepts nothing but SELECT-style
//      statements (SELECT, WITH, VALUES, FROM-first, TABLE ...): INSERT, COPY, ATTACH, INSTALL, SET, PRAGMA, CALL and the rest
//      are refused by DuckDB itself, as is a text that holds more than one statement. Nothing is judged from the text with
//      string matching, so comments, quoting and case cannot hide anything.
//   2. An allow-list over that tree. A table may only be a dataset (by the name `sqlAliases` gives it) or a CTE of the query:
//      no schema, no catalog, no file path or URL (`FROM 'x.csv'` is a table name to the parser), no `information_schema`.
//      A table function may only be one of ALLOWED_TABLE_FUNCTIONS (range, unnest ...), never read_csv, glob, query,
//      duckdb_* ... Every function must be a built-in one that is not on the deny list and be called without a schema.
//      Anything the walker does not know is refused rather than let through.
//   3. A read-only transaction. The query runs in `START TRANSACTION READ ONLY` on a connection of its own, so even a query
//      that got past 1 and 2 could not write: DuckDB refuses every change, temporary tables included.
//   4. No extensions. Extension autoload and autoinstall are off (db.ts), so naming a function of an extension cannot
//      download or load code. File access is not switched off for the database, because imports need it; 2 is what keeps
//      queries away from files.
//
// Limits: a result of at most SQL_MAX_ROWS rows is returned for display, a query is stopped after SQL_TIMEOUT_MS, and a
// newer run (or `cancelQueries('sql')`) interrupts the one still running. Exports and "Save as dataset" run the whole query.
//
// A query names datasets by short names (`orders`, from the file name). They are temporary views on the query's own
// connection (`orders` -> the dataset's table without its automatic codes), created before and dropped after the run, so no
// dataset can be reached under any other name and nothing is left in the database.
import type { DuckDBConnection } from '@duckdb/node-api'
import { randomBytes } from 'node:crypto'
import { createWriteStream } from 'node:fs'
import { pipeline } from 'node:stream/promises'
import { SQL_MAX_CELL_CHARS, SQL_MAX_CELLS, SQL_MAX_CHARS, SQL_MAX_ROWS, SQL_TIMEOUT_MS, sqlAliases, sqlKey, sqlResultName, type SqlCell, type SqlColumn, type SqlResult } from '../shared/sql.ts'
import type { DatasetInfo, ExportFormat } from '../shared/types'
import * as db from './db.ts'
import { atomic, neutralize, writeXlsx, XLSX_MAX_ROWS, type ExportOutcome } from './exportData.ts'
import { currentLease } from './queryChannels.ts'

/** Table functions a query may call in FROM: they only produce numbers or unpack a value, none of them reads anything outside the query. */
export const ALLOWED_TABLE_FUNCTIONS: ReadonlySet<string> = new Set(['range', 'generate_series', 'unnest', 'repeat_row', 'json_each', 'json_tree'])

/**
 * Built-in functions that are refused although they are not table functions: they report on the session or the server instead
 * of computing on data. (Functions that read files or run text as SQL are table functions, which are never allowed except above.)
 */
const DENIED_FUNCTIONS: ReadonlySet<string> = new Set([
  'current_setting',
  'getvariable',
  'current_query',
  'current_query_id',
  'write_log',
  'json_execute_serialized_sql',
  'query',
  'query_table'
])

/** FROM-clause node types the walker accepts; SHOW_REF (DESCRIBE, SHOW, SUMMARIZE) and anything unknown is refused. */
const ALLOWED_REFS: ReadonlySet<string> = new Set(['BASE_TABLE', 'JOIN', 'SUBQUERY', 'TABLE_FUNCTION', 'EXPRESSION_LIST', 'EMPTY', 'PIVOT'])

/**
 * A query that is not allowed, with a message that says why in terms of the console. It keeps the name "Error" on purpose: the
 * window strips "Error invoking remote method ...: Error: " from what Electron reports, and a custom name would stay in the text.
 */
export class SqlRejected extends Error {}

// ---------------------------------------------------------------------------
// Checking a query
// ---------------------------------------------------------------------------

type Json = null | boolean | number | string | Json[] | { [key: string]: Json }
type Node = { [key: string]: Json }

const isNode = (v: Json | undefined): v is Node => typeof v === 'object' && v !== null && !Array.isArray(v)

/** Names of every built-in function that is not a table function (operators included), lower case. Loaded once: it cannot change. */
let builtinFunctions: Set<string> | null = null

async function knownFunctions(): Promise<Set<string>> {
  if (!builtinFunctions) {
    const rows = await db.run(`SELECT DISTINCT lower(function_name) f FROM duckdb_functions() WHERE function_type NOT IN ('table', 'table_macro')`)
    builtinFunctions = new Set(rows.map((r) => String(r.f)))
    // `unnest` is a table function that also works inside a SELECT list.
    builtinFunctions.add('unnest')
  }
  return builtinFunctions
}

const list = (names: string[]): string => names.map((n) => `"${n}"`).join(', ')

/**
 * Walks the parse tree of a query and throws SqlRejected for anything but a read of the datasets in `tables` (lower-case names).
 * Exported for the tests, which feed it trees directly. The tree is walked with a stack, so a deep one cannot overflow it.
 */
export function checkTree(root: Json, tables: ReadonlySet<string>, functions: ReadonlySet<string>): void {
  const ctes = new Set<string>()
  const baseTables: Node[] = []
  const stack: Json[] = [root]
  while (stack.length > 0) {
    const n = stack.pop()!
    if (Array.isArray(n)) {
      for (const item of n) stack.push(item)
      continue
    }
    if (!isNode(n)) continue
    const cls = n['class']
    const type = typeof n['type'] === 'string' ? n['type'] : ''
    // Expressions have a class. What has none and the fields every table reference carries is a table of a FROM clause.
    if (cls === undefined && (type === 'SHOW_REF' || ('alias' in n && 'sample' in n && 'query_location' in n))) {
      if (!ALLOWED_REFS.has(type)) {
        throw new SqlRejected(
          type === 'SHOW_REF' ? 'DESCRIBE, SHOW and SUMMARIZE are not available. The list of datasets and columns beside the editor shows what a query can use.' : 'This kind of table is not available in the console.'
        )
      }
      if (type === 'BASE_TABLE') baseTables.push(n)
      if (type === 'TABLE_FUNCTION') checkTableFunction(n)
    }
    if (cls === 'PARAMETER') throw new SqlRejected('Parameters ($1, ?) are not supported. Write the value in the query.')
    if (typeof n['function_name'] === 'string' && (cls === 'FUNCTION' || cls === 'WINDOW')) checkFunction(n, functions)
    // A table of the query may be one of its CTEs, wherever that is defined, so tables are judged once the whole tree is seen.
    const map = n['cte_map']
    if (isNode(map) && Array.isArray(map['map'])) {
      for (const entry of map['map']) if (isNode(entry) && typeof entry['key'] === 'string') ctes.add(entry['key'].toLowerCase())
    }
    for (const value of Object.values(n)) stack.push(value)
  }
  for (const n of baseTables) checkTable(n, tables, ctes)
}

function checkTable(n: Node, tables: ReadonlySet<string>, ctes: ReadonlySet<string>): void {
  const name = String(n['table_name'] ?? '')
  if (n['catalog_name'] !== '' || n['schema_name'] !== '') {
    throw new SqlRejected(`"${[n['catalog_name'], n['schema_name'], name].filter((p) => p !== '').join('.')}": write a dataset by its name alone, without a schema or database.`)
  }
  const key = name.toLowerCase()
  if (tables.has(key) || ctes.has(key)) return
  throw new SqlRejected(
    tables.size === 0 ? `There is no table "${name}": no dataset is loaded.` : `There is no table "${name}". The datasets you can query are ${list([...tables].sort())}. Files and web addresses cannot be read from a query.`
  )
}

function checkTableFunction(n: Node): void {
  const fn = n['function']
  const name = isNode(fn) && typeof fn['function_name'] === 'string' ? fn['function_name'] : ''
  if (!ALLOWED_TABLE_FUNCTIONS.has(name.toLowerCase())) {
    throw new SqlRejected(`The table function ${name || '(unknown)'}() is not available. A query can read the loaded datasets and use ${list([...ALLOWED_TABLE_FUNCTIONS].sort())}; it cannot read files or the database catalog.`)
  }
}

function checkFunction(n: Node, functions: ReadonlySet<string>): void {
  const name = String(n['function_name'])
  if (n['schema'] !== '' || n['catalog'] !== '') {
    throw new SqlRejected(`The function ${name}() is written with a schema or database name. Write the function name alone.`)
  }
  const key = name.toLowerCase()
  if (DENIED_FUNCTIONS.has(key)) throw new SqlRejected(`The function ${name}() is not available in the console.`)
  if (!functions.has(key) && !ALLOWED_TABLE_FUNCTIONS.has(key)) throw new SqlRejected(`The function ${name}() is not available in the console.`)
}

/** The parse tree of a query that DuckDB accepts as exactly one SELECT-style statement; throws SqlRejected with a readable reason otherwise. */
async function parse(query: string): Promise<Json> {
  const [row] = await db.run(`SELECT json_serialize_sql(${db.lit(query)}) j`)
  let tree: Node
  try {
    tree = JSON.parse(String(row?.j)) as Node
  } catch {
    throw new SqlRejected('The query could not be read.')
  }
  if (tree['error'] === true) {
    const message = String(tree['error_message'] ?? '')
    // The parser's only objection to a statement that is not a SELECT.
    if (/Only SELECT statements/i.test(message)) throw new SqlRejected('Only read-only queries are allowed: SELECT, WITH, VALUES or FROM. This statement would change something or is a command.')
    const reason = message.replace(/^(Parser Error|Syntax Error):\s*/i, '').trim()
    throw new SqlRejected(reason ? `Syntax error: ${reason}` : 'The query could not be read.')
  }
  const statements = Array.isArray(tree['statements']) ? tree['statements'] : []
  if (statements.length === 0) throw new SqlRejected('Enter a query.')
  if (statements.length > 1) throw new SqlRejected('Run one statement at a time. Remove the extra statements after the first semicolon.')
  return statements[0]
}

export interface Checked {
  /** The query as it will be run (not changed, only checked). */
  query: string
  /** Dataset -> the name it has in this query. */
  tables: { ds: db.Dataset; alias: string }[]
}

/** Checks `query` completely (see the top of this file); throws SqlRejected when it is not a plain read of the loaded datasets. */
export async function checkQuery(query: unknown): Promise<Checked> {
  if (typeof query !== 'string' || query.trim() === '') throw new SqlRejected('Enter a query.')
  if (query.length > SQL_MAX_CHARS) throw new SqlRejected(`The query is too long (over ${SQL_MAX_CHARS.toLocaleString('en-US')} characters).`)
  // json_serialize_sql parses; it never runs anything. NUL would end the text early in DuckDB's C API.
  if (query.includes('\u0000')) throw new SqlRejected('The query contains a character that is not allowed.')
  const tree = await parse(query)
  const loaded = db.loadedDatasets()
  const aliases = sqlAliases(loaded)
  const tables = loaded.map((ds) => ({ ds, alias: aliases.get(ds.id)! }))
  checkTree(tree, new Set(tables.map((t) => t.alias)), await knownFunctions())
  return { query, tables }
}

// ---------------------------------------------------------------------------
// Running a query
// ---------------------------------------------------------------------------

const viewName = (alias: string): string => db.ident(alias)

/**
 * The checked query itself is a temporary view, and everything else reads that view. The user's text is therefore put into SQL in
 * exactly one place (`CREATE VIEW ... AS <query>`), where a trailing comment or semicolon does no harm, and what the console runs
 * (a limit, a cap on text cells, the table of a saved result) is built from names DuckDB reports, never from the user's text. The
 * name cannot be a dataset's: those never start with an underscore (sqlBaseName).
 */
const QUERY_VIEW = '__sightline_query'
const QUERY_REF = `temp.main.${db.ident(QUERY_VIEW)}`

/** Gives `conn` the temporary views a checked query reads, and the view that is the query. */
async function createViews(conn: DuckDBConnection, checked: Checked): Promise<void> {
  for (const { ds, alias } of checked.tables) {
    // The numeric codes of text columns are chart helpers, not data (as in the Data tab and exports).
    const codes = ds.columns.filter((c) => c.coded).map((c) => db.ident(c.name))
    const except = codes.length > 0 ? ` EXCLUDE (${codes.join(', ')})` : ''
    await conn.run(`CREATE OR REPLACE TEMP VIEW ${viewName(alias)} AS SELECT *${except} FROM ${ds.table}`)
  }
  await conn.run(`CREATE OR REPLACE TEMP VIEW ${db.ident(QUERY_VIEW)} AS\n${checked.query}\n`)
}

async function dropViews(conn: DuckDBConnection, checked: Checked): Promise<void> {
  for (const name of [QUERY_VIEW, ...checked.tables.map((t) => t.alias)]) await conn.run(`DROP VIEW IF EXISTS temp.main.${viewName(name)}`).catch(() => undefined)
}

const messageOf = (e: unknown): string => (e instanceof Error ? e.message : String(e))

/** DuckDB's message for the user: without its "LINE 1" echo of the query, and not endless. */
function tidy(message: string): string {
  const lines = message.split('\n')
  const cut = lines.findIndex((l) => /^LINE \d+:/.test(l))
  const kept = (cut >= 0 ? lines.slice(0, cut) : lines).join('\n').trim()
  return kept.length > 800 ? `${kept.slice(0, 800)}…` : kept
}

interface Session {
  conn: DuckDBConnection
  timedOut: () => boolean
}

/**
 * Runs `work` on the connection of the current request (inside `db.cancellable`) with the console's temporary views in place.
 * `readOnly` runs it in a read-only transaction (everything except saving a result, which has to write its table). With
 * `timeoutMs` the statement is interrupted after that long and the error says so. Everything is undone afterwards, also when
 * the request was replaced or cancelled meanwhile.
 */
async function withQuery<T>(checked: Checked, opts: { readOnly: boolean; timeoutMs?: number }, work: (s: Session) => Promise<T>): Promise<T> {
  const lease = currentLease()
  if (!lease) throw new Error('The console must run on a connection of its own')
  let timer: ReturnType<typeof setTimeout> | undefined
  let timedOut = false
  try {
    await lease.exec((c) => createViews(c, checked))
    if (opts.readOnly) await lease.exec((c) => c.run('START TRANSACTION READ ONLY'))
    if (opts.timeoutMs) {
      timer = setTimeout(() => {
        timedOut = true
        lease.conn?.interrupt()
      }, opts.timeoutMs)
    }
    return await lease.exec((c) => work({ conn: c, timedOut: () => timedOut }))
  } catch (e) {
    if (timedOut) throw new Error(`The query took longer than ${Math.round((opts.timeoutMs ?? 0) / 1000)} seconds and was stopped. Narrow it down with a WHERE or LIMIT.`)
    if (e instanceof SqlRejected) throw e
    const m = messageOf(e)
    // Superseded requests carry their own marker, which the window ignores: pass it on untouched.
    throw e instanceof Error && e.name === 'SupersededError' ? e : new Error(tidy(m))
  } finally {
    if (timer) clearTimeout(timer)
    // Undo on the connection itself: `exec` would refuse once the request has been replaced. The connection goes back to the pool clean.
    const c = lease.conn
    if (c) {
      await lease.drain()
      if (opts.readOnly) await c.run('ROLLBACK').catch(() => undefined) // fails harmlessly when no transaction was started
      await dropViews(c, checked)
    }
  }
}

/** Whole type names, so INTERVAL and INTEGER[] are not numbers. */
const NUMERIC_TYPE = /^(U?(TINY|SMALL|BIG|HUGE)?INT(EGER)?|FLOAT|DOUBLE|REAL|DECIMAL\(\d+,\s*\d+\))$/i

export function columnsOf(names: string[], types: string[]): SqlColumn[] {
  return names.map((name, i) => ({ name, type: types[i] ?? '', numeric: NUMERIC_TYPE.test((types[i] ?? '').toUpperCase()) }))
}

/** A JSON value from DuckDB as a cell. Numbers that DuckDB sends as text (BIGINT, DECIMAL ...) become numbers when no digit is lost. */
export function toCell(v: unknown, numeric: boolean): SqlCell {
  if (v === null || v === undefined) return null
  if (typeof v === 'number' || typeof v === 'boolean') return v
  if (typeof v === 'string') {
    // A number of up to 15 digits survives as a JS number exactly; longer ones (HUGEINT, wide DECIMAL) stay text so no digit is lost.
    if (numeric && /^-?\d+(\.\d+)?$/.test(v) && v.replace(/^-/, '').replace('.', '').replace(/^0+/, '').length <= 15) return Number(v)
    return v
  }
  return JSON.stringify(v) // a list, struct or map
}

/** Types that reach the window as they are; everything else (text, lists, structs, blobs ...) is read as text, which can be cut to length. */
const PLAIN_TYPE = /^(BOOLEAN|U?(TINY|SMALL|BIG|HUGE)?INT(EGER)?|FLOAT|DOUBLE|REAL|DECIMAL\(\d+,\s*\d+\)|DATE|TIMESTAMP(_S|_MS|_NS| WITH TIME ZONE)?|TIME( WITH TIME ZONE)?)$/i

/**
 * Streams the result of the query view in batches of cells, with the columns once known. Text is cut to `textChars` characters in
 * SQL, before it is handed to JavaScript: a single huge string (`repeat('x', 3000000000)`) would otherwise take the whole app down
 * (V8 cannot make a string that long). `limit` stops the query itself after that many rows.
 */
async function* rowsOf(s: Session, opts: { textChars: number; limit?: (columns: SqlColumn[]) => number }, onColumns: (c: SqlColumn[]) => void): AsyncGenerator<SqlCell[][]> {
  const described = (await s.conn.runAndReadAll(`DESCRIBE ${QUERY_REF}`)).getRowObjectsJson()
  const cols = columnsOf(
    described.map((r) => String(r.column_name)),
    described.map((r) => String(r.column_type))
  )
  onColumns(cols)
  const select = cols
    .map((c) => {
      const id = db.ident(c.name)
      if (PLAIN_TYPE.test(c.type)) return id
      return `left(${/^VARCHAR$/i.test(c.type) ? id : `CAST(${id} AS VARCHAR)`}, ${opts.textChars}) AS ${id}`
    })
    .join(', ')
  const limit = opts.limit ? ` LIMIT ${opts.limit(cols)}` : ''
  const result = await s.conn.stream(`SELECT ${select} FROM ${QUERY_REF}${limit}`)
  try {
    for await (const rows of result.yieldRowsJson()) yield rows.map((r) => r.map((v, i) => toCell(v, cols[i]?.numeric ?? false)))
  } finally {
    // A result that was not read to its end keeps the connection busy.
    result.closeSync()
  }
}

/** Runs a query for display: at most SQL_MAX_ROWS rows, and SQL_MAX_CELLS cells, whichever comes first. Call inside `db.cancellable`. */
export async function runSql(query: unknown, limits: { timeoutMs?: number } = {}): Promise<SqlResult> {
  const t0 = performance.now()
  const checked = await checkQuery(query)
  return withQuery(checked, { readOnly: true, timeoutMs: limits.timeoutMs ?? SQL_TIMEOUT_MS }, async (s) => {
    let columns: SqlColumn[] = []
    const rows: SqlCell[][] = []
    let cap = SQL_MAX_ROWS
    let truncated = false
    let cutCells = 0
    // One row more than is shown tells whether there are more.
    const gen = rowsOf(
      s,
      {
        textChars: SQL_MAX_CELL_CHARS + 1,
        limit: (c) => {
          cap = Math.max(1, Math.min(SQL_MAX_ROWS, Math.floor(SQL_MAX_CELLS / Math.max(1, c.length))))
          return cap + 1
        }
      },
      (c) => (columns = c)
    )
    try {
      for await (const batch of gen) {
        for (const r of batch) {
          if (rows.length >= cap) {
            truncated = true
            break
          }
          rows.push(
            r.map((v) => {
              if (typeof v === 'string' && v.length > SQL_MAX_CELL_CHARS) {
                cutCells++
                return `${v.slice(0, SQL_MAX_CELL_CHARS)}…`
              }
              return v
            })
          )
        }
        if (truncated) break
      }
    } finally {
      await gen.return(undefined)
    }
    return { columns, rows, truncated, cutCells, ms: Math.round(performance.now() - t0) }
  })
}

// ---------------------------------------------------------------------------
// Saving and exporting a result
// ---------------------------------------------------------------------------

/** Builds a dataset from a query. The same name and query give the dataset that is already loaded. Call inside `db.cancellable`. */
export async function saveSqlDataset(query: unknown, name: unknown): Promise<DatasetInfo> {
  const checked = await checkQuery(query)
  const title = sqlResultName(name)
  const path = sqlKey(title, checked.query)
  const existing = db.loadedDatasets().find((d) => d.path === path)
  if (existing) {
    const { table: _t, base: _b, profile: _p, ...info } = existing
    return info
  }
  // Writing the new table is the one thing that cannot happen in a read-only transaction; the query itself was checked above.
  return withQuery(checked, { readOnly: false, timeoutMs: SQL_TIMEOUT_MS * 10 }, () => db.materialize(`SELECT * FROM ${QUERY_REF}`, title, path, undefined, { query: checked.query }))
}

/** Saves a result as a dataset on a connection of its own. Also what rebuilds a saved result when a workspace opens (the datasets it reads are loaded by then). */
export function saveSql(query: unknown, name: unknown): Promise<DatasetInfo> {
  return db.cancellable(`sql-save:${randomBytes(4).toString('hex')}`, () => saveSqlDataset(query, name))
}

/** `exportSqlFile` on a connection of its own. */
export function exportSql(path: string, format: ExportFormat, query: unknown): Promise<ExportOutcome> {
  return db.cancellable(`sql-export:${randomBytes(4).toString('hex')}`, () => exportSqlFile(path, format, query))
}

const BOM = '﻿'

function csvText(v: SqlCell, numeric: boolean): string {
  if (v === null) return ''
  if (typeof v === 'number') return Number.isFinite(v) ? String(v) : ''
  if (typeof v === 'boolean') return v ? 'true' : 'false'
  // Only text can carry a spreadsheet formula; a negative number or a date is not one (see exportData.ts).
  const s = numeric ? v : neutralize(v)
  return s === '' || /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
}

function xlsxKind(type: string): 'number' | 'boolean' | 'date' | 'datetime' | 'text' {
  const t = type.toUpperCase()
  if (NUMERIC_TYPE.test(t)) return 'number'
  if (t === 'BOOLEAN') return 'boolean'
  if (t === 'DATE') return 'date'
  if (t === 'TIMESTAMP') return 'datetime'
  return 'text'
}

/** Writes every row of a query to `path` (streamed, so memory stays flat). Call inside `db.cancellable`. */
export async function exportSqlFile(path: string, format: ExportFormat, query: unknown, sheet = 'Result'): Promise<ExportOutcome> {
  const checked = await checkQuery(query)
  return withQuery(checked, { readOnly: true }, (s) =>
    atomic(path, format, async (tmp) => {
      let columns: SqlColumn[] = []
      // Text longer than this does not fit an Excel cell by far, and nothing sensible makes a single CSV field larger.
      const gen = rowsOf(s, { textChars: 10_000_000 }, (c) => (columns = c))
      try {
        if (format === 'csv') {
          let rows = 0
          await pipeline(
            (async function* () {
              let first = true
              for await (const batch of gen) {
                if (first) {
                  yield `${BOM}${columns.map((c) => csvText(c.name, false)).join(',')}\n`
                  first = false
                }
                rows += batch.length
                yield batch.map((r) => r.map((v, i) => csvText(v, columns[i]?.numeric ?? false)).join(',')).join('\n') + '\n'
              }
              if (first) yield `${BOM}${columns.map((c) => csvText(c.name, false)).join(',')}\n`
            })(),
            createWriteStream(tmp)
          )
          return { rows, notes: [] }
        }
        let pulled = 0
        const flat = (async function* (): AsyncGenerator<SqlCell[]> {
          for await (const batch of gen) {
            for (const r of batch) {
              pulled++
              yield r
            }
          }
        })()
        // Columns are known once the first batch is asked for; the writer needs them up front, so peek at the stream.
        const first = await flat.next()
        const rows = (async function* (): AsyncGenerator<SqlCell[]> {
          if (!first.done) yield first.value
          yield* flat
        })()
        const out = await writeXlsx(
          tmp,
          sheet,
          columns.map((c) => ({ label: c.name, kind: xlsxKind(c.type) })),
          rows,
          0,
          XLSX_MAX_ROWS
        )
        if (pulled > out.rows) {
          out.notes.unshift(`Excel holds ${XLSX_MAX_ROWS.toLocaleString('en-US')} rows per sheet, so only the first ${out.rows.toLocaleString('en-US')} rows were written. Export to CSV to get every row.`)
        }
        return out
      } finally {
        await gen.return(undefined)
      }
    })
  )
}
