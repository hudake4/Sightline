import { describe, expect, it } from 'vitest'
import {
  checkConnection,
  checkTable,
  connectionKey,
  csvField,
  csvRow,
  DatabaseError,
  dbOriginOf,
  dbRef,
  dbRefLabel,
  dbSourceOf,
  describeDbError,
  isDbRef,
  NULL_TOKEN,
  parseDbRef,
  pgColumnType,
  sqliteColumnType,
  tableName,
  withoutSecrets,
  type PostgresConnection
} from './database.ts'
import { canRefresh, refreshSource, summarizeRefresh } from './refresh.ts'
import { isDbSource, parseWorkspace, serializeWorkspace, validateWorkspace, type Workspace } from './workspace.ts'

const pg: PostgresConnection = { engine: 'postgres', host: 'DB.Example.com', port: 5432, database: 'shop', user: 'ana', ssl: 'verify' }

describe('checkConnection', () => {
  it('accepts a PostgreSQL connection and fills in the port and encryption', () => {
    expect(checkConnection({ engine: 'postgres', host: ' db.example.com ', database: 'shop', user: 'ana' })).toEqual({
      ok: true,
      value: { engine: 'postgres', host: 'db.example.com', port: 5432, database: 'shop', user: 'ana', ssl: 'verify' }
    })
  })

  it('keeps only the known fields, so a password cannot ride along', () => {
    const r = checkConnection({ ...pg, password: 'hunter2', token: 'x' })
    expect(r.ok && JSON.stringify(r.value)).not.toMatch(/hunter2|token/)
  })

  it('names what is wrong in plain words', () => {
    const say = (raw: unknown): string => {
      const r = checkConnection(raw)
      return r.ok ? '' : r.error
    }
    expect(say(null)).toMatch(/missing/)
    expect(say({ engine: 'mysql' })).toMatch(/Choose a database type/)
    expect(say({ engine: 'sqlite', path: '  ' })).toMatch(/Choose the SQLite file/)
    expect(say({ ...pg, host: '' })).toMatch(/server name/)
    expect(say({ ...pg, host: 'ana@db.example.com' })).toMatch(/host name or address only/)
    expect(say({ ...pg, host: 'db example' })).toMatch(/host name or address only/)
    expect(say({ ...pg, port: 0 })).toMatch(/port/)
    expect(say({ ...pg, port: 70000 })).toMatch(/port/)
    expect(say({ ...pg, port: 'abc' })).toMatch(/port/)
    expect(say({ ...pg, database: '' })).toMatch(/name of the database/)
    expect(say({ ...pg, user: '' })).toMatch(/user name/)
  })

  it('falls back to a verified connection for an unknown encryption setting', () => {
    const r = checkConnection({ ...pg, ssl: 'whatever' })
    expect(r.ok && (r.value as PostgresConnection).ssl).toBe('verify')
  })
})

describe('checkTable', () => {
  it('accepts a table with and without a schema, and nothing else', () => {
    expect(checkTable({ table: 'orders' })).toEqual({ ok: true, value: { table: 'orders' } })
    expect(checkTable({ schema: 'sales', table: 'orders' })).toEqual({ ok: true, value: { schema: 'sales', table: 'orders' } })
    expect(checkTable({ table: '' }).ok).toBe(false)
    expect(checkTable({ schema: 5, table: 'x' }).ok).toBe(false)
    expect(checkTable('orders').ok).toBe(false)
  })
})

