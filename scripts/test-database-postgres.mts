// Open tables of a PostgreSQL server (#64) against real DuckDB and a real server: types, values, batches, errors that name the
// real cause without ever containing the password, Cancel, and the password never ending up on the dataset.
//
// Needs a server you can write to (it creates the schema "sl_test" and drops it again). Without one this script says so and passes:
//   SIGHTLINE_TEST_PG=postgres://user:password@host:5432/database node --experimental-strip-types scripts/test-database-postgres.mts
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readdir, rm } from 'node:fs/promises'
import { register } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import pg from 'pg'

const url = process.env['SIGHTLINE_TEST_PG']
if (!url) {
  console.log('skipped: set SIGHTLINE_TEST_PG=postgres://user:password@host:port/database to run against a PostgreSQL server')
  process.exit(0)
}
const target = new URL(url)
const password = decodeURIComponent(target.password)
const base = {
  engine: 'postgres' as const,
  host: target.hostname,
  port: Number(target.port || 5432),
  database: decodeURIComponent(target.pathname.slice(1)),
  user: decodeURIComponent(target.username),
  ssl: 'off' as const
}

register(
  'data:text/javascript,' +
    encodeURIComponent(`export async function resolve(s, c, next) {
      try { return await next(s, c) } catch (e) { if (s.startsWith('.')) return next(s + '.ts', c); throw e }
    }`)
)

const db = await import('../src/main/db.ts')
const { listTables } = await import('../src/main/database.ts')
const { openDatabaseTable, databaseCleanupsSettled, DB_TEMP_PREFIX } = await import('../src/main/openDatabase.ts')
const { rememberPassword, forgetPassword } = await import('../src/main/dbCredentials.ts')
const { DatabaseError, connectionKey, dbRef } = await import('../src/shared/database.ts')
const { ImportCanceledError } = await import('../src/shared/import.ts')

const root = await mkdtemp(join(tmpdir(), 'sl-pgtest-'))
const scratch = join(root, 'tmp')
await mkdir(scratch)
for (const v of ['TEMP', 'TMP', 'TMPDIR']) process.env[v] = scratch

let checks = 0
const ok = (name: string): void => {
  checks++
  console.log('ok  ', name)
}
const leftovers = async (): Promise<string[]> => (await readdir(scratch)).filter((n) => n.startsWith(DB_TEMP_PREFIX))
const rejects = async (p: Promise<unknown>, re: RegExp, wanted?: string): Promise<DatabaseError> => {
  try {
    await p
  } catch (e) {
    assert.ok(e instanceof DatabaseError, `expected a DatabaseError, got ${String(e)}`)
    assert.match(e.message, re)
    assert.ok(!e.message.includes(password), 'an error message must never contain the password')
    if (wanted) assert.ok(!e.message.includes(wanted))
    return e
  }
  assert.fail('should have been rejected')
}

