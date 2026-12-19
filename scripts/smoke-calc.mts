// Calculated fields, functional check against the sample data.
// Usage: node --experimental-strip-types scripts/smoke-calc.mts
import { registerHooks } from 'node:module'
import { fileURLToPath } from 'node:url'

// The app's sources use extensionless imports (bundler style); let Node resolve them to .ts.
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

let failures = 0
const check = (ok: unknown, label: string, detail?: unknown): void => {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${label}${detail === undefined ? '' : `  ${typeof detail === 'string' ? detail : JSON.stringify(detail)}`}`)
  if (!ok) failures++
}
const close = (a: number | null, b: number | null): boolean => a !== null && b !== null && Math.abs(a - b) < 1e-9 * Math.max(1, Math.abs(b))

const ds = await db.importFile(fileURLToPath(new URL('../sample-data/retail-orders.csv', import.meta.url)))
const base = { datasetId: ds.id, timeBin: 'month' as const, agg: 'avg' as const, filters: [], limit: 30 }

// Preview
const preview = await calc.checkCalculatedField(ds.id, { name: 'margin', expression: 'profit / sales' })
check(preview.ok && preview.kind === 'numeric' && preview.type === 'DOUBLE', 'preview: margin is a numeric DOUBLE', preview.ok ? preview.type : preview)
check(preview.ok && preview.columns.join() === 'profit,sales,margin' && preview.rows.length === 8, 'preview: referenced fields and first rows', preview.ok ? preview.rows[0] : undefined)
check(preview.ok && preview.nonNull === preview.total && preview.total === ds.rowCount, 'preview: evaluated over every row', preview.ok ? `${preview.nonNull}/${preview.total}` : undefined)

// Acceptance: margin = profit / sales, average margin by category, filter on it
let res = await calc.setCalculatedFields(ds.id, [{ name: 'margin', expression: 'profit / sales' }])
check(res.ok, 'set: margin accepted', res.ok ? undefined : res)
const margin = res.ok ? res.dataset.columns.find((c) => c.name === 'margin') : undefined
check(margin?.kind === 'numeric' && margin.calculated === true, 'margin is a calculated measure', margin)

const expected = await db.run(`SELECT category, avg(profit / sales) m FROM ${db.get(ds.id).base} GROUP BY 1`)
const bar = await db.chart({ ...base, chart: 'bar', x: 'category', y: 'margin' })
check(
  bar.rows.length === expected.length && bar.rows.every((r) => close(r.y, Number(expected.find((e) => e.category === r.x)?.m))),
  'chart: average margin by category matches direct SQL',
  bar.rows.map((r) => `${r.x}=${r.y?.toFixed(4)}`).join(' ')
)
const [cnt] = await db.run(`SELECT count(*)::DOUBLE n FROM ${db.get(ds.id).base} WHERE profit / sales >= 0.2`)
const filtered = await db.chart({ ...base, chart: 'bar', x: 'category', y: 'margin', filters: [{ field: 'margin', op: 'range', min: 0.2 }] })
check(filtered.matched === Number(cnt.n) && filtered.matched < ds.rowCount, 'filter: margin >= 0.2', `${filtered.matched} of ${ds.rowCount}`)
check(filtered.rows.every((r) => (r.y ?? 0) >= 0.2), 'filter: every bar average is >= 0.2')

// More fields: dimensions, names with spaces, references to earlier calculated fields, date parts, text
res = await calc.setCalculatedFields(ds.id, [
  { name: 'margin', expression: 'profit / sales' },
  { name: 'Margin band', expression: "CASE WHEN margin >= 0.25 THEN 'High' WHEN margin >= 0 THEN 'Normal' ELSE 'Loss' END" },
  { name: 'Order year', expression: 'YEAR([order_date])' },
  { name: 'label', expression: "UPPER(region) || ' / ' || LOWER(TRIM(segment))" },
  { name: 'profitable', expression: 'profit > 0 AND NOT ISNULL(profit)' },
  { name: 'per unit', expression: 'ROUND(sales / quantity, 2)' },
  { name: 'zero div', expression: 'sales / (quantity - quantity)' },
  { name: 'big order', expression: '[Order year] >= 2023 AND [per unit] > 100' }
])
check(res.ok, 'set: eight fields accepted', res.ok ? undefined : res)
const cols = res.ok ? Object.fromEntries(res.dataset.columns.map((c) => [c.name, c])) : {}
check(cols['Margin band']?.kind === 'text' && cols['profitable']?.kind === 'boolean' && cols['Order year']?.kind === 'numeric', 'kinds inferred: text, boolean, numeric', Object.values(cols).filter((c) => c.calculated).map((c) => `${c.name}:${c.type}/${c.kind}`).join(' '))
const bands = await db.chart({ ...base, chart: 'bar', x: 'Margin band', agg: 'count' })
check(bands.rows.reduce((s, r) => s + (r.y ?? 0), 0) === ds.rowCount && bands.rows.length === 3, 'chart: count by margin band', bands.rows)
const values = await db.distinctValues(ds.id, 'Margin band', 10)
check(values.includes('Loss'), 'distinct values of a calculated dimension', values)
const loss = await db.chart({ ...base, chart: 'bar', x: 'category', y: 'margin', filters: [{ field: 'Margin band', op: 'in', values: ['Loss'] }] })
check(loss.rows.every((r) => (r.y ?? 0) < 0), 'filter: in-filter on calculated dimension', loss.matched)
const z = await calc.checkCalculatedField(ds.id, { name: 'z', expression: 'sales / 0 + quantity % 0' })
check(z.ok && z.nonNull === 0, 'divide and remainder by zero give NULL', z.ok ? z.rows[0] : z)
const zeroDiv = (await db.profile(ds.id)).columns.find((c) => c.name === 'zero div')
check(zeroDiv?.nulls === ds.rowCount, 'profile: zero-division field is all NULL, not Infinity', zeroDiv)
const prof = await db.profile(ds.id)
const pm = prof.columns.find((c) => c.name === 'margin')
check(pm?.kind === 'numeric' && pm.mean !== null && pm.histogram !== undefined, 'profile includes margin', pm && { mean: pm.mean, median: pm.median })
check(prof.columns.some((c) => c.name === 'Margin band' && c.top?.length), 'profile includes margin band top values')
const ins = (await (await import('../src/main/insights.ts')).insights(ds.id)).insights
check(ins.some((i) => i.title.includes('margin')), 'insights mention a calculated field', ins.filter((i) => i.title.includes('margin')).map((i) => i.title))
const drv = await db.drivers({ datasetId: ds.id, measure: 'margin', agg: 'avg', filters: [] })
check(drv.length > 0 && drv[0].dimension === 'Margin band', 'drivers: margin explained by margin band first', drv.slice(0, 3).map((d) => `${d.dimension} ${d.explained.toFixed(3)}`))
const drv2 = await db.drivers({ datasetId: ds.id, measure: 'profit', agg: 'sum', filters: [] })
check(drv2.some((d) => d.dimension === 'label'), 'drivers: calculated text field is a candidate dimension')
const scatter = await db.chart({ ...base, chart: 'scatter', x: 'per unit', y: 'margin', color: 'Margin band' })
check(scatter.rows.length > 0, 'scatter of calculated measures, colored by calculated dimension', scatter.rows.length)
const line = await db.chart({ ...base, chart: 'line', x: 'order_date', y: 'margin', color: 'profitable' })
check(line.rows.length > 0, 'line split by calculated boolean', line.rows.length)

// Preview while editing sees only the fields defined before it
const ed = await calc.checkCalculatedField(ds.id, { name: 'margin', expression: '[Margin band]' }, 'margin')
check(!ed.ok && ed.target === 'expression' && /Unknown field/.test(ed.error), 'edit preview cannot reference later fields', ed)
const dup = await calc.checkCalculatedField(ds.id, { name: 'SALES', expression: '1' })
check(!dup.ok && dup.target === 'name', 'name clash with an imported column (case-insensitive)', dup)

// Edits that would break a dependent field are rejected and nothing changes
const before = db.get(ds.id).columns.map((c) => c.name).join()
res = await calc.setCalculatedFields(ds.id, [{ name: 'margin', expression: 'profit / sales' }, { name: 'Margin band', expression: "CASE WHEN marg >= 0 THEN 'x' END" }])
check(!res.ok && res.field === 'Margin band' && /did you mean \[margin\]/.test(res.error), 'invalid field rejected with suggestion', res)
check(db.get(ds.id).columns.map((c) => c.name).join() === before, 'rejected change leaves fields untouched')
const still = await db.chart({ ...base, chart: 'bar', x: 'Margin band', y: 'margin' })
check(still.rows.length === 3, 'charts keep working after a rejected change')
res = await calc.setCalculatedFields(ds.id, [{ name: 'Margin band', expression: "CASE WHEN margin >= 0 THEN 'x' END" }])
check(!res.ok && /Unknown field "margin"/.test(res.error), 'deleting a field another field uses is rejected', res)
res = await calc.setCalculatedFields(ds.id, [{ name: 'a', expression: "region + 1" }])
check(!res.ok && /can't be used with varchar/.test(res.error), 'type error is readable', res)
res = await calc.setCalculatedFields(ds.id, [{ name: 'a', expression: "region = 1" }])
check(!res.ok && !/LINE 1|SELECT/.test(res.error), 'conversion error is one line without SQL', res)
try {
  await db.chart({ ...base, chart: 'bar', x: 'category', y: 'a' })
  check(false, 'rejected field is unknown to the chart pipeline')
} catch (e) {
  check(/Unknown Y field "a"/.test((e as Error).message), 'rejected field is unknown to the chart pipeline', (e as Error).message)
}

// Functions added for #expand-calculated-fields: evaluated on constants so the expected value is exact
const valueOf = async (expression: string): Promise<{ v: unknown; type: string }> => {
  const r = await calc.checkCalculatedField(ds.id, { name: 'probe', expression })
  if (!r.ok) throw new Error(`${expression}: ${r.error}`)
  return { v: r.rows[0][r.rows[0].length - 1], type: r.type }
}
const text = (v: unknown): string => (v === null ? 'null' : String(v).slice(0, 10))
const cases: [string, unknown][] = [
  ["LPAD('7', 3, '0')", '007'],
  ["LPAD(7, 3)", '  7'],
  ["LPAD('abcdef', 3, '0')", 'abc'],
  ["RPAD('ab', 4, '*')", 'ab**'],
  ["REVERSE('abc')", 'cba'],
  ["REGEXP_MATCH('Order 66', '\\d+')", true],
  ["REGEXP_MATCH('Order', '\\d+')", false],
  ["REGEXP_MATCH('abc', '(?i)B')", true],
  ["REGEXP_EXTRACT('abc123', '[0-9]+')", '123'],
  ["REGEXP_EXTRACT('ab-12', '([a-z]+)-(\\d+)', 2)", '12'],
  ["REGEXP_EXTRACT('abc', '\\d+')", null],
  ["REGEXP_REPLACE('a1b22', '\\d+', '#')", 'a#b#'],
  ["REGEXP_REPLACE('John Smith', '(\\w+) (\\w+)', '\\2 \\1')", 'Smith John'],
  ['MOD(7, 3)', 1],
  ['MOD(7, 0)', null],
  ["TRUNC(NUMBER('-2.789'))", -2],
  ["TRUNC(NUMBER('2.789'), 2)", 2.78],
  ['PI()', Math.PI],
  ['DEGREES(PI())', 180],
  ['ATAN2(1, 1)', Math.PI / 4],
  ['ASIN(2)', null],
  ['BIN(37, 10)', 30],
  ['BIN(-3, 10)', -10],
  ['BIN(5, 0)', null],
  ['CLAMP(15, 0, 10)', 10],
  ['CLAMP(-5, 0, 10)', 0],
  ['CLAMP(NULL, 0, 10)', null],
  ["DATEADD('month', 1, DATE('2024-01-31'))", '2024-02-29'],
  ["DATEADD('day', -1, DATE('2024-03-01'))", '2024-02-29'],
  ["DATEADD('week', 2, DATE('2024-01-01'))", '2024-01-15'],
  ["DATEADD('quarter', 1, DATE('2024-01-15'))", '2024-04-15'],
  ["DATEADD('year', 100000, DATE('2024-01-01'))", null],
  ["DATEADD('day', NULL, DATE('2024-01-01'))", null],
  ['MAKEDATE(2024, 2, 29)', '2024-02-29'],
  ['MAKEDATE(2023, 2, 29)', null],
  ['MAKEDATE(2024, NULL, 1)', null],
  ["ENDOFMONTH(DATE('2024-02-10'))", '2024-02-29'],
  ["ISDATE('2024-01-05')", true],
  ["ISDATE('hello')", false],
  ["ISNUMBER('12.5')", true],
  ["ISNUMBER('abc')", false],
  ["ISNUMBER('NaN')", false]
]
for (const [expression, expected] of cases) {
  const { v } = await valueOf(expression)
  const ok = typeof expected === 'number' && typeof v === 'number' ? close(v, expected) : typeof expected === 'string' && /^\d{4}-/.test(expected) ? text(v) === expected : v === expected
  check(ok, `function: ${expression} = ${JSON.stringify(expected)}`, ok ? undefined : `got ${JSON.stringify(v)}`)
}
check((await valueOf("DATEADD('month', 1, DATE('2024-01-31'))")).type === 'DATE', 'DATEADD of a date unit stays a DATE')
check((await valueOf("DATEADD('hour', 5, DATE('2024-01-01'))")).type.startsWith('TIMESTAMP'), 'DATEADD of hours gives a date-time')
const now = await valueOf('NOW()')
check(now.type === 'TIMESTAMP' && new Date(String(now.v)).getFullYear() >= 2025, 'NOW() is the current date-time', now)
const onData = await calc.checkCalculatedField(ds.id, { name: 'bucket', expression: 'BIN(sales, 100) + MOD(quantity, 2)' })
check(onData.ok && onData.nonNull === onData.total, 'new functions work on columns', onData.ok ? onData.rows[0] : onData)
const rx = await calc.checkCalculatedField(ds.id, { name: 'rx', expression: "REGEXP_EXTRACT(category, '^[A-Z][a-z]+')" })
check(rx.ok && rx.kind === 'text' && rx.nonNull > 0, 'regular expression on a text column', rx.ok ? rx.rows[0] : rx)

// Edit an expression in place; renamed and deleted fields disappear
res = await calc.setCalculatedFields(ds.id, [{ name: 'margin %', expression: 'ROUND(100 * profit / sales, 1)' }])
check(res.ok && res.dataset.columns.filter((c) => c.calculated).map((c) => c.name).join() === 'margin %', 'replace with a single renamed field')
const pct = await db.chart({ ...base, chart: 'bar', x: 'category', y: 'margin %' })
check(pct.rows.every((r) => Math.abs(r.y ?? 0) > 1), 'edited expression is used by charts', pct.rows.map((r) => r.y?.toFixed(2)))
res = await calc.setCalculatedFields(ds.id, [])
check(res.ok && res.dataset.columns.length === ds.columns.length && !res.dataset.columns.some((c) => c.calculated), 'removing all fields restores the imported columns and their codes')
await calc.setCalculatedFields(ds.id, [{ name: 'margin', expression: 'profit / sales' }])
await db.closeDataset(ds.id)
const left = await db.run(`SELECT count(*)::DOUBLE n FROM duckdb_tables() WHERE table_name LIKE 't_%'`)
const views = await db.run(`SELECT count(*)::DOUBLE n FROM duckdb_views() WHERE NOT internal`)
check(Number(left[0].n) === 0 && Number(views[0].n) === 0, 'closing the dataset drops its table and view')

console.log(failures ? `\n${failures} check(s) failed` : '\nall checks passed')
process.exit(failures ? 1 : 0)