describe('references', () => {
  it('never contain a password and tell users on one server apart', () => {
    const ref = dbRef(pg, { schema: 'sales', table: 'orders' })
    expect(ref).toBe('postgres://ana@db.example.com:5432/shop#sales/orders')
    expect(connectionKey(pg)).not.toBe(connectionKey({ ...pg, user: 'bob' }))
    expect(isDbRef(ref)).toBe(true)
    expect(isDbRef('C:\\data\\a.csv')).toBe(false)
    expect(isDbRef('https://example.com/a.csv')).toBe(false)
  })

  it('treat the host name case-insensitively and encode odd characters', () => {
    expect(connectionKey(pg)).toBe(connectionKey({ ...pg, host: 'db.example.com' }))
    expect(dbRef({ engine: 'sqlite', path: 'C:\\my data\\shop.db' }, { table: 'a/b#c' })).toBe('sqlite://C:\\my data\\shop.db#a%2Fb%23c')
  })

  it('round-trip through parseDbRef', () => {
    const t = { schema: 'sales', table: 'order items' }
    expect(parseDbRef(dbRef(pg, t))).toEqual({ connection: { ...pg, host: 'db.example.com' }, table: t })
    const lite = { engine: 'sqlite' as const, path: 'C:\\data\\shop.db' }
    expect(parseDbRef(dbRef(lite, { table: 'orders' }))).toEqual({ connection: lite, table: { table: 'orders' } })
    expect(parseDbRef('https://example.com')).toBeNull()
    expect(parseDbRef('postgres://nonsense#x')).toBeNull()
  })

  it('give a label with the table name, schema only when it is not the default one', () => {
    expect(tableName({ schema: 'public', table: 'orders' })).toBe('orders')
    expect(tableName({ schema: 'sales', table: 'orders' })).toBe('sales.orders')
    expect(tableName({ table: 'orders' })).toBe('orders')
    expect(dbRefLabel(dbRef(pg, { schema: 'public', table: 'orders' }))).toBe('orders')
    expect(dbRefLabel(dbRef(pg, { schema: 'sales', table: 'orders' }))).toBe('sales.orders')
    expect(dbRefLabel(dbRef({ engine: 'sqlite', path: 'x.db' }, { table: 'a b' }))).toBe('a b')
  })
})

describe('the workspace form of a source', () => {
  const origin = { connection: pg, table: { schema: 'sales', table: 'orders' } }

  it('holds the connection details and the table, and round-trips', () => {
    const source = dbSourceOf(origin)
    expect(source).toEqual({ kind: 'db', engine: 'postgres', host: 'DB.Example.com', port: 5432, database: 'shop', user: 'ana', ssl: 'verify', schema: 'sales', table: 'orders' })
    expect(dbOriginOf(source)).toEqual({ connection: { ...pg, host: 'DB.Example.com' }, table: { schema: 'sales', table: 'orders' } })
    expect(dbOriginOf(dbSourceOf({ connection: { engine: 'sqlite', path: 'x.db' }, table: { table: 't' } }))).not.toBeNull()
  })

  it('is not a database source when the connection or the table is missing', () => {
    expect(dbOriginOf({ kind: 'db', engine: 'postgres', host: 'h' })).toBeNull()
    expect(dbOriginOf({ kind: 'db', engine: 'sqlite', path: 'x.db' })).toBeNull() // no table
    expect(dbOriginOf({ kind: 'file', path: 'x.db' })).toBeNull()
    expect(isDbSource({ kind: 'db', engine: 'sqlite', path: 'x.db', table: 't' })).toBe(true)
    expect(isDbSource({ kind: 'db' })).toBe(false)
  })

  it('drops anything that looks like a secret', () => {
    const { source, removed } = withoutSecrets({ kind: 'db', host: 'h', password: 'p', dbPassword: 'p', pwd: 'p', apiKey: 'k', access_token: 't', secret: 's', credentials: 'c', user: 'u' })
    expect(source).toEqual({ kind: 'db', host: 'h', user: 'u' })
    expect(removed.sort()).toEqual(['access_token', 'apiKey', 'credentials', 'dbPassword', 'password', 'pwd', 'secret'])
  })
})

