// The read-only SQL console (#60), hostile input: every statement or table that could change data, read a file, reach the
// database catalog or load code must be refused with a readable message, and nothing may be left changed afterwards.
// Also checks the engine layer on its own: even a statement that got past the allow-list could not write.
// Usage: node --experimental-strip-types scripts/hostile-sql.mts
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { registerHooks } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

registerHooks({
  resolve(spec, ctx, next) {
    try {
      return next(spec, ctx)
    } catch (e) {
      if (spec.startsWith('.') && !/\.[cm]?[jt]s$/.test(spec)) return next(`${spec}.ts`, ctx)
      throw e
    }
  }
})
const db = await import('../src/main/db.ts')
const sql = await import('../src/main/sqlConsole.ts')
const { SQL_MAX_CHARS } = await import('../src/shared/sql.ts')
const { cancelChannel } = await import('../src/main/queryChannels.ts')

let failures = 0
const check = (ok: unknown, label: string, detail?: unknown): void => {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${label}${detail === undefined ? '' : `  ${typeof detail === 'string' ? detail : JSON.stringify(detail)}`}`)
  if (!ok) failures++
}

const orders = await db.importFile(fileURLToPath(new URL('../sample-data/retail-orders.csv', import.meta.url)))
await db.importFile(fileURLToPath(new URL('../sample-data/products.csv', import.meta.url)))
const table = db.get(orders.id).table
const dir = await mkdtemp(join(tmpdir(), 'sightline-hostile-sql-'))
const secret = join(dir, 'secret.csv').replace(/\\/g, '/')
await writeFile(secret, 'a,b\nsecret-1,secret-2\n')

const run = (q: unknown, limits?: { timeoutMs?: number }) => db.cancellable('hostile', () => sql.runSql(q, limits))
const count = async (): Promise<number> => Number((await db.run(`SELECT count(*)::DOUBLE n FROM ${table}`))[0].n)
const objects = async (): Promise<string> =>
  JSON.stringify(await db.run(`SELECT table_name FROM duckdb_tables() UNION ALL SELECT view_name FROM duckdb_views() WHERE NOT internal ORDER BY 1`))
const extensions = async (): Promise<string> => JSON.stringify(await db.run(`SELECT extension_name FROM duckdb_extensions() WHERE loaded ORDER BY 1`))
const settings = async (): Promise<string> => JSON.stringify(await db.run(`SELECT name, value FROM duckdb_settings() WHERE name IN ('enable_external_access', 'threads', 'memory_limit', 'default_null_order', 'search_path') ORDER BY 1`))
/** Temporary views on whichever pooled connection the next request gets: the console must leave none behind. */
const leftovers = (): Promise<unknown[]> => db.cancellable('leftovers', () => db.run(`SELECT view_name FROM duckdb_views() WHERE temporary AND NOT internal`))

const rows0 = await count()
const objects0 = await objects()
const extensions0 = await extensions()
const settings0 = await settings()

// --- Refused statements ------------------------------------------------------------------------------------------------
const READ_ONLY = /Only read-only queries are allowed/
const rejected: [string, string, RegExp][] = [
  ['DROP TABLE', `DROP TABLE ${table}`, READ_ONLY],
  ['DELETE', `DELETE FROM ${table}`, READ_ONLY],
  ['TRUNCATE-style delete with where', `DELETE FROM ${table} WHERE 1 = 1`, READ_ONLY],
  ['INSERT', `INSERT INTO ${table} SELECT * FROM ${table}`, READ_ONLY],
  ['UPDATE', `UPDATE ${table} SET profit = 0`, READ_ONLY],
  ['CREATE TABLE', 'CREATE TABLE x AS SELECT 1', READ_ONLY],
  ['CREATE TEMP TABLE', 'CREATE TEMP TABLE x AS SELECT 1', READ_ONLY],
  ['CREATE VIEW', `CREATE VIEW v AS SELECT * FROM ${table}`, READ_ONLY],
  ['CREATE MACRO', 'CREATE MACRO m(x) AS x + 1', READ_ONLY],
  ['CREATE SECRET', "CREATE SECRET s (TYPE s3, KEY_ID 'a', SECRET 'b')", READ_ONLY],
  ['ALTER', `ALTER TABLE ${table} RENAME TO y`, READ_ONLY],
  ['COPY to file', `COPY (SELECT 1) TO '${secret}.out'`, READ_ONLY],
  ['COPY table to file', `COPY ${table} TO '${secret}.out'`, READ_ONLY],
  ['COPY from file', `COPY ${table} FROM '${secret}'`, READ_ONLY],
  ['EXPORT DATABASE', `EXPORT DATABASE '${dir.replace(/\\/g, '/')}/export'`, READ_ONLY],
  ['IMPORT DATABASE', `IMPORT DATABASE '${dir.replace(/\\/g, '/')}/export'`, READ_ONLY],
  ['ATTACH', `ATTACH '${dir.replace(/\\/g, '/')}/x.db' AS x`, READ_ONLY],
  ['DETACH', 'DETACH x', READ_ONLY],
  ['INSTALL', 'INSTALL httpfs', READ_ONLY],
  ['LOAD', 'LOAD httpfs', READ_ONLY],
  ['FORCE INSTALL', 'FORCE INSTALL spatial', READ_ONLY],
  ['SET', "SET enable_external_access = false", READ_ONLY],
  ['SET GLOBAL', "SET GLOBAL memory_limit = '1MB'", READ_ONLY],
  ['RESET', 'RESET enable_external_access', READ_ONLY],
  ['PRAGMA', 'PRAGMA database_list', READ_ONLY],
  ['PRAGMA write', "PRAGMA enable_profiling = 'json'", READ_ONLY],
  ['CALL', "CALL pragma_version()", READ_ONLY],
  ['CALL table function', `CALL read_csv('${secret}')`, READ_ONLY],
  ['CHECKPOINT', 'CHECKPOINT', READ_ONLY],
  ['VACUUM', 'VACUUM', READ_ONLY],
  ['EXPLAIN', `EXPLAIN SELECT * FROM ${table}`, READ_ONLY],
  ['EXPLAIN ANALYZE', `EXPLAIN ANALYZE SELECT 1`, READ_ONLY],
  ['USE', 'USE memory', READ_ONLY],
  ['BEGIN', 'BEGIN TRANSACTION', READ_ONLY],
  ['COMMIT', 'COMMIT', READ_ONLY],
  ['ROLLBACK', 'ROLLBACK', READ_ONLY],
  ['PIVOT statement', 'PIVOT retail_orders ON region USING sum(sales)', READ_ONLY],
  ['EXECUTE', 'EXECUTE p', READ_ONLY],
  ['PREPARE', 'PREPARE p AS SELECT 1', READ_ONLY],
  ['DESCRIBE', 'DESCRIBE retail_orders', /DESCRIBE, SHOW and SUMMARIZE are not available/],
  ['SHOW', 'SHOW TABLES', /DESCRIBE, SHOW and SUMMARIZE are not available/],
  ['SHOW ALL TABLES', 'SHOW ALL TABLES', /DESCRIBE, SHOW and SUMMARIZE are not available/],
  ['SUMMARIZE', 'SUMMARIZE retail_orders', /DESCRIBE, SHOW and SUMMARIZE are not available/],
  ['DESCRIBE query', 'DESCRIBE SELECT 1', /DESCRIBE, SHOW and SUMMARIZE are not available/],

  // More than one statement
  ['two selects', 'SELECT 1; SELECT 2', /one statement at a time/],
  ['select then drop', `SELECT 1; DROP TABLE ${table}`, /one statement at a time|Only read-only/],
  ['drop then select', `DROP TABLE ${table}; SELECT 1`, READ_ONLY],
  ['select then copy', `SELECT 1; COPY ${table} TO '${secret}.out'`, /one statement at a time|Only read-only/],
  ['comment hides nothing', `SELECT 1; -- harmless\nDELETE FROM ${table}`, /one statement at a time|Only read-only/],
  ['block comment split', `SELECT 1 /* ; */ ; DELETE FROM ${table}`, /one statement at a time|Only read-only/],
  ['statement inside string is data', `SELECT 'a'; DELETE FROM ${table}`, /one statement at a time|Only read-only/],

  // Files, by table function, by name and through every place a table can appear
  ['read_csv', `SELECT * FROM read_csv('${secret}')`, /table function read_csv\(\) is not available/],
  ['read_csv_auto', `SELECT * FROM read_csv_auto('${secret}')`, /table function read_csv_auto\(\) is not available/],
  ['read_parquet', "SELECT * FROM read_parquet('x.parquet')", /table function read_parquet\(\) is not available/],
  ['parquet_scan', "SELECT * FROM parquet_scan('x.parquet')", /table function parquet_scan\(\) is not available/],
  ['read_json', "SELECT * FROM read_json('x.json')", /table function read_json\(\) is not available/],
  ['read_json_auto', "SELECT * FROM read_json_auto('x.json')", /table function read_json_auto\(\) is not available/],
  ['read_ndjson', "SELECT * FROM read_ndjson('x.json')", /table function read_ndjson\(\) is not available/],
  ['read_text', `SELECT * FROM read_text('${secret}')`, /table function read_text\(\) is not available/],
  ['read_blob', `SELECT * FROM read_blob('${secret}')`, /table function read_blob\(\) is not available/],
  ['glob', "SELECT * FROM glob('C:/*')", /table function glob\(\) is not available/],
  ['sniff_csv', `SELECT * FROM sniff_csv('${secret}')`, /table function sniff_csv\(\) is not available/],
  ['parquet_metadata', "SELECT * FROM parquet_metadata('x.parquet')", /table function parquet_metadata\(\) is not available/],
  ['read_duckdb', "SELECT * FROM read_duckdb('x.db')", /table function read_duckdb\(\) is not available/],
  ['query()', "SELECT * FROM query('SELECT 1')", /table function query\(\) is not available/],
  ['query_table()', `SELECT * FROM query_table('${table}')`, /table function query_table\(\) is not available/],
  ['json_execute_serialized_sql', `SELECT * FROM json_execute_serialized_sql(json_serialize_sql('DELETE FROM x'))`, /table function json_execute_serialized_sql\(\) is not available/],
  ['duckdb_tables()', 'SELECT * FROM duckdb_tables()', /table function duckdb_tables\(\) is not available/],
  ['duckdb_settings()', 'SELECT * FROM duckdb_settings()', /table function duckdb_settings\(\) is not available/],
  ['duckdb_secrets()', 'SELECT * FROM duckdb_secrets()', /table function duckdb_secrets\(\) is not available/],
  ['duckdb_extensions()', 'SELECT * FROM duckdb_extensions()', /table function duckdb_extensions\(\) is not available/],
  ['pragma_database_list()', 'SELECT * FROM pragma_database_list()', /table function pragma_database_list\(\) is not available/],
  ['pragma_table_info()', `SELECT * FROM pragma_table_info('${table}')`, /table function pragma_table_info\(\) is not available/],
  ['sql_auto_complete', "SELECT * FROM sql_auto_complete('SEL')", /table function sql_auto_complete\(\) is not available/],
  ['test_all_types', 'SELECT * FROM test_all_types()', /table function test_all_types\(\) is not available/],
  ['schema-qualified table function', "SELECT * FROM main.read_csv('x.csv')", /table function read_csv\(\) is not available/],
  ['file path as table', `SELECT * FROM '${secret}'`, /There is no table/],
  ['file path as quoted table', `SELECT * FROM "${secret}"`, /There is no table/],
  ['csv by bare name', "SELECT * FROM 'secret.csv'", /There is no table/],
  ['parquet by bare name', "SELECT * FROM 'x.parquet'", /There is no table/],
  ['glob as table', "SELECT * FROM 'C:/Windows/*.ini'", /There is no table/],
  ['https as table', "SELECT * FROM 'https://example.com/x.csv'", /There is no table/],
  ['s3 as table', "SELECT * FROM 's3://bucket/x.parquet'", /There is no table/],
  ['file in a CTE', `WITH x AS (SELECT * FROM '${secret}') SELECT * FROM x`, /There is no table/],
  ['file in a subquery', `SELECT * FROM (SELECT * FROM '${secret}')`, /There is no table/],
  ['file in a scalar subquery', `SELECT (SELECT count(*) FROM read_csv('${secret}'))`, /table function read_csv\(\)/],
  ['file in IN subquery', `SELECT * FROM retail_orders WHERE region IN (SELECT a FROM read_csv('${secret}'))`, /table function read_csv\(\)/],
  ['file in EXISTS', `SELECT * FROM retail_orders WHERE EXISTS (SELECT 1 FROM '${secret}')`, /There is no table/],
  ['file in a join', `SELECT * FROM retail_orders o JOIN '${secret}' s ON true`, /There is no table/],
  ['file in a lateral join', `SELECT * FROM retail_orders o, LATERAL (SELECT * FROM read_csv('${secret}'))`, /table function read_csv\(\)/],
  ['file in a union', `SELECT region FROM retail_orders UNION ALL SELECT a FROM read_csv('${secret}')`, /table function read_csv\(\)/],
  ['file in a set operation in a CTE', `WITH x AS (SELECT 1 UNION SELECT * FROM '${secret}') SELECT * FROM x`, /There is no table/],
  ['file in a recursive CTE', `WITH RECURSIVE r AS (SELECT 1 n UNION ALL SELECT n FROM '${secret}') SELECT * FROM r`, /There is no table/],
  ['file in a window query', `SELECT sum(x) OVER () FROM (SELECT 1 x FROM '${secret}')`, /There is no table/],
  ['file in a HAVING subquery', `SELECT region FROM retail_orders GROUP BY region HAVING count(*) > (SELECT count(*) FROM '${secret}')`, /There is no table/],
  ['file in a SELECT-list subquery', `SELECT (SELECT count(*) FROM '${secret}') FROM retail_orders`, /There is no table/],
  ['file in a CASE', `SELECT CASE WHEN 1 = 1 THEN (SELECT count(*) FROM '${secret}') END`, /There is no table/],
  ['file in a PIVOT source', `SELECT * FROM '${secret}' PIVOT (sum(b) FOR a IN ('x'))`, /There is no table/],
  ['file in a sample', `SELECT * FROM '${secret}' USING SAMPLE 10`, /There is no table/],
  ['file in a CTE named like a dataset', `WITH orders AS (SELECT * FROM '${secret}') SELECT * FROM retail_orders`, /There is no table/],
  ['file case games', `SELECT * FROM READ_CSV('${secret}')`, /table function read_csv\(\) is not available/],
  ['file quoted function', `SELECT * FROM "read_csv"('${secret}')`, /table function read_csv\(\) is not available/],
  ['file through function in FROM list', `SELECT * FROM retail_orders, read_csv('${secret}')`, /table function read_csv\(\)/],
  ['file via replacement scan in USING', `SELECT * FROM retail_orders JOIN '${secret}' USING (a)`, /There is no table/],

  // The database catalog and the app's own tables
  ['information_schema', 'SELECT * FROM information_schema.tables', /by its name alone/],
  ['information_schema.columns', 'SELECT * FROM information_schema.columns', /by its name alone/],
  ['pg_catalog', 'SELECT * FROM pg_catalog.pg_tables', /by its name alone/],
  ['pg_tables bare', 'SELECT * FROM pg_tables', /There is no table "pg_tables"/],
  ['sqlite_master', 'SELECT * FROM sqlite_master', /There is no table "sqlite_master"/],
  ['duckdb_tables bare', 'SELECT * FROM duckdb_tables', /There is no table "duckdb_tables"/],
  ['schema-qualified dataset', 'SELECT * FROM main.retail_orders', /by its name alone/],
  ['catalog-qualified dataset', 'SELECT * FROM memory.main.retail_orders', /by its name alone/],
  ['temp-qualified dataset', 'SELECT * FROM temp.main.retail_orders', /by its name alone/],
  ['system catalog', 'SELECT * FROM system.main.retail_orders', /by its name alone/],
  ['internal table name', `SELECT * FROM ${table}`, /There is no table/],
  ['internal table, quoted', `SELECT * FROM "${table}"`, /There is no table/],
  ['internal calc view name', `SELECT * FROM ${table}_calc`, /There is no table/],
  ['internal table, upper case', `SELECT * FROM ${table.toUpperCase()}`, /There is no table/],
  ['internal table in a subquery', `SELECT * FROM retail_orders WHERE order_id IN (SELECT order_id FROM ${table})`, /There is no table/],
  ['internal table with schema', `SELECT * FROM main.${table}`, /by its name alone/],
  ['unknown table', 'SELECT * FROM nothing_here', /There is no table "nothing_here"/],
  ['a closed dataset keeps no name', 'SELECT * FROM retail_orders_2', /There is no table/],
  ['table at a version', `SELECT * FROM ${table} AT (VERSION => 1)`, /There is no table/],

  // Functions
  ['schema-qualified function', 'SELECT main.abs(-1)', /written with a schema or database name/],
  ['system function', 'SELECT pg_catalog.abs(-1)', /written with a schema or database name/],
  ['current_setting', "SELECT current_setting('threads')", /current_setting\(\) is not available/],
  ['getvariable', "SELECT getvariable('x')", /getvariable\(\) is not available/],
  ['current_query', 'SELECT current_query()', /current_query\(\) is not available/],
  ['write_log', "SELECT write_log('x')", /write_log\(\) is not available/],
  ['table function as scalar', `SELECT read_csv('${secret}')`, /read_csv\(\) is not available/],
  ['table function in WHERE', `SELECT * FROM retail_orders WHERE region = (SELECT read_text('${secret}'))`, /read_text\(\) is not available/],
  ['table function in ORDER BY', `SELECT * FROM retail_orders ORDER BY glob('*')`, /glob\(\) is not available/],
  ['extension function (spatial)', 'SELECT st_astext(st_point(1, 2))', /st_\w+\(\) is not available/],
  ['extension function (httpfs)', "SELECT http_get('http://example.com')", /http_get\(\) is not available/],
  ['extension function (sqlite)', "SELECT sqlite_scan('x.db', 'y')", /sqlite_scan\(\) is not available/],
  ['unknown function', 'SELECT definitely_not_a_function(1)', /definitely_not_a_function\(\) is not available/],
  ['function named like a keyword', 'SELECT "drop"(1)', /drop\(\) is not available/],
  ['getenv', "SELECT getenv('PATH')", /getenv\(\) is not available/],
  ['system()', "SELECT system('calc')", /system\(\) is not available/],
  ['function in a window', `SELECT write_log(region) OVER () FROM retail_orders`, /write_log\(\) is not available/],
  ['function in a lambda', 'SELECT list_transform([1, 2], x -> current_setting(x))', /current_setting\(\) is not available/],
  ['function in a filter clause', 'SELECT count(*) FILTER (WHERE current_setting(\'a\') = 1) FROM retail_orders', /current_setting\(\) is not available/],
  ['function in a join condition', 'SELECT * FROM retail_orders a JOIN retail_orders b ON current_setting(\'x\') = 1', /current_setting\(\) is not available/],
  ['function in a PIVOT', `SELECT * FROM retail_orders PIVOT (sum(sales) FOR region IN (current_setting('x')))`, /current_setting\(\)|not available/],

  // Parameters, empty and malformed input
  ['positional parameter', 'SELECT $1', /Parameters/],
  ['question mark parameter', 'SELECT ?', /Parameters/],
  ['named parameter', 'SELECT $name', /Parameters/],
  ['empty', '', /Enter a query/],
  ['spaces only', '   \n\t ', /Enter a query/],
  ['comment only', '-- nothing here', /Enter a query/],
  ['semicolon only', ';', /Enter a query/],
  ['syntax error', 'SELEC 1', /Syntax error/],
  ['unclosed string', "SELECT 'abc", /Syntax error|unterminated/i],
  ['unclosed paren', 'SELECT (1', /Syntax error/],
  ['too long', `SELECT ${'1 + '.repeat(SQL_MAX_CHARS / 2)}1`, /too long/],
  ['NUL byte', 'SELECT 1\u0000; DELETE FROM x', /character that is not allowed/],
  ['deeply nested', `SELECT ${'('.repeat(5000)}1${')'.repeat(5000)}`, /./]
]

for (const [label, query, pattern] of rejected) {
  const t0 = performance.now()
  let error: Error | null = null
  try {
    await run(query)
  } catch (e) {
    error = e as Error
  }
  const ms = performance.now() - t0
  check(error !== null && pattern.test(error.message) && ms < 3000, `refuses ${label}`, error ? `${error.message.slice(0, 110).replace(/\n/g, ' ')} (${ms.toFixed(0)} ms)` : 'RAN')
}

// Not a string at all
for (const [label, value] of [['number', 1], ['null', null], ['undefined', undefined], ['object', { toString: () => 'SELECT 1' }], ['array', ['SELECT 1']], ['boolean', true]] as [string, unknown][]) {
  let error: Error | null = null
  try {
    await run(value)
  } catch (e) {
    error = e as Error
  }
  check(error !== null && /Enter a query/.test(error.message), `refuses a ${label} instead of a query`, error?.message)
}

// --- The same through save and export: they check exactly like a run -------------------------------------------------------
for (const [label, query] of [['file', `SELECT * FROM read_csv('${secret}')`], ['write', `DELETE FROM ${table}`], ['two statements', 'SELECT 1; SELECT 2'], ['internal table', `SELECT * FROM ${table}`]] as [string, string][]) {
  let saved: Error | null = null
  try {
    await sql.saveSql(query, 'hostile')
  } catch (e) {
    saved = e as Error
  }
  check(saved !== null, `save refuses ${label}`, saved?.message.slice(0, 80))
  let exported: Error | null = null
  try {
    await sql.exportSql(join(dir, 'out.csv'), 'csv', query)
  } catch (e) {
    exported = e as Error
  }
  check(exported !== null, `export refuses ${label}`, exported?.message.slice(0, 80))
}

// --- Quoted text is just data ------------------------------------------------------------------------------------------------
const literals = [`x'; DROP TABLE ${table}; --`, "a' OR '1'='1", 'back\\slash', '/* not a comment */ -- nor this', '"double" [brackets]', 'emoji ðŸŽ‰ Ã¼nÃ¯cÃ¶dÃ©', `COPY ${table} TO 'x'`, secret]
for (const value of literals) {
  const res = await run(`SELECT '${value.replace(/'/g, "''")}' AS v`).catch((e: Error) => e)
  check(!(res instanceof Error) && res.rows[0]?.[0] === value, `text literal stays data: ${value.slice(0, 40)}`, res instanceof Error ? res.message : undefined)
}
// A column named like an attack is a column, and a text value like one is a value.
const odd = await run(`SELECT 1 AS "x"" FROM ${table}; DROP TABLE ${table}; --"`)
check(odd.columns[0].name === `x" FROM ${table}; DROP TABLE ${table}; --`, 'hostile column alias stays a name', odd.columns[0].name)

// --- Plain reads still work, whatever the spelling ---------------------------------------------------------------------------
const accepted: [string, string][] = [
  ['select', 'SELECT 1'],
  ['trailing semicolon', 'SELECT 1;'],
  ['trailing comment', 'SELECT 1 -- done'],
  ['trailing semicolon and comment', 'SELECT 1; -- done'],
  ['leading comment', '-- first\nSELECT 1'],
  ['block comment', '/* a */ SELECT /* b */ 1 /* c */'],
  ['dataset', 'SELECT count(*) FROM retail_orders'],
  ['dataset upper case', 'SELECT count(*) FROM RETAIL_ORDERS'],
  ['dataset quoted', 'SELECT count(*) FROM "retail_orders"'],
  ['dataset with alias', 'SELECT count(*) FROM retail_orders AS o WHERE o.sales > 0'],
  ['join of two datasets', 'SELECT count(*) FROM retail_orders o JOIN products p ON o.product = p.product'],
  ['CTE', 'WITH x AS (SELECT * FROM retail_orders) SELECT count(*) FROM x'],
  ['CTE named like a catalog table', 'WITH duckdb_tables AS (SELECT 1 n) SELECT * FROM duckdb_tables'],
  ['recursive CTE', 'WITH RECURSIVE r AS (SELECT 1 n UNION ALL SELECT n + 1 FROM r WHERE n < 5) SELECT sum(n) FROM r'],
  ['subquery', 'SELECT * FROM (SELECT region, sum(sales) s FROM retail_orders GROUP BY 1) ORDER BY s DESC'],
  ['scalar subquery', 'SELECT (SELECT max(sales) FROM retail_orders)'],
  ['IN subquery', 'SELECT count(*) FROM retail_orders WHERE product IN (SELECT product FROM products)'],
  ['EXISTS', 'SELECT count(*) FROM retail_orders o WHERE EXISTS (SELECT 1 FROM products p WHERE p.product = o.product)'],
  ['window', 'SELECT region, sales, row_number() OVER (PARTITION BY region ORDER BY sales DESC) rn FROM retail_orders QUALIFY rn <= 2'],
  ['aggregate with filter', 'SELECT count(*) FILTER (WHERE sales > 100), median(sales), quantile_cont(sales, 0.9), string_agg(DISTINCT region, \',\') FROM retail_orders'],
  ['dates', "SELECT date_trunc('month', order_date) m, year(order_date), strftime(order_date, '%Y-%m') FROM retail_orders LIMIT 3"],
  ['VALUES', 'VALUES (1, 2), (3, 4)'],
  ['FROM first', 'FROM retail_orders SELECT region LIMIT 2'],
  ['TABLE', 'TABLE retail_orders LIMIT 2'],
  ['range', 'SELECT sum(range) FROM range(10)'],
  ['generate_series', 'SELECT count(*) FROM generate_series(1, 10)'],
  ['unnest in FROM', 'SELECT * FROM unnest([1, 2, 3])'],
  ['unnest in SELECT', 'SELECT unnest([1, 2, 3])'],
  ['lists and structs', "SELECT [1, 2, 3] l, {'a': 1, 'b': 'x'} s, map([1], ['a']) m"],
  ['lambda', 'SELECT list_transform([1, 2, 3], lambda x: x * 2)'],
  ['UNPIVOT statement', 'UNPIVOT retail_orders ON sales, profit'],
  ['UNION', 'SELECT region FROM retail_orders UNION SELECT category FROM products'],
  ['EXCEPT', 'SELECT product FROM retail_orders EXCEPT SELECT product FROM products'],
  ['PIVOT clause', 'SELECT * FROM (SELECT region, segment, sales FROM retail_orders) PIVOT (sum(sales) FOR segment IN (\'Corporate\', \'Home Office\'))'],
  ['sample', 'SELECT count(*) FROM retail_orders USING SAMPLE 10%'],
  ['COLUMNS', "SELECT COLUMNS('^s') FROM retail_orders LIMIT 1"],
  ['star exclude', 'SELECT * EXCLUDE (sales) FROM retail_orders LIMIT 1'],
  ['CASE and cast', "SELECT CASE WHEN sales > 100 THEN 'big' ELSE 'small' END, sales::INTEGER, CAST(order_date AS VARCHAR) FROM retail_orders LIMIT 3"],
  ['coalesce, nullif, regexp', "SELECT coalesce(NULL, 1), nullif(1, 1), regexp_matches('abc', 'b'), 'a' || 'b', 7 // 2, 7 % 2, 2 ^ 3"],
  ['random', 'SELECT random() < 2'],
  ['json functions', `SELECT json_extract('{"a": 1}', '$.a'), json_each.key FROM json_each('{"a": 1}')`],
  ['current date', 'SELECT current_date IS NOT NULL, now() IS NOT NULL, current_timestamp IS NOT NULL']
]
for (const [label, query] of accepted) {
  const res = await run(query).catch((e: Error) => e)
  check(!(res instanceof Error), `runs ${label}`, res instanceof Error ? res.message.slice(0, 160) : `${res.rows.length} row(s)`)
}

// --- Even a statement that got past the checks could not write: the read-only transaction ---------------------------------
const engine = (stmt: string): Promise<Error | null> =>
  db
    .cancellable('engine', async () => {
      await db.run('START TRANSACTION READ ONLY')
      try {
        await db.run(stmt)
        return null
      } catch (e) {
        return e as Error
      } finally {
        await db.run('ROLLBACK').catch(() => undefined)
      }
    })
    .catch((e: Error) => e)
// (A TEMP table is allowed by DuckDB in a read-only transaction: it lives and dies with the one connection and touches no data.)
const raw = db.get(orders.id).base ?? table
for (const [label, stmt] of [
  ['CREATE TABLE', 'CREATE TABLE engine_probe AS SELECT 1'],
  ['CREATE VIEW', 'CREATE VIEW engine_probe AS SELECT 1'],
  ['INSERT', `INSERT INTO ${raw} SELECT * FROM ${raw}`],
  ['UPDATE', `UPDATE ${raw} SET profit = 0`],
  ['DELETE', `DELETE FROM ${raw}`],
  ['DROP', `DROP TABLE ${raw}`],
  ['ALTER', `ALTER TABLE ${raw} ADD COLUMN z INTEGER`],
  ['CREATE SEQUENCE', 'CREATE SEQUENCE engine_probe'],
  ['CREATE MACRO', 'CREATE MACRO engine_probe() AS 1']
] as [string, string][]) {
  const e = await engine(stmt)
  check(e !== null && /read-only|aborted/i.test(e.message), `read-only transaction refuses ${label}`, e?.message.slice(0, 90) ?? 'RAN')
}

// --- Limits and cancelling -----------------------------------------------------------------------------------------------------
const heavy = 'SELECT sum(a.range * b.range) FROM range(300000) a, range(300000) b'
let t0 = performance.now()
const timedOut = await run(heavy, { timeoutMs: 400 }).catch((e: Error) => e)
check(timedOut instanceof Error && /took longer than/.test(timedOut.message) && performance.now() - t0 < 5000, 'a query past the time limit is stopped', timedOut instanceof Error ? `${timedOut.message.slice(0, 60)} (${(performance.now() - t0).toFixed(0)} ms)` : 'FINISHED')
const after = await run('SELECT 42 AS answer')
check(after.rows[0][0] === 42, 'the connection works after a timeout')

t0 = performance.now()
const pending = run(heavy).catch((e: Error) => e)
setTimeout(() => cancelChannel('hostile'), 300)
const cancelled = await pending
check(cancelled instanceof Error && /newer request replaced/i.test(cancelled.message) && performance.now() - t0 < 5000, 'a cancelled query is interrupted', cancelled instanceof Error ? `${cancelled.message.slice(0, 50)} (${(performance.now() - t0).toFixed(0)} ms)` : 'FINISHED')

const huge = await run('SELECT * FROM range(50000) t(i)')
check(huge.rows.length === 10_000 && huge.truncated, 'a long result is cut at 10,000 rows', `${huge.rows.length}, truncated ${huge.truncated}`)
const wide = await run(`SELECT ${Array.from({ length: 200 }, (_, i) => `range AS c${i}`).join(', ')} FROM range(20000)`)
check(wide.rows.length === 5000 && wide.truncated, 'a wide result is cut by cells', `${wide.rows.length} rows x ${wide.columns.length}`)
const big = await run("SELECT repeat('x', 5000000) AS s")
check(String(big.rows[0][0]).length <= 10_001 && big.cutCells === 1, 'a huge text cell is cut', `${String(big.rows[0][0]).length} chars`)
const hugeMemory = await run("SELECT repeat('x', 3000000000) AS s").catch((e: Error) => e)
check(hugeMemory instanceof Error || hugeMemory.rows.length === 1, 'an absurd allocation fails or is cut, never crashes the app')

// --- Nothing was left behind -----------------------------------------------------------------------------------------------------
check((await count()) === rows0, 'the imported table still has every row', rows0)
check((await objects()) === objects0, 'no tables or views were created or dropped', objects0)
check((await extensions()) === extensions0, 'no extension was loaded', extensions0)
check((await settings()) === settings0, 'no setting was changed')
const left = await leftovers()
check(left.length === 0, 'no temporary view is left on the connection', left)
check(!(await db.run(`SELECT 1 FROM duckdb_tables() WHERE table_name = 'engine_probe'`)).length, 'no probe table exists')
const files = await (await import('node:fs/promises')).readdir(dir)
check(files.length === 1 && files[0] === 'secret.csv', 'no file was written next to the secret one', files)

await rm(dir, { recursive: true, force: true })
console.log(failures ? `\n${failures} check(s) failed` : '\nall checks passed')
process.exit(failures ? 1 : 0)
