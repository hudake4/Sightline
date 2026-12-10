// Database sources (#64): the pure parts, shared by the main process (connecting, reading, error messages), the renderer
// (the connection dialog, workspace state) and Node test scripts. No fs / net / electron / React.
//
// What a dataset from a database is: a SNAPSHOT. The table is read once into a DuckDB table, like any file. What the
// workspace remembers is where it came from (`DbOrigin`: the connection details without the password, and the table),
// never the rows and never a password. The password lives in the main process's memory for the session only
// (main/dbCredentials.ts); a workspace that is opened later asks for it again.

export type DbEngine = 'sqlite' | 'postgres'

/** How a PostgreSQL connection is encrypted. `verify` checks the server's certificate (the default), `no-verify` encrypts without checking it. */
export type SslMode = 'verify' | 'no-verify' | 'off'

export type SqliteConnection = { engine: 'sqlite'; path: string }
export type PostgresConnection = { engine: 'postgres'; host: string; port: number; database: string; user: string; ssl: SslMode }
/** Everything needed to connect except the password. This is what is saved in a workspace. */
export type DbConnection = SqliteConnection | PostgresConnection

/** A table or view. `schema` is set for PostgreSQL only (SQLite has no schemas for what Sightline reads). */
export interface DbTableRef {
  schema?: string
  table: string
}

/** Where a dataset came from: the connection (no password) and the table. Carried by `DatasetInfo.db`. */
export interface DbOrigin {
  connection: DbConnection
  table: DbTableRef
}

export interface DbTableInfo extends DbTableRef {
  kind: 'table' | 'view'
}

/** What the connection dialog gets back after connecting: the tables to choose from, or why it did not work. */
export type DbTablesResult = { ok: true; tables: DbTableInfo[] } | { ok: false; error: string }

export const DEFAULT_PG_PORT = 5432
export const SSL_MODES: SslMode[] = ['verify', 'no-verify', 'off']

/** The most a table may weigh once read out of the database (as text, before DuckDB stores it). Larger tables are refused. */
export const MAX_DB_BYTES = 1024 * 1024 * 1024

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)
const text = (v: unknown, max = 512): string | null => (typeof v === 'string' && v.trim().length > 0 && v.length <= max ? v.trim() : null)

// ---- Validation -------------------------------------------------------------------------------------------------------

export type Checked<T> = { ok: true; value: T } | { ok: false; error: string }

/**
 * Checks connection details that came from outside (the window, a workspace file) and returns them in canonical form:
 * only the known fields, so nothing else (a `password` somebody typed into a workspace by hand) can ride along.
 */