describe('a workspace never contains a password', () => {
  const ws = (source: Record<string, unknown>): Workspace => ({
    format: 'sightline-workspace',
    version: 1,
    datasets: [{ id: 'd1', source: { ...dbSourceOf({ connection: pg, table: { table: 'orders' } }), ...source } }],
    pins: []
  })

  it('is not written, whatever the app state holds', () => {
    const text = serializeWorkspace(ws({ password: 'hunter2', dbPassword: 'hunter2' }))
    expect(text).not.toContain('hunter2')
    expect(text).not.toMatch(/password/i)
    expect(JSON.parse(text).datasets[0].source).toMatchObject({ kind: 'db', host: 'DB.Example.com', user: 'ana', table: 'orders' })
  })

  it('is not read back from a file that has one, and the user is told', () => {
    const { workspace, warnings } = parseWorkspace(JSON.stringify(ws({ password: 'hunter2' })))
    expect(JSON.stringify(workspace)).not.toContain('hunter2')
    expect(warnings.join(' ')).toMatch(/"password".*never keeps a password/)
  })

  it('skips a database dataset without a table, with a reason', () => {
    const { workspace, warnings } = validateWorkspace({ format: 'sightline-workspace', version: 1, datasets: [{ id: 'd1', source: { kind: 'db', engine: 'sqlite', path: 'x.db' } }], pins: [] })
    expect(workspace.datasets).toHaveLength(0)
    expect(warnings.join(' ')).toMatch(/connection or table is missing/)
  })

  it('keeps fields a newer build added to a database source (only secrets go)', () => {
    const { workspace } = validateWorkspace(JSON.parse(JSON.stringify(ws({ futureOption: { a: 1 } }))))
    expect(workspace.datasets[0].source['futureOption']).toEqual({ a: 1 })
  })
})

describe('column types', () => {
  it('maps PostgreSQL types, reading anything unknown as text', () => {
    expect(pgColumnType(16)).toBe('BOOLEAN')
    expect(pgColumnType(20)).toBe('BIGINT')
    expect(pgColumnType(23)).toBe('INTEGER')
    expect(pgColumnType(21)).toBe('SMALLINT')
    expect(pgColumnType(1700)).toBe('DOUBLE')
    expect(pgColumnType(701)).toBe('DOUBLE')
    expect(pgColumnType(1082)).toBe('DATE')
    expect(pgColumnType(1114)).toBe('TIMESTAMP')
    expect(pgColumnType(1184)).toBe('TIMESTAMP')
    for (const oid of [25, 1043, 2950, 3802, 1007, 1186, 1083, 17, 999999]) expect(pgColumnType(oid)).toBe('VARCHAR')
  })

  it('decides SQLite columns by the values found, not the declared type alone', () => {
    expect(sqliteColumnType('INTEGER', ['integer', 'null'])).toBe('BIGINT')
    expect(sqliteColumnType('', ['integer'])).toBe('BIGINT')
    expect(sqliteColumnType('REAL', ['real'])).toBe('DOUBLE')
    expect(sqliteColumnType('INTEGER', ['integer', 'real'])).toBe('DOUBLE')
    expect(sqliteColumnType('INTEGER', ['integer', 'text'])).toBe('VARCHAR') // declared INTEGER, but it holds words too
    expect(sqliteColumnType('TEXT', ['text'])).toBe('VARCHAR')
    expect(sqliteColumnType('DATE', ['text'])).toBe('DATE')
    expect(sqliteColumnType('datetime', ['text', 'null'])).toBe('TIMESTAMP')
    expect(sqliteColumnType('TIMESTAMP', ['text'])).toBe('TIMESTAMP')
    expect(sqliteColumnType('DATE', ['integer'])).toBe('BIGINT') // a date stored as an epoch number stays a number
    expect(sqliteColumnType('BLOB', ['blob'])).toBe('VARCHAR')
    expect(sqliteColumnType('INTEGER', ['null'])).toBe('VARCHAR')
    expect(sqliteColumnType('INTEGER', [''])).toBe('VARCHAR') // an empty table
  })
})

describe('csv', () => {
  it('quotes text, doubles quotes and spells NULL as the token', () => {
    expect(csvField('a')).toBe('"a"')
    expect(csvField('say "hi"')).toBe('"say ""hi"""')
    expect(csvField('')).toBe('""')
    expect(csvField('line\nbreak, comma')).toBe('"line\nbreak, comma"')
    expect(csvField(null)).toBe(NULL_TOKEN)
    expect(csvRow(['a', null, ''])).toBe(`"a",${NULL_TOKEN},""\n`)
  })
})