const admin = new pg.Client({ host: base.host, port: base.port, database: base.database, user: base.user, password })
await admin.connect()
try {
  await admin.query('DROP SCHEMA IF EXISTS sl_test CASCADE')
  await admin.query(`
    CREATE SCHEMA sl_test;
    CREATE TABLE sl_test.kinds (
      a_int2 smallint, a_int4 integer, a_int8 bigint, a_num numeric(12,2), a_float double precision, a_bool boolean,
      a_date date, a_ts timestamp, a_tstz timestamptz, a_text text, a_uuid uuid, a_json jsonb, a_arr integer[]
    );
    INSERT INTO sl_test.kinds VALUES
      (1, 100000, 9007199254740993, 1234.50, 2.5, true, '2024-03-01', '2024-03-01 10:20:30', '2024-03-01 10:20:30+02', 'plain', 'a0eebc99-9c0b-4ef8-bb6d-6bb9bd380a11', '{"k": [1, 2]}', '{1,2,3}'),
      (-2, NULL, -5, NULL, NULL, false, NULL, NULL, NULL, 'quotes " and, commas' || chr(10) || 'line ünïcödé ✓', NULL, NULL, NULL),
      (NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, '', NULL, NULL, NULL);
    CREATE TABLE sl_test.big AS SELECT g AS id, 'row ' || g AS label, (g % 7)::float8 AS v FROM generate_series(1, 12000) g;
    CREATE VIEW sl_test.small AS SELECT id, label FROM sl_test.big WHERE id <= 3;
    CREATE TABLE sl_test.empty_one (a integer, b text);
    CREATE TABLE sl_test."odd ""name""" (x integer);
    INSERT INTO sl_test."odd ""name""" VALUES (7);
  `)

  rememberPassword(connectionKey(base), password)

  // --- the table list -------------------------------------------------------------------------------------------------------
  const tables = await listTables(base, password)
  const names = tables.map((t) => `${t.schema}.${t.table}:${t.kind}`)
  for (const want of ['sl_test.kinds:table', 'sl_test.big:table', 'sl_test.small:view', 'sl_test.odd "name":table']) assert.ok(names.includes(want), `${want} is listed (${names.join(', ')})`)
  assert.ok(!names.some((n) => n.startsWith('pg_catalog.') || n.startsWith('information_schema.')), 'system schemas are not listed')
  ok('lists tables and views of every schema, nothing internal')

  // --- types and values ---------------------------------------------------------------------------------------------------------
  const kinds = await openDatabaseTable(base, { schema: 'sl_test', table: 'kinds' })
  assert.equal(kinds.name, 'sl_test.kinds')
  assert.equal(kinds.path, dbRef(base, { schema: 'sl_test', table: 'kinds' }))
  assert.equal(kinds.rowCount, 3)
  const types = Object.fromEntries(kinds.columns.map((c) => [c.name, c.type]))
  assert.deepEqual(types, {
    a_int2: 'SMALLINT',
    a_int4: 'INTEGER',
    a_int8: 'BIGINT',
    a_num: 'DOUBLE',
    a_float: 'DOUBLE',
    a_bool: 'BOOLEAN',
    a_date: 'DATE',
    a_ts: 'TIMESTAMP',
    a_tstz: 'TIMESTAMP',
    a_text: 'VARCHAR',
    a_uuid: 'VARCHAR',
    a_json: 'VARCHAR',
    a_arr: 'VARCHAR'
  })
  const rows = (await db.preview(kinds.id, 10)) as Record<string, unknown>[]
  assert.equal(String(rows[0].a_int8), '9007199254740993')
  assert.equal(rows[0].a_num, 1234.5)
  assert.equal(rows[0].a_bool, true)
  assert.equal(rows[1].a_bool, false)
  assert.equal(rows[2].a_bool, null)
  assert.equal(rows[0].a_date, '2024-03-01')
  assert.match(String(rows[0].a_ts), /^2024-03-01[ T]10:20:30/)
  assert.match(String(rows[0].a_tstz), /^2024-03-01[ T]08:20:30/, 'a timestamp with a time zone is read as UTC (10:20:30+02 is 08:20:30 UTC)')
  assert.equal(rows[1].a_text, 'quotes " and, commas\nline ünïcödé ✓')
  assert.equal(rows[2].a_text, '', 'empty text stays empty')
  assert.equal(rows[2].a_int4, null, 'NULL stays NULL')
  assert.equal(rows[0].a_uuid, 'a0eebc99-9c0b-4ef8-bb6d-6bb9bd380a11')
  ok('column types and values (numbers, booleans, dates, time zones, text, json, arrays, NULL vs empty)')

  // --- a big table (many batches), a view, an empty table, an odd name ------------------------------------------------------
  const big = await openDatabaseTable(base, { schema: 'sl_test', table: 'big' })
  assert.equal(big.rowCount, 12000)
  const [sum] = await db.run(`SELECT sum(id)::DOUBLE s FROM ${db.get(big.id).table}`)
  assert.equal(Number(sum.s), (12000 * 12001) / 2)
  assert.equal((await openDatabaseTable(base, { schema: 'sl_test', table: 'small' })).rowCount, 3)
  const empty = await openDatabaseTable(base, { schema: 'sl_test', table: 'empty_one' })
  assert.equal(empty.rowCount, 0)
  assert.equal((await openDatabaseTable(base, { schema: 'sl_test', table: 'odd "name"' })).rowCount, 1)
  ok('a 12,000-row table (several batches), a view, an empty table and a table with quotes in its name')

  // --- read again into the same dataset ---------------------------------------------------------------------------------------
  await admin.query(`INSERT INTO sl_test.big SELECT g, 'more ' || g, 1 FROM generate_series(12001, 12010) g`)
  const again = await openDatabaseTable(base, { schema: 'sl_test', table: 'big' }, {}, big.id)
  assert.equal(again.id, big.id)
  assert.equal(again.rowCount, 12010)
  ok('reading a table again replaces the dataset in place')

  // --- the password is nowhere on what the window gets ---------------------------------------------------------------------
  for (const info of [kinds, big, again]) assert.ok(!JSON.stringify(info).includes(password), 'the dataset carries no password')
  ok('the password is not on any dataset')

  // --- problems are explained, and never show the password ---------------------------------------------------------------------
  await rejects(listTables(base, 'not-the-password'), /rejected the password for user "sl"/, 'not-the-password')
  await rejects(listTables({ ...base, user: 'nobody' }, password), /rejected the password for user "nobody"|does not allow "nobody"/)
  await rejects(listTables({ ...base, database: 'no_such_db' }, password), /no database named "no_such_db"/)
  await rejects(listTables({ ...base, port: 1 }, password), /Nothing is listening at 127\.0\.0\.1:1|did not answer in time/)
  await rejects(listTables({ ...base, host: 'no-such-host.invalid' }, password), /Could not find a server named "no-such-host\.invalid"/)
  await rejects(listTables({ ...base, ssl: 'verify' }, password), /does not use encryption/)
  await rejects(openDatabaseTable(base, { schema: 'sl_test', table: 'gone' }), /not in the database any more/)
  ok('a wrong password, user, database, port, host, encryption setting and a missing table are each explained')

  // --- no password this session: ask, do not guess ----------------------------------------------------------------------------
  forgetPassword(connectionKey(base))
  const e = await rejects(openDatabaseTable(base, { schema: 'sl_test', table: 'kinds' }), /password .* is not known in this session/)
  assert.equal(e.needsPassword, true)
  assert.equal((await openDatabaseTable(base, { schema: 'sl_test', table: 'kinds' }, { password })).rowCount, 3)
  rememberPassword(connectionKey(base), password)
  ok('without a remembered password the caller is asked to supply one (needsPassword)')

  // --- cancel while rows are being read ----------------------------------------------------------------------------------------
  await admin.query('CREATE TABLE sl_test.huge AS SELECT g AS id, md5(g::text) AS h FROM generate_series(1, 400000) g')
  const ctrl = new AbortController()
  await assert.rejects(
    openDatabaseTable(base, { schema: 'sl_test', table: 'huge' }, { signal: ctrl.signal, onProgress: (p) => p.phase === 'fetching' && (p.rows ?? 0) > 0 && ctrl.abort() }),
    (err: unknown) => err instanceof ImportCanceledError
  )
  await databaseCleanupsSettled()
  assert.deepEqual(await leftovers(), [], 'no temp folder is left behind')
  ok('a cancel while rows are being read stops it and leaves nothing behind')

  // --- the size limit -----------------------------------------------------------------------------------------------------------
  await rejects(openDatabaseTable(base, { schema: 'sl_test', table: 'huge' }, { maxBytes: 100_000 }), /too large/)
  assert.deepEqual(await leftovers(), [])
  ok('a table over the size limit is refused')

  console.log(`\n${checks} checks passed.`)
} finally {
  await admin.query('DROP SCHEMA IF EXISTS sl_test CASCADE').catch(() => undefined)
  await admin.end().catch(() => undefined)
  await rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
}