export function checkConnection(raw: unknown): Checked<DbConnection> {
  if (!isObject(raw)) return { ok: false, error: 'The connection details are missing.' }
  if (raw.engine === 'sqlite') {
    const path = typeof raw.path === 'string' && raw.path.trim() ? raw.path.trim() : null
    if (!path || path.length > 1024) return { ok: false, error: 'Choose the SQLite file to open.' }
    return { ok: true, value: { engine: 'sqlite', path } }
  }
  if (raw.engine === 'postgres') {
    const host = text(raw.host, 255)
    if (!host) return { ok: false, error: 'Enter the server name (for example localhost or db.example.com).' }
    if (/[\s/\\@?#]/.test(host)) return { ok: false, error: 'The server name must be a host name or address only, without a user name, path or spaces.' }
    const port = raw.port === undefined || raw.port === '' ? DEFAULT_PG_PORT : Number(raw.port)
    if (!Number.isInteger(port) || port < 1 || port > 65535) return { ok: false, error: 'The port must be a number from 1 to 65535 (PostgreSQL usually uses 5432).' }
    const database = text(raw.database, 255)
    if (!database) return { ok: false, error: 'Enter the name of the database.' }
    const user = text(raw.user, 255)
    if (!user) return { ok: false, error: 'Enter the user name.' }
    const ssl = SSL_MODES.includes(raw.ssl as SslMode) ? (raw.ssl as SslMode) : 'verify'
    return { ok: true, value: { engine: 'postgres', host, port, database, user, ssl } }
  }
  return { ok: false, error: 'Choose a database type.' }
}

export function checkTable(raw: unknown): Checked<DbTableRef> {
  if (!isObject(raw)) return { ok: false, error: 'Choose a table.' }
  const table = text(raw.table, 255)
  if (!table) return { ok: false, error: 'Choose a table.' }
  const schema = raw.schema === undefined ? undefined : text(raw.schema, 255)
  if (schema === null) return { ok: false, error: 'The schema name is not valid.' }
  return { ok: true, value: { ...(schema ? { schema } : {}), table } }
}

// ---- Identity ---------------------------------------------------------------------------------------------------------

const enc = encodeURIComponent

/**
 * What a connection is called, without its password and without the table. It is the key of the session's remembered
 * password (main/dbCredentials.ts) and the front of a dataset's `path`. The user name is part of it: two users on one server
 * have different passwords.
 */
export function connectionKey(c: DbConnection): string {
  return c.engine === 'sqlite' ? `sqlite://${c.path}` : `postgres://${enc(c.user)}@${enc(c.host.toLowerCase())}:${c.port}/${enc(c.database)}`
}

const tablePart = (t: DbTableRef): string => (t.schema ? `${enc(t.schema)}/${enc(t.table)}` : enc(t.table))

/**
 * The `path` of a dataset read from a database: `postgres://user@host:5432/db#public/orders`, `sqlite://C:\data\shop.db#orders`.
 * It is a name, not an address Sightline could open, and it never holds a password. Pins, shared filters and the workspace
 * follow the dataset by it, the way they follow a file path.
 */
export function dbRef(c: DbConnection, t: DbTableRef): string {
  return `${connectionKey(c)}#${tablePart(t)}`
}

export const isDbRef = (path: string): boolean => /^(sqlite|postgres):\/\//.test(path)

/** `orders` for a table in the default schema, `sales.orders` for another one. */
export function tableName(t: DbTableRef): string {
  return t.schema && t.schema !== 'public' ? `${t.schema}.${t.table}` : t.table
}

/** The table a reference names, for labels (a pin on a dataset that is not open): `orders`, `sales.orders`. */
export function dbRefLabel(ref: string): string {
  const hash = ref.lastIndexOf('#')
  const parts = (hash < 0 ? ref : ref.slice(hash + 1)).split('/').map((p) => {
    try {
      return decodeURIComponent(p)
    } catch {
      return p
    }
  })
  return parts.length > 1 ? tableName({ schema: parts[0], table: parts.slice(1).join('/') }) : (parts[0] ?? ref)
}

/**
 * The origin a reference names, for a pin whose dataset is not open (the workspace then keeps a bare source for it). A reference
 * does not carry the encryption setting, so a PostgreSQL one gets the default (`verify`); null when it is not a reference.
 */
export function parseDbRef(ref: string): DbOrigin | null {
  const hash = ref.lastIndexOf('#')
  if (hash < 0) return null
  const head = ref.slice(0, hash)
  const parts = ref
    .slice(hash + 1)
    .split('/')
    .map((p) => {
      try {
        return decodeURIComponent(p)
      } catch {
        return p
      }
    })
  const table = checkTable(parts.length > 1 ? { schema: parts[0], table: parts.slice(1).join('/') } : { table: parts[0] })
  if (!table.ok) return null
  if (head.startsWith('sqlite://')) {
    const c = checkConnection({ engine: 'sqlite', path: head.slice('sqlite://'.length) })
    return c.ok ? { connection: c.value, table: table.value } : null
  }
  const m = /^postgres:\/\/([^@/]+)@([^:/]+):(\d+)\/(.+)$/.exec(head)
  if (!m) return null
  const dec = (s: string): string => {
    try {
      return decodeURIComponent(s)
    } catch {
      return s
    }
  }
  const c = checkConnection({ engine: 'postgres', user: dec(m[1]), host: dec(m[2]), port: Number(m[3]), database: dec(m[4]) })
  return c.ok ? { connection: c.value, table: table.value } : null
}

/** One line for the sidebar and messages: `orders (shop on db.example.com)`. */
export function describeConnection(c: DbConnection): string {
  return c.engine === 'sqlite' ? c.path.split(/[\\/]/).pop() || c.path : `${c.database} on ${c.host}`
}

/** Whether connecting needs a password at all. */
export const needsPassword = (c: DbConnection): boolean => c.engine === 'postgres'

// ---- The workspace form -----------------------------------------------------------------------------------------------

/** The dataset source a workspace stores: `{ kind: 'db', engine, …connection, schema?, table }`. No password, ever. */
export type DbSourceFields = { kind: 'db' } & Record<string, unknown>

export function dbSourceOf(o: DbOrigin): DbSourceFields {
  const { connection: c, table: t } = o
  return {
    kind: 'db',
    ...(c.engine === 'sqlite' ? { engine: 'sqlite', path: c.path } : { engine: 'postgres', host: c.host, port: c.port, database: c.database, user: c.user, ssl: c.ssl }),
    ...(t.schema ? { schema: t.schema } : {}),
    table: t.table
  }
}

/** The origin a workspace source describes, or null when it is not a well-formed database source. */
export function dbOriginOf(source: Record<string, unknown>): DbOrigin | null {
  if (source.kind !== 'db') return null
  const c = checkConnection(source)
  const t = checkTable(source)
  return c.ok && t.ok ? { connection: c.value, table: t.value } : null
}

/** Field names that must never be written next to a database source, whatever put them there. */
const SECRET_KEY = /pass|pwd|secret|token|credential|api[-_]?key/i

/**
 * A database source without anything that looks like a secret. A workspace written by hand (or by another tool) may carry a
 * `password`; Sightline neither uses nor keeps it. Returns `removed` so the caller can say so.
 */
export function withoutSecrets<T extends Record<string, unknown>>(source: T): { source: T; removed: string[] } {
  const removed = Object.keys(source).filter((k) => SECRET_KEY.test(k))
  if (removed.length === 0) return { source, removed }
  return { source: Object.fromEntries(Object.entries(source).filter(([k]) => !removed.includes(k))) as T, removed }
}

// ---- Column types -----------------------------------------------------------------------------------------------------

/** The DuckDB types a database column is read as. Everything else is read as text. */
export type DuckType = 'BIGINT' | 'INTEGER' | 'SMALLINT' | 'DOUBLE' | 'BOOLEAN' | 'DATE' | 'TIMESTAMP' | 'VARCHAR'

export interface DbColumn {
  name: string
  type: DuckType
}

/** PostgreSQL type OIDs (pg_type) that Sightline reads as something other than text. */
const PG_TYPES: Record<number, DuckType> = {
  16: 'BOOLEAN',
  20: 'BIGINT', // int8
  21: 'SMALLINT', // int2
  23: 'INTEGER', // int4
  26: 'BIGINT', // oid
  700: 'DOUBLE', // float4
  701: 'DOUBLE', // float8
  1700: 'DOUBLE', // numeric: analysis does not need exact decimals, and `numeric` without a scale has no fixed size
  1082: 'DATE',
  1114: 'TIMESTAMP', // timestamp
  1184: 'TIMESTAMP' // timestamptz: read as UTC (see `pgSelectList`)
}

export const PG_TIMESTAMPTZ = 1184
export const PG_BOOLEAN = 16

export const pgColumnType = (oid: number): DuckType => PG_TYPES[oid] ?? 'VARCHAR'

/**
 * The type of a SQLite column. SQLite lets any column hold any kind of value, so the declared type alone is not trusted: the
 * kinds of value actually found in the column (`typeof`, e.g. ['integer', 'null']) decide, and the declared type only tells a
 * text column that holds dates from one that holds words.
 */
export function sqliteColumnType(declared: string, observed: string[]): DuckType {
  const kinds = new Set(observed.filter((k) => k !== 'null' && k !== ''))
  if (kinds.size === 0) return 'VARCHAR'
  if ([...kinds].every((k) => k === 'integer')) return 'BIGINT'
  if ([...kinds].every((k) => k === 'integer' || k === 'real')) return 'DOUBLE'
  if (kinds.size === 1 && kinds.has('text')) {
    const d = declared.toUpperCase()
    if (/^DATE$/.test(d.trim())) return 'DATE'
    if (/^(DATETIME|TIMESTAMP)/.test(d.trim())) return 'TIMESTAMP'
  }
  return 'VARCHAR'
}

// ---- Rows as CSV ------------------------------------------------------------------------------------------------------
//
// A table is written to a temporary CSV file with every value as text and imported with the types above (db.importFile). Text
// keeps every driver's quirks (JavaScript's dates and big numbers) out of the way, and DuckDB parses the dates and numbers.

/** Written for NULL. Unquoted and made of control characters, so no real value is ever mistaken for it. */
export const NULL_TOKEN = '\u0001NULL\u0001'

/** One CSV field: text is always quoted (an empty string stays an empty string), NULL is the token. */
export const csvField = (value: string | null): string => (value === null ? NULL_TOKEN : `"${value.replace(/"/g, '""')}"`)

export const csvRow = (values: (string | null)[]): string => `${values.map(csvField).join(',')}\n`

// ---- Error messages ---------------------------------------------------------------------------------------------------

/** A problem with the database, worded for the user. The message never contains the password. */
export class DatabaseError extends Error {
  /** Set when the only thing missing is the password: the window asks for it. */
  readonly needsPassword: boolean
  /**
   * Set when the database itself could not be reached or opened (offline, wrong password, file missing), as opposed to a problem
   * with one table. Opening a workspace uses it to try a connection that is down once, not once per table.
   */
  readonly connection: boolean
  constructor(message: string, options: { needsPassword?: boolean; connection?: boolean } = {}) {
    super(message)
    this.name = 'DatabaseError'
    this.needsPassword = options.needsPassword === true
    this.connection = options.connection === true || options.needsPassword === true
  }
}

const firstLine = (s: string): string => s.split('\n')[0].trim()

/** `host:port`, for messages. */
const where = (c: PostgresConnection): string => `${c.host}:${c.port}`

/**
 * A readable sentence for whatever went wrong while connecting or reading: the reason in plain words, and what to try. Works
 * from the error's `code` (PostgreSQL SQLSTATE, Node's network codes) first and its message second. `password` is removed from
 * any text that is passed on as it is.
 */
export function describeDbError(e: unknown, c: DbConnection, password?: string): string {
  if (e instanceof DatabaseError) return e.message
  const err = (e ?? {}) as { code?: unknown; message?: unknown; cause?: { code?: unknown; message?: unknown } }
  const code = String(err.code ?? err.cause?.code ?? '')
  let raw = firstLine(typeof err.message === 'string' ? err.message : String(e))
  if (password && password.length >= 3) raw = raw.split(password).join('•••')
  if (raw.length > 300) raw = `${raw.slice(0, 300)}…`

  if (c.engine === 'sqlite') {
    const file = c.path.split(/[\\/]/).pop() || c.path
    if (code === 'ENOENT' || /no such file/i.test(raw)) return `The file ${file} was not found at ${c.path}.`
    if (code === 'EACCES' || code === 'EPERM') return `Sightline is not allowed to read ${file}.`
    if (/not a database|malformed|encrypted/i.test(raw)) return `${file} is not a SQLite database (or it is encrypted or damaged).`
    if (/unable to open/i.test(raw)) return `${file} could not be opened. Check that the file exists and is not in use by a program that locks it.`
    if (/locked|busy/i.test(raw)) return `${file} is locked by another program. Close it there, or open a copy of the file.`
    const missing = /no such table: (.+)/i.exec(raw)
    if (missing) return `The table "${missing[1]}" is not in ${file} any more.`
    return `Could not read ${file}: ${raw}`
  }

  const at = where(c)
  // PostgreSQL's own answers (SQLSTATE).
  if (code === '28P01') return `The server at ${at} rejected the password for user "${c.user}".`
  if (code === '28000') return `The server at ${at} does not allow "${c.user}" to connect to "${c.database}" from this computer. Ask the administrator to allow it (pg_hba.conf), or check the user name.`
  if (code === '3D000') return `The server at ${at} has no database named "${c.database}".`
  if (code === '42P01') return 'The table is not in the database any more.'
  if (code === '42501') return `User "${c.user}" is not allowed to read that table.`
  if (code === '57P03') return `The server at ${at} is starting up. Try again in a moment.`
  if (code === '53300') return `The server at ${at} has no free connections. Try again in a moment.`
  if (code === '57014') return 'The server cancelled the query because it took too long.'
  // The network.
  if (code === 'ENOTFOUND' || code === 'EAI_AGAIN') return `Could not find a server named "${c.host}". Check the spelling and your network connection.`
  if (code === 'ECONNREFUSED') return `Nothing is listening at ${at}. Check that the server is running and that the port is right.`
  if (code === 'ETIMEDOUT' || /timeout|timed out/i.test(raw)) return `The server at ${at} did not answer in time. Check the address, your network connection or VPN, and any firewall.`
  if (code === 'EHOSTUNREACH' || code === 'ENETUNREACH') return `${c.host} cannot be reached from this computer. Check your network connection or VPN.`
  if (code === 'ECONNRESET' || code === 'EPIPE' || /terminated|connection (closed|ended)/i.test(raw)) return `The connection to ${at} was closed unexpectedly.`
  // Encryption.
  if (/does not support SSL/i.test(raw)) return `The server at ${at} does not use encryption. Choose "Not encrypted" only if you trust the network between you and the server.`
  if (/CERT|SELF.SIGNED|ALTNAME|ISSUER|UNABLE_TO_(VERIFY|GET)|certificate|hostname\/IP/i.test(`${code} ${raw}`)) {
    return `The server's certificate could not be verified. If you trust this server, choose "Encrypted, do not check the certificate".`
  }
  if (/SSL|TLS|EPROTO|wrong version number/i.test(`${code} ${raw}`)) return `Could not make an encrypted connection to ${at}. Try another encryption setting.`
  if (/password authentication failed/i.test(raw)) return `The server at ${at} rejected the password for user "${c.user}".`
  if (/password.*(required|must be)|no password supplied|SASL/i.test(raw)) return `The server at ${at} needs a password for user "${c.user}".`
  return `Could not read from ${at}: ${raw}`
}
