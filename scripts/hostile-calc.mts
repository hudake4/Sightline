// Calculated fields, hostile input: injection attempts, malformed and oversized expressions.
// Every case must be rejected with a readable message (or, for text that is merely quoted,
// stay an inert literal) and the imported table must be untouched afterwards.
// Usage: node --experimental-strip-types scripts/hostile-calc.mts
import { registerHooks } from 'node:module'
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
const calc = await import('../src/main/calcFields.ts')
const { compile } = await import('../src/main/calc.ts')

let failures = 0
const check = (ok: unknown, label: string, detail?: unknown): void => {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${label}${detail === undefined ? '' : `  ${typeof detail === 'string' ? detail : JSON.stringify(detail)}`}`)
  if (!ok) failures++
}

const ds = await db.importFile(fileURLToPath(new URL('../sample-data/retail-orders.csv', import.meta.url)))
const table = db.get(ds.id).table
const tableCount = async (): Promise<number> => Number((await db.run(`SELECT count(*)::DOUBLE n FROM ${table}`))[0].n)
const objects = async (): Promise<string> =>
  JSON.stringify(await db.run(`SELECT table_name FROM duckdb_tables() UNION ALL SELECT view_name FROM duckdb_views() WHERE NOT internal ORDER BY 1`))
const rows0 = await tableCount()
const objects0 = await objects()

// [label, expression, expected error pattern]
const rejected: [string, string, RegExp][] = [
  ['statement break', `1); DROP TABLE ${table}; --`, /Semicolons are not allowed/],
  ['trailing statement', `profit; DELETE FROM ${table}`, /Semicolons/],
  ['line comment', 'profit -- and the rest', /Comments are not allowed/],
  ['block comment', 'profit /* x */ + 1', /Comments are not allowed/],
  ['hash comment', 'profit # x', /Comments/],
  ['subquery in parens', `(SELECT count(*) FROM ${table})`, /Subqueries are not supported/],
  ['subquery in IN', `region IN (SELECT region FROM ${table})`, /Subqueries are not supported/],
  ['WITH subquery', '(WITH x AS (SELECT 1) SELECT * FROM x)', /Subqueries/],
  ['bare SELECT', 'SELECT 1', /SQL statements and subqueries are not supported/],
  ['DROP keyword', `DROP TABLE ${table}`, /SQL statements/],
  ['UNION', 'profit UNION SELECT 1', /SQL statements|Unexpected/],
  ['file read', "read_csv('C:/Windows/win.ini')", /Unknown function read_csv/],
  ['env read', "getenv('PATH')", /Unknown function getenv/],
  ['shell', "system('calc')", /Unknown function system/],
  ['pragma table function', 'pragma_version()', /Unknown function/],
  ['ATTACH', "ATTACH 'x.db'", /SQL statements/],
  ['COPY', `COPY ${table} TO 'out.csv'`, /SQL statements/],
  ['DROP as function', 'DROP(1)', /Unknown function DROP/],
  ['prototype names', 'constructor(1) + __proto__(2) + toString()', /Unknown function constructor/],
  ['cast syntax', 'profit::VARCHAR', /":" is not supported/],
  ['parameter', '$1 + ?', /Unexpected character "\$"/],
  ['quoted name breaking out', `"profit"" FROM ${table}; --"`, /Unknown field "profit" FROM/],
  ['bracket name breaking out', `[sales]]; DROP TABLE ${table}; --]`, /Unknown field "sales\]; DROP/],
  ['unterminated text', "'abc", /Unterminated text value/],
  ['unterminated name', '[order date', /Unterminated field name/],
  ['smart quotes', '‘West’', /Unexpected character/],
  ['backticks', '`order date`', /square brackets/],
  ['huge number', '1e999', /too large/],
  ['empty', '   ', /Enter an expression/],
  ['dangling operator', 'profit +', /ends too early/],
  ['unbalanced', '(profit', /Expected "\)"/],
  ['extra close', 'profit)', /no matching "\("/],
  ['chained comparison', '1 < profit < 5', /cannot be chained/],
  ['bad CASE', 'CASE profit END', /at least one WHEN/],
  ['missing END', "CASE WHEN profit > 0 THEN 'a'", /Expected END/],
  ['wrong arity', 'ROUND()', /ROUND\(\) takes 1 or 2 arguments/],
  ['unit must be literal', 'DATEDIFF(region, order_date, order_date)', /needs a unit in quotes/],
  ['unit not whitelisted', "DATETRUNC('century'' || ''x', order_date)", /needs a unit in quotes/],
  ['pattern from a field', 'REGEXP_MATCH(region, region)', /pattern as text in quotes/],
  ['pattern computed', "REGEXP_REPLACE(region, 'a' || 'b', 'c')", /pattern as text in quotes/],
  ['pattern too long', `REGEXP_MATCH(region, '${'a'.repeat(301)}')`, /pattern is too long/],
  ['pattern is invalid', "REGEXP_MATCH(region, '(')", /./],
  ['pad width from a field', 'LPAD(region, quantity)', /whole number from 0 to 1000/],
  ['pad width too large', "LPAD('a', 999999999)", /whole number from 0 to 1000/],
  ['regex group negative', "REGEXP_EXTRACT(region, 'a', -1)", /whole number from 0 to 1000/],
  ['DATEADD unit not whitelisted', "DATEADD('century', 1, order_date)", /needs a unit in quotes/],
  ['logical &&', 'profit > 0 && sales > 0', /Use AND/],
  ['runtime overflow', 'quantity * 9223372036854775807', /Overflow/],
  ['type mismatch', 'region * 2', /can't be used with/],
  ['huge input', 'profit + '.repeat(200_000) + '1', /too long \(over 4000 characters\)/],
  ['too many tokens', '1+'.repeat(1500) + '1', /too long \(more than 1000 parts\)/],
  ['deep parentheses', '('.repeat(400) + '1' + ')'.repeat(400), /nested too deeply/],
  ['deep unary minus', '- '.repeat(900) + '1', /nested too deeply/],
  ['deep NOT', 'NOT '.repeat(900) + 'TRUE', /nested too deeply/],
  ['deep functions', 'SQRT('.repeat(300) + '4' + ')'.repeat(300), /nested too deeply/],
  ['deep CASE', 'CASE WHEN TRUE THEN '.repeat(150) + '1' + ' END'.repeat(150), /nested too deeply/]
]

for (const [label, expression, pattern] of rejected) {
  const t0 = performance.now()
  const res = await calc.setCalculatedFields(ds.id, [{ name: 'x', expression }])
  const ms = performance.now() - t0
  check(!res.ok && pattern.test(res.error) && ms < 2000, `rejects ${label}`, res.ok ? 'ACCEPTED' : `${res.error.slice(0, 110)} (${ms.toFixed(0)} ms)`)
}

// Quoted text is just data: these are valid and must come back verbatim.
const literals = [`1); DROP TABLE ${table}; --`, "a' OR '1'='1", 'back\\slash', '/* not a comment */ -- nor this', '"double" [brackets]', 'emoji 🎉 ünïcödé']
for (const value of literals) {
  const expression = `'${value.replace(/'/g, "''")}'`
  const res = await calc.checkCalculatedField(ds.id, { name: 'x', expression })
  check(res.ok && res.rows[0]?.[0] === value, `literal stays inert: ${value}`, res.ok ? res.rows[0] : res)
}

