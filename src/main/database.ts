// Reading from databases (#64): the connection, the list of tables, and one table written out as a typed CSV.
//
// Why drivers in Node and not DuckDB's own scanners (sqlite / postgres / mysql): those are extensions DuckDB downloads at
// run time, and Sightline turns extension loading off on purpose (db.ts: the SQL console relies on it; a packaged app cannot
// count on a download either). Here the main process reads the rows (node:sqlite, pg), writes them as a CSV with every value as
// text, and the one import pipeline (db.importFile with `typed`) loads that file with the column types decided below. So a table
// from a database is a dataset like any other, with the same progress, Cancel and Refresh.
//
// Read-only, always: SQLite is opened read-only and PostgreSQL reads inside `BEGIN READ ONLY`. Sightline cannot change a
// user's database.
//
// This module has no Electron imports so Node test scripts can run it (the window-facing part is databaseIpc.ts).
import { open, stat } from 'node:fs/promises'
import { DatabaseSync } from 'node:sqlite'
import pg from 'pg'
import Cursor from 'pg-cursor'
import {
  csvRow,
  DatabaseError,
  describeDbError,
  MAX_DB_BYTES,
  PG_BOOLEAN,
  PG_TIMESTAMPTZ,
  pgColumnType,
  sqliteColumnType,
  type DbColumn,
  type DbConnection,
  type DbTableInfo,
  type DbTableRef,
  type PostgresConnection,
  type SqliteConnection,
  type SslMode
} from '../shared/database.ts'
import { ImportCanceledError } from '../shared/import.ts'
import { formatBytes } from '../shared/importUrl.ts'

/** How long a connection may take to be made, and how many rows are read before the file is written and the event loop gets a turn. */
export const CONNECT_TIMEOUT_MS = 15_000
const BATCH_ROWS = 2000
const PROGRESS_EVERY_MS = 120

export interface ReadOptions {
  signal?: AbortSignal
  onProgress?: (p: { rows: number; bytes: number }) => void
  /** Tests only: the shipped code never passes a limit other than MAX_DB_BYTES. */
  maxBytes?: number
}

export interface TableFile {
  columns: DbColumn[]
  rows: number
  bytes: number
}

const quote = (name: string): string => `"${name.replace(/"/g, '""')}"`
const qualified = (t: DbTableRef): string => (t.schema ? `${quote(t.schema)}.${quote(t.table)}` : quote(t.table))
const yieldToEventLoop = (): Promise<void> => new Promise((resolve) => setImmediate(resolve))
const tooLarge = (limit: number): DatabaseError => new DatabaseError(`The table is too large to load: more than ${formatBytes(limit)} of data. Load a smaller table or view.`)

/** Writes batches of rows to a CSV file, keeps count, and enforces the size limit. */
async function csvWriter(file: string, limit: number, opts: ReadOptions): Promise<{ add(rows: (string | null)[][]): Promise<void>; finish(): Promise<{ rows: number; bytes: number }>; abort(): Promise<void> }> {
  const handle = await open(file, 'w')
  let rows = 0
  let bytes = 0
  let last = 0
  return {
    async add(batch) {
      if (batch.length === 0) return
      const text = batch.map(csvRow).join('')
      bytes += Buffer.byteLength(text)
      rows += batch.length
      if (bytes > limit) throw tooLarge(limit)
      await handle.write(text)
      const now = performance.now()
      if (opts.onProgress && now - last >= PROGRESS_EVERY_MS) {
        last = now
        opts.onProgress({ rows, bytes })
      }
    },
    async finish() {
      await handle.close()
      opts.onProgress?.({ rows, bytes })
      return { rows, bytes }
    },
    abort: () => handle.close().catch(() => undefined)
  }
}

// ---- PostgreSQL -------------------------------------------------------------------------------------------------------

// Every value comes back as the server's own text: no JavaScript dates, no lossy numbers. DuckDB parses them (db.importFile).
const RAW_TEXT = { getTypeParser: () => (value: string) => value } as unknown as pg.CustomTypesConfig

const sslOption = (mode: SslMode): false | { rejectUnauthorized: boolean } => (mode === 'off' ? false : { rejectUnauthorized: mode === 'verify' })

/**
 * Connects, runs `work` inside a read-only transaction and always disconnects. A failure is turned into a DatabaseError with a
 * readable message (never containing the password); an aborted `signal` ends the connection and gives ImportCanceledError.
 */