describe('describeDbError', () => {
  const say = (e: unknown, password?: string): string => describeDbError(e, pg, password)
  const code = (c: string, message = 'x'): Error => Object.assign(new Error(message), { code: c })

  it('explains the cause of a PostgreSQL problem', () => {
    expect(say(code('28P01'))).toBe('The server at DB.Example.com:5432 rejected the password for user "ana".')
    expect(say(code('28000'))).toMatch(/does not allow "ana" to connect to "shop"/)
    expect(say(code('3D000'))).toMatch(/no database named "shop"/)
    expect(say(code('42P01'))).toMatch(/not in the database any more/)
    expect(say(code('42501'))).toMatch(/not allowed to read that table/)
    expect(say(code('57P03'))).toMatch(/starting up/)
    expect(say(code('53300'))).toMatch(/no free connections/)
  })

  it('explains network problems and says what to try', () => {
    expect(say(code('ENOTFOUND'))).toMatch(/Could not find a server named "DB.Example.com"/)
    expect(say(code('ECONNREFUSED'))).toMatch(/Nothing is listening at DB.Example.com:5432.*running.*port/)
    expect(say(code('ETIMEDOUT'))).toMatch(/did not answer in time/)
    expect(say(new Error('Connection terminated due to connection timeout'))).toMatch(/did not answer in time/)
    expect(say(code('EHOSTUNREACH'))).toMatch(/VPN/)
    expect(say(code('ECONNRESET'))).toMatch(/closed unexpectedly/)
  })

  it('explains encryption problems and names the setting to change', () => {
    expect(say(new Error('The server does not support SSL connections'))).toMatch(/does not use encryption.*Not encrypted/)
    expect(say(code('DEPTH_ZERO_SELF_SIGNED_CERT', 'self-signed certificate'))).toMatch(/certificate could not be verified.*do not check the certificate/)
    expect(say(code('UNABLE_TO_VERIFY_LEAF_SIGNATURE'))).toMatch(/certificate could not be verified/)
    expect(say(new Error('write EPROTO: wrong version number'))).toMatch(/encrypted connection/)
  })

  it('removes the password from any text it passes on, and keeps its own messages as they are', () => {
    const leaky = new Error('something failed for secret-pass-123 on the server')
    expect(say(leaky, 'secret-pass-123')).not.toContain('secret-pass-123')
    expect(say(leaky, 'secret-pass-123')).toContain('•••')
    expect(say(new DatabaseError('Already readable.'))).toBe('Already readable.')
  })

  it('explains SQLite problems', () => {
    const lite = { engine: 'sqlite' as const, path: 'C:\\data\\shop.db' }
    const sayLite = (e: unknown): string => describeDbError(e, lite)
    expect(sayLite(code('ENOENT'))).toBe('The file shop.db was not found at C:\\data\\shop.db.')
    expect(sayLite(code('EACCES'))).toMatch(/not allowed to read shop\.db/)
    expect(sayLite(new Error('file is not a database'))).toMatch(/not a SQLite database/)
    expect(sayLite(new Error('unable to open database file'))).toMatch(/could not be opened/)
    expect(sayLite(new Error('database is locked'))).toMatch(/locked by another program/)
    expect(sayLite(new Error('no such table: orders'))).toMatch(/table "orders" is not in shop\.db/)
    expect(sayLite(new Error('odd failure\nsecond line'))).toBe('Could not read shop.db: odd failure')
  })

  it('flags a connection problem apart from a table problem', () => {
    expect(new DatabaseError('x', { connection: true }).connection).toBe(true)
    expect(new DatabaseError('x').connection).toBe(false)
    expect(new DatabaseError('x', { needsPassword: true }).connection).toBe(true)
  })
})

describe('Refresh', () => {
  const ds = { name: 'orders', path: dbRef(pg, { table: 'orders' }), db: { connection: pg, table: { table: 'orders' } } }

  it('reads the table again from the database', () => {
    expect(refreshSource(ds)).toEqual({ ok: true, path: ds.path, db: ds.db })
    expect(canRefresh(ds)).toBe(true)
  })

  it('explains a database dataset whose connection is not known (it is not a file on disk)', () => {
    const r = refreshSource({ name: 'orders', path: ds.path })
    expect(r.ok).toBe(false)
    expect(!r.ok && r.error).toMatch(/Open database/)
  })

  it('says where the data came from in the notice', () => {
    const report = { name: 'orders', rowsBefore: 1, rowsAfter: 2, changes: { added: [], removed: [], retyped: [] }, calcFailures: [], uses: [], ignoredFilters: [], staleJoins: [], fromDb: true }
    expect(summarizeRefresh(report)[0]).toMatch(/by reading the table again from the database/)
  })
})