// A pattern that makes a backtracking engine hang must stay fast (DuckDB uses RE2, which has no backtracking).
const tEvil = performance.now()
const evil = await calc.checkCalculatedField(ds.id, { name: 'x', expression: `REGEXP_MATCH('${'a'.repeat(60)}b', '(a+)+$')` })
check(evil.ok && evil.rows[0]?.[0] === false && performance.now() - tEvil < 2000, 'catastrophic-backtracking pattern returns at once', `${(performance.now() - tEvil).toFixed(0)} ms`)

// Hostile field names are quoted identifiers, never SQL.
for (const name of [`x" FROM ${table}; DROP TABLE ${table}; --`, "it's", '[weird] "name"', 'SELECT']) {
  const res = await calc.setCalculatedFields(ds.id, [{ name, expression: '1' }])
  const cols = res.ok ? res.dataset.columns.map((c) => c.name) : []
  check(res.ok && cols.includes(name), `odd name kept verbatim: ${name}`, res.ok ? undefined : res)
  if (res.ok) {
    const chart = await db.chart({ datasetId: ds.id, chart: 'bar', x: name, timeBin: 'month', agg: 'count', filters: [], limit: 5 })
    check(chart.rows.length === 1 && chart.rows[0].y === rows0, `odd name works in a chart: ${name}`)
  }
}
for (const name of ['bad\nname', 'tab\tname', '', '   ', 'x'.repeat(65), 'PROFIT']) {
  const res = await calc.setCalculatedFields(ds.id, [{ name, expression: '1' }])
  check(!res.ok, `rejects name ${JSON.stringify(name).slice(0, 30)}`, res.ok ? 'ACCEPTED' : res.error)
}

// Malformed IPC payloads
for (const [label, payload] of [
  ['not an array', 'margin' as unknown],
  ['null entry', [null]],
  ['expression not text', [{ name: 'x', expression: { toString: () => 'DROP' } }]],
  ['too many fields', Array.from({ length: 101 }, (_, i) => ({ name: `f${i}`, expression: '1' }))]
] as [string, unknown][]) {
  const res = await calc.setCalculatedFields(ds.id, payload as never)
  check(!res.ok, `rejects payload: ${label}`, res.ok ? 'ACCEPTED' : res.error)
}

// A chain of fields that each double the previous one stays linear in SQL size.
const chain = Array.from({ length: 60 }, (_, i) => ({ name: `f${i}`, expression: i === 0 ? 'quantity' : `[f${i - 1}] / 2 + [f${i - 1}] / 2` }))
let t0 = performance.now()
const chained = await calc.setCalculatedFields(ds.id, chain)
check(chained.ok && performance.now() - t0 < 20_000, 'chain of 60 dependent fields', chained.ok ? `${(performance.now() - t0).toFixed(0)} ms` : chained)
t0 = performance.now()
const deep = compile('SQRT('.repeat(30) + 'ABS(quantity)' + ')'.repeat(30), ['quantity'])
check(deep.sql.length < 50_000 && performance.now() - t0 < 500, '30 nested functions compile quickly', `${deep.sql.length} chars`)

// Emitted SQL never contains a comment marker or a statement separator outside a literal.
for (const e of ['- -1', '1 - -1', '10 / -2', "'a' || '--' || 'b'", '[order_date] >= DATE(\'2023-01-01\')']) {
  const sql = compile(e, ['order_date']).sql.replace(/'(?:[^']|'')*'/g, "''")
  check(!/--|\/\*|;/.test(sql), `no comment or separator in SQL for ${e}`, sql)
}

await calc.setCalculatedFields(ds.id, [])
check((await tableCount()) === rows0, 'imported table still has every row', rows0)
check((await objects()) === objects0, 'no tables or views were created or dropped', objects0)

console.log(failures ? `\n${failures} check(s) failed` : '\nall checks passed')
process.exit(failures ? 1 : 0)