async function withPostgres<T>(c: PostgresConnection, password: string, signal: AbortSignal | undefined, work: (client: pg.Client) => Promise<T>): Promise<T> {
  if (signal?.aborted) throw new ImportCanceledError()
  const client = new pg.Client({
    host: c.host,
    port: c.port,
    database: c.database,
    user: c.user,
    password,
    ssl: sslOption(c.ssl),
    connectionTimeoutMillis: CONNECT_TIMEOUT_MS,
    application_name: 'Sightline',
    types: RAW_TEXT
  })
  client.on('error', () => undefined) // a connection that drops after we are done must not become an uncaught error
  const onAbort = (): void => void client.end().catch(() => undefined)
  signal?.addEventListener('abort', onAbort, { once: true })
  let connected = false
  try {
    await client.connect()
    await client.query('BEGIN READ ONLY')
    connected = true
    return await work(client)
  } catch (e) {
    if (signal?.aborted) throw new ImportCanceledError()
    if (e instanceof DatabaseError || e instanceof ImportCanceledError) throw e
    throw new DatabaseError(describeDbError(e, c, password), { connection: !connected })
  } finally {
    signal?.removeEventListener('abort', onAbort)
    await client.end().catch(() => undefined)
  }
}

async function postgresTables(c: PostgresConnection, password: string, signal?: AbortSignal): Promise<DbTableInfo[]> {
  return withPostgres(c, password, signal, async (client) => {
    const res = await client.query<[string, string, string]>({
      text: `SELECT table_schema, table_name, table_type FROM information_schema.tables
             WHERE table_schema NOT IN ('pg_catalog', 'information_schema') AND table_schema NOT LIKE 'pg\\_toast%' AND table_schema NOT LIKE 'pg\\_temp%'
             UNION ALL SELECT schemaname, matviewname, 'VIEW' FROM pg_matviews
             ORDER BY 1, 2`,
      rowMode: 'array'
    })
    return res.rows.map(([schema, table, type]): DbTableInfo => ({ schema, table, kind: type === 'VIEW' ? 'view' : 'table' }))
  })
}

async function postgresToCsv(c: PostgresConnection, password: string, t: DbTableRef, file: string, opts: ReadOptions): Promise<TableFile> {
  const limit = opts.maxBytes ?? MAX_DB_BYTES
  return withPostgres(c, password, opts.signal, async (client) => {
    // The columns first (no rows): their types decide how DuckDB reads the text.
    const probe = await client.query({ text: `SELECT * FROM ${qualified(t)} LIMIT 0`, rowMode: 'array' })
    if (probe.fields.length === 0) throw new DatabaseError('The table has no columns.')
    const columns: DbColumn[] = probe.fields.map((f) => ({ name: f.name, type: pgColumnType(f.dataTypeID) }))
    // A timestamp with a time zone is read as the UTC wall clock: one comparable instant, no zone arithmetic in DuckDB.
    const select = probe.fields.map((f) => (f.dataTypeID === PG_TIMESTAMPTZ ? `(${quote(f.name)} AT TIME ZONE 'UTC') AS ${quote(f.name)}` : quote(f.name))).join(', ')
    const booleans = probe.fields.flatMap((f, i) => (f.dataTypeID === PG_BOOLEAN ? [i] : []))
    const out = await csvWriter(file, limit, opts)
    const cursor = client.query(new Cursor<(string | null)[]>(`SELECT ${select} FROM ${qualified(t)}`, undefined, { rowMode: 'array', types: RAW_TEXT }))
    try {
      for (;;) {
        if (opts.signal?.aborted) throw new ImportCanceledError()
        const rows = await cursor.read(BATCH_ROWS)
        if (rows.length === 0) break
        // The server spells booleans t / f.
        if (booleans.length > 0) for (const row of rows) for (const i of booleans) if (row[i] !== null) row[i] = row[i] === 't' ? 'true' : 'false'
        await out.add(rows)
      }
      return { columns, ...(await out.finish()) }
    } catch (e) {
      await out.abort()
      throw e
    }
    // No `cursor.close()`: ending the connection (withPostgres) discards the cursor, and after a cancel the connection is already
    // going away, so waiting for the server to answer a close would wait forever.
  })
}

// ---- SQLite -----------------------------------------------------------------------------------------------------------

