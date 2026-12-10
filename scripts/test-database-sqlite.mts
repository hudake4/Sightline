// Open a table of a SQLite file (#64) against real DuckDB: the table becomes a dataset with the right types, the values survive
// (leading zeros, NULL vs empty text, quotes and line breaks, 64-bit integers), a bad file or a missing table is explained,
// a cancel leaves nothing behind. node --experimental-strip-types scripts/test-database-sqlite.mts
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readdir, rm, writeFile } from 'node:fs/promises'
import { register } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'

register(
  'data:text/javascript,' +
    encodeURIComponent(`export async function resolve(s, c, next) {
      try { return await next(s, c) } catch (e) { if (s.startsWith('.')) return next(s + '.ts', c); throw e }
    }`)
)

const db = await import('../src/main/db.ts')
const { listTables } = await import('../src/main/database.ts')
const { openDatabaseTable, databaseCleanupsSettled, DB_TEMP_PREFIX } = await import('../src/main/openDatabase.ts')
const { DatabaseError, dbRef } = await import('../src/shared/database.ts')
const { ImportCanceledError } = await import('../src/shared/import.ts')

const root = await mkdtemp(join(tmpdir(), 'sl-dbtest-'))
const scratch = join(root, 'tmp')
await mkdir(scratch)
for (const v of ['TEMP', 'TMP', 'TMPDIR']) process.env[v] = scratch

let checks = 0
const ok = (name: string): void => {
  checks++
  console.log('ok  ', name)
}
const leftovers = async (): Promise<string[]> => (await readdir(scratch)).filter((n) => n.startsWith(DB_TEMP_PREFIX))