async function withSqlite<T>(c: SqliteConnection, work: (db: DatabaseSync) => Promise<T>): Promise<T> {
  let db: DatabaseSync | undefined
  try {
    if (!(await stat(c.path)).isFile()) throw Object.assign(new Error('not a file'), { code: 'ENOENT' })
    db = new DatabaseSync(c.path, { readOnly: true })
    return await work(db)
  } catch (e) {
    if (e instanceof DatabaseError || e instanceof ImportCanceledError) throw e
    throw new DatabaseError(describeDbError(e, c), { connection: db === undefined })
  } finally {
    try {
      db?.close()
    } catch {
      // Already closed.
    }
  }
}

async function sqliteTables(c: SqliteConnection): Promise<DbTableInfo[]> {
  return withSqlite(c, async (db) => {
    const rows = db.prepare(`SELECT name, type FROM sqlite_master WHERE type IN ('table', 'view') AND name NOT LIKE 'sqlite\\_%' ESCAPE '\\' ORDER BY name`).all() as { name: string; type: string }[]
    return rows.map((r) => ({ table: r.name, kind: r.type === 'view' ? 'view' : 'table' }))
  })
}

function sqliteText(v: unknown): string | null {
  if (v === null || v === undefined) return null
  if (typeof v === 'string') return v
  if (v instanceof Uint8Array) return `\\x${Buffer.from(v).toString('hex')}`
  return String(v) // bigint and number
}

async function sqliteToCsv(c: SqliteConnection, t: DbTableRef, file: string, opts: ReadOptions): Promise<TableFile> {
  const limit = opts.maxBytes ?? MAX_DB_BYTES
  return withSqlite(c, async (db) => {
    const info = db.prepare(`PRAGMA table_info(${quote(t.table)})`).all() as { name: string; type: string }[]
    if (info.length === 0) throw new DatabaseError(`The table "${t.table}" is not in ${c.path.split(/[\\/]/).pop() ?? c.path} any more.`)
    // SQLite lets a column hold any kind of value, so look at what is actually in each one (a single pass over the table).
    const kinds = db
      .prepare(`SELECT ${info.map((col, i) => `group_concat(DISTINCT typeof(${quote(col.name)})) AS k${i}`).join(', ')} FROM ${quote(t.table)}`)
      .get() as Record<string, string | null>
    const columns: DbColumn[] = info.map((col, i) => ({ name: col.name, type: sqliteColumnType(col.type ?? '', String(kinds[`k${i}`] ?? '').split(',')) }))
    const read = db.prepare(`SELECT ${info.map((col, i) => `${quote(col.name)} AS c${i}`).join(', ')} FROM ${quote(t.table)}`)
    read.setReadBigInts(true) // 64-bit integers stay exact
    const out = await csvWriter(file, limit, opts)
    try {
      db.exec('BEGIN') // one consistent snapshot, even if another program writes meanwhile
      let batch: (string | null)[][] = []
      for (const row of read.iterate() as Iterable<Record<string, unknown>>) {
        batch.push(columns.map((_, i) => sqliteText(row[`c${i}`])))
        if (batch.length >= BATCH_ROWS) {
          await out.add(batch)
          batch = []
          if (opts.signal?.aborted) throw new ImportCanceledError()
          await yieldToEventLoop() // a large table must not freeze the window
        }
      }
      await out.add(batch)
      return { columns, ...(await out.finish()) }
    } catch (e) {
      await out.abort()
      throw e
    }
  })
}

// ---- The two engines behind one door ----------------------------------------------------------------------------------

/** The tables and views of a database. Rejects with DatabaseError (readable) or ImportCanceledError. */
export async function listTables(c: DbConnection, password: string | undefined, signal?: AbortSignal): Promise<DbTableInfo[]> {
  if (c.engine === 'sqlite') return sqliteTables(c)
  return postgresTables(c, requirePassword(c, password), signal)
}

/** Writes one table to `file` as a CSV that `db.importFile(file, …, { typed: columns })` reads. */
export async function readTableToCsv(c: DbConnection, password: string | undefined, t: DbTableRef, file: string, opts: ReadOptions = {}): Promise<TableFile> {
  if (opts.signal?.aborted) throw new ImportCanceledError()
  if (c.engine === 'sqlite') return sqliteToCsv(c, t, file, opts)
  return postgresToCsv(c, requirePassword(c, password), t, file, opts)
}

function requirePassword(c: PostgresConnection, password: string | undefined): string {
  if (password === undefined) throw new DatabaseError(`Enter the password for "${c.user}" on ${c.host} to connect.`, { needsPassword: true })
  return password
}