try {
  const file = join(root, 'shop.db')
  const sqlite = new DatabaseSync(file)
  sqlite.exec(`
    CREATE TABLE people (id INTEGER PRIMARY KEY, zip TEXT, score REAL, born DATE, created DATETIME, note TEXT, big INTEGER, mixed);
    INSERT INTO people VALUES (1, '01234', 1.5, '1990-05-17', '2024-03-01 10:20:30', 'plain', 9007199254740993, 1);
    INSERT INTO people VALUES (2, '90210', 2, '1985-12-01', '2024-03-02 00:00:00', 'has "quotes", commas' || char(10) || 'and a line break', -5, 'text');
    INSERT INTO people VALUES (3, NULL, NULL, NULL, NULL, '', NULL, NULL);
    CREATE VIEW rich AS SELECT id, score FROM people WHERE score > 1.6;
    CREATE TABLE empty_one (a INTEGER, b TEXT);
    CREATE TABLE "odd ""name""" (x INTEGER);
    INSERT INTO "odd ""name""" VALUES (7);
  `)
  sqlite.close()
  const conn = { engine: 'sqlite' as const, path: file }

  // --- the table list -------------------------------------------------------------------------------------------------------
  const tables = await listTables(conn, undefined)
  assert.deepEqual(
    tables.map((t) => `${t.table}:${t.kind}`),
    ['empty_one:table', 'odd "name":table', 'people:table', 'rich:view']
  )
  ok('lists tables and views, nothing internal')

  // --- a table becomes a dataset ----------------------------------------------------------------------------------------------
  const info = await openDatabaseTable(conn, { table: 'people' })
  assert.equal(info.name, 'people')
  assert.equal(info.path, dbRef(conn, { table: 'people' }))
  assert.ok(!info.path.includes('password'))
  assert.deepEqual(info.db, { connection: conn, table: { table: 'people' } })
  assert.equal(info.rowCount, 3)
  const types = Object.fromEntries(info.columns.map((c) => [c.name, c.type]))
  assert.deepEqual(types, { id: 'BIGINT', zip: 'VARCHAR', score: 'DOUBLE', born: 'DATE', created: 'TIMESTAMP', note: 'VARCHAR', big: 'BIGINT', mixed: 'VARCHAR' })
  ok('column types come from the values and the declared types')

  const rows = (await db.preview(info.id, 10)) as Record<string, unknown>[]
  assert.equal(rows[0].zip, '01234', 'leading zero kept')
  assert.equal(String(rows[0].big), '9007199254740993', '64-bit integer exact')
  assert.equal(rows[1].note, 'has "quotes", commas\nand a line break')
  assert.equal(rows[2].note, '', 'empty text stays empty')
  assert.equal(rows[2].zip, null, 'NULL stays NULL')
  assert.equal(rows[0].born, '1990-05-17')
  assert.equal(String(rows[0].mixed), '1', 'a column of mixed kinds is read as text')
  ok('values survive the trip (zeros, NULL vs empty, quotes, line breaks, big integers, dates)')

  // --- views, empty tables, odd names ---------------------------------------------------------------------------------------
  const view = await openDatabaseTable(conn, { table: 'rich' })
  assert.equal(view.rowCount, 1)
  const empty = await openDatabaseTable(conn, { table: 'empty_one' })
  assert.equal(empty.rowCount, 0)
  assert.deepEqual(empty.columns.map((c) => c.name), ['a', 'b'])
  const odd = await openDatabaseTable(conn, { table: 'odd "name"' })
  assert.equal(odd.rowCount, 1)
  ok('a view, an empty table and a table with quotes in its name load')

  // --- reading again into the same dataset ---------------------------------------------------------------------------------
  const writer = new DatabaseSync(file)
  writer.exec(`INSERT INTO people VALUES (4, '55555', 9, '2000-01-01', '2024-04-01 01:02:03', 'new', 1, 2)`)
  writer.close()
  const again = await openDatabaseTable(conn, { table: 'people' }, {}, info.id)
  assert.equal(again.id, info.id)
  assert.equal(again.rowCount, 4)
  ok('reading a table again replaces the dataset in place')

  // --- problems are explained -------------------------------------------------------------------------------------------------
  const rejects = async (p: Promise<unknown>, re: RegExp): Promise<void> => {
    await assert.rejects(p, (e: unknown) => {
      assert.ok(e instanceof DatabaseError, `expected a DatabaseError, got ${String(e)}`)
      assert.match(e.message, re)
      return true
    })
  }
  await rejects(listTables({ engine: 'sqlite', path: join(root, 'nope.db') }, undefined), /nope\.db was not found/)
  await writeFile(join(root, 'text.db'), 'this is not a database, it is just some text that is long enough to look like a file\n'.repeat(80))
  await rejects(listTables({ engine: 'sqlite', path: join(root, 'text.db') }, undefined), /not a SQLite database/)
  await rejects(openDatabaseTable(conn, { table: 'gone' }), /"gone" is not in shop\.db/)
  await rejects(listTables({ engine: 'sqlite', path: root }, undefined), /not found/)
  ok('a missing file, a file that is not a database and a missing table are explained')

  // --- the size limit -------------------------------------------------------------------------------------------------------
  await rejects(openDatabaseTable(conn, { table: 'people' }, { maxBytes: 20 }), /too large/)
  ok('a table over the size limit is refused')

  // --- cancel -------------------------------------------------------------------------------------------------------------------
  const ctrl = new AbortController()
  ctrl.abort()
  await assert.rejects(openDatabaseTable(conn, { table: 'people' }, { signal: ctrl.signal }), (e: unknown) => e instanceof ImportCanceledError)
  ok('a cancel before the read stops it')

  // A cancel that arrives while DuckDB is loading the file: the folder goes once DuckDB lets go of the file.
  const late = new AbortController()
  const run = { signal: late.signal, importFile: (path: string, sheet: undefined, o: object) => db.importFile(path, sheet, { ...o, signal: late.signal }) }
  const racing = openDatabaseTable(conn, { table: 'people' }, { run: { ...run, importFile: (p, s, o) => (late.abort(), run.importFile(p, s as undefined, o ?? {})) } })
  await assert.rejects(racing, (e: unknown) => e instanceof ImportCanceledError)
  await databaseCleanupsSettled()
  ok('a cancel during the load stops it')

  assert.deepEqual(await leftovers(), [], 'no temp folder is left behind')
  ok('no temp folder is left behind after success, failure or cancel')

  // --- nothing is left in DuckDB by the failures ---------------------------------------------------------------------------
  const names = (await db.run('SELECT table_name n FROM duckdb_tables()')).map((r) => String(r.n)).sort()
  assert.equal(names.length, 4, `only the four loaded tables remain, found ${names.join(', ')}`)
  ok('failed reads leave no table in DuckDB')

  console.log(`\n${checks} checks passed.`)
} finally {
  await rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
}
