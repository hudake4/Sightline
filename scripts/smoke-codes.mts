// Automatic numeric codes for text columns and their dictionaries, functional check against the sample data.
// Usage: node --experimental-strip-types scripts/smoke-codes.mts
import { registerHooks } from 'node:module'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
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
const joins = await import('../src/main/join.ts')
const { codeOf, codeText, orderLabels } = await import('../src/shared/codes.ts')

let failures = 0
const check = (ok: unknown, label: string, detail?: unknown): void => {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${label}${detail === undefined ? '' : `  ${typeof detail === 'string' ? detail : JSON.stringify(detail)}`}`)
  if (!ok) failures++
}
const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b)

// Dictionary order
check(same(orderLabels(['High', 'Low', 'Medium']), ['Low', 'Medium', 'High']), 'order: a known scale keeps its natural order')
check(same(orderLabels(['Fri', 'Mon', 'Wed']), ['Mon', 'Wed', 'Fri']), 'order: weekdays follow the week')
check(same(orderLabels(['Strongly agree', 'Disagree', 'Neutral']), ['Disagree', 'Neutral', 'Strongly agree']), 'order: survey scale')
check(same(orderLabels(['West', 'East', 'Central']), ['Central', 'East', 'West']), 'order: anything else is A to Z')
check(same(orderLabels(['Low', 'Banana']), ['Banana', 'Low']), 'order: one value off the scale means A to Z')
check(same(orderLabels(['10', '9', '2']), ['2', '9', '10']), 'order: numbers inside text sort as numbers')
check(codeText(2, ['a', 'b', 'c']) === 'b' && codeText(1.7, ['a', 'b', 'c']) === '1.7 (≈ b)' && codeText(9, ['a']) === null, 'codeText: label, nearest label, or nothing')
check(codeOf(['a', 'b'], 'b') === '2' && codeOf(['a', 'b'], 'zz') === null, 'codeOf: label to the code a filter carries')

const dir = mkdtempSync(join(tmpdir(), 'sightline-codes-'))
try {
  // Retail sample: every text column with a few values is coded, identifiers are not
  const ds = await db.importFile(fileURLToPath(new URL('../sample-data/retail-orders.csv', import.meta.url)))
  const codes = ds.columns.filter((c) => c.coded)
  check(codes.map((c) => c.coded!.source).join() === 'region,segment,category,product', 'text columns with few values get a code', codes.map((c) => c.name))
  check(!ds.columns.some((c) => c.name === 'order_id #'), 'an identifier (all values unique) is not coded')
  const region = ds.columns.find((c) => c.name === 'region #')
  check(region?.kind === 'numeric' && !region.calculated && same(region.coded?.labels, ['Central', 'East', 'South', 'West']), 'region # is a numeric field with an A-Z dictionary', region)

  // The codes really are the dictionary positions
  const rows = await db.run(`SELECT region, "region #" c FROM ${db.get(ds.id).table} GROUP BY ALL ORDER BY c`)
  check(rows.map((r) => `${r.region}=${r.c}`).join() === 'Central=1,East=2,South=3,West=4', 'codes match their labels row by row', rows.map((r) => `${r.region}=${r.c}`))
  const cols = await db.run(`SELECT count(*)::DOUBLE n FROM (SELECT * EXCLUDE ("region #") FROM ${db.get(ds.id).table}) t`)
  check(Number(cols[0].n) === ds.rowCount, 'the imported table keeps every row')

  // Charts show labels where a code would appear
  const base = { datasetId: ds.id, timeBin: 'month' as const, agg: 'sum' as const, filters: [], limit: 30 }
  const bar = await db.chart({ ...base, chart: 'bar', x: 'region #', y: 'sales' })
  check(same(bar.rows.map((r) => r.x), ['Central', 'East', 'South', 'West']), 'bar: a code on X is drawn as its labels, in code order', bar.rows.map((r) => r.x))
  const plain = await db.chart({ ...base, chart: 'bar', x: 'region', y: 'sales' })
  const total = (r: typeof bar) => r.rows.map((x) => `${x.x}=${Math.round((x.y ?? 0) * 100)}`).sort()
  check(same(total(bar), total(plain)), 'bar: the code groups exactly like the text column', total(bar))
  const split = await db.chart({ ...base, chart: 'bar', x: 'category', y: 'sales', color: 'segment #' })
  check(new Set(split.rows.map((r) => r.c)).size === 3 && split.rows.every((r) => /^[A-Za-z ]+$/.test(String(r.c))), 'color: the legend names come from the dictionary', [...new Set(split.rows.map((r) => r.c))])
  const heat = await db.chart({ ...base, chart: 'heatmap', x: 'region #', color: 'segment #', agg: 'count' })
  check(heat.rows.length > 0 && heat.rows.every((r) => Number.isNaN(Number(r.x))), 'heatmap: both axes use labels')
  const scatter = await db.chart({ ...base, chart: 'scatter', x: 'region #', y: 'profit' })
  check(scatter.rows.every((r) => Number.isInteger(r.x) && (r.x as number) >= 1 && (r.x as number) <= 4), 'scatter: a code stays a number so it can sit on an axis')
  const avg = await db.chart({ ...base, chart: 'bar', x: 'category', y: 'segment #', agg: 'avg' })
  check(avg.rows.every((r) => (r.y ?? 0) >= 1 && (r.y ?? 0) <= 3), 'a code works as a measure (average between the first and last code)', avg.rows.map((r) => r.y?.toFixed(2)))

  // Filters carry the code; the dictionary turns it back into words in the UI
  const west = await db.chart({ ...base, chart: 'bar', x: 'region', y: 'sales', filters: [{ field: 'region #', op: 'in', values: ['4'] }] })
  check(same(west.rows.map((r) => r.x), ['West']), 'filter on the code picks that label', west.rows.map((r) => r.x))

  // Everything that is not a chart ignores the helper columns
  const pv = await db.preview(ds.id, 3)
  check(!Object.keys(pv[0]).some((k) => k.endsWith(' #')), 'data preview shows only the imported columns', Object.keys(pv[0]))
  const prof = await db.profile(ds.id)
  check(!prof.columns.some((c) => c.name.endsWith(' #')), 'profile skips the codes')
  const ins = (await (await import('../src/main/insights.ts')).insights(ds.id)).insights
  const text = (i: (typeof ins)[number]): string => JSON.stringify(i)
  check(!ins.some((i) => text(i).includes(' #')), 'insights never report on the codes')
  const drivers = await db.drivers({ datasetId: ds.id, measure: 'sales', agg: 'sum', filters: [] })
  check(!drivers.some((d) => d.dimension.endsWith(' #')), 'drivers do not list the codes as dimensions')

  // Calculated fields can use the codes, and survive changes to the calculated list
  let res = await calc.setCalculatedFields(ds.id, [{ name: 'region x10', expression: '[region #] * 10' }])
  check(res.ok && res.dataset.columns.filter((c) => c.coded).length === 4, 'calculated fields keep the codes', res.ok ? undefined : res)
  const x10 = await db.run(`SELECT max("region x10") m FROM ${db.get(ds.id).table}`)
  check(Number(x10[0].m) === 40, 'a calculated field can use a code', x10[0].m)
  res = await calc.setCalculatedFields(ds.id, [{ name: 'region #', expression: '1' }])
  check(!res.ok, 'a calculated field cannot reuse a code name', res.ok ? undefined : res.error)
  res = await calc.setCalculatedFields(ds.id, [])
  check(res.ok && res.dataset.columns.filter((c) => c.coded).length === 4 && !res.dataset.columns.some((c) => c.calculated), 'removing calculated fields leaves the codes')

  // An ordinal column gets its natural order, with blanks left blank
  const csv = join(dir, 'tickets.csv')
  const levels = ['Low', 'High', 'Medium', 'High', 'Low', 'Medium', 'Low', 'High', '', 'Medium', 'Low', 'High']
  writeFileSync(csv, `id,priority,team,hours\n${levels.map((p, i) => `${i + 1},${p},${i % 2 ? 'B' : 'A'},${i + 1}`).join('\n')}\n`)
  const tickets = await db.importFile(csv)
  const priority = tickets.columns.find((c) => c.name === 'priority #')
  check(same(priority?.coded?.labels, ['Low', 'Medium', 'High']), 'Low/Medium/High is coded 1/2/3, not A-Z', priority?.coded?.labels)
  const blanks = await db.run(`SELECT count(*)::DOUBLE n FROM ${db.get(tickets.id).table} WHERE "priority #" IS NULL`)
  check(Number(blanks[0].n) === 1, 'a blank value has no code')
  const byPriority = await db.chart({ datasetId: tickets.id, chart: 'bar', x: 'priority #', y: 'hours', agg: 'sum', timeBin: 'month', filters: [], limit: 30 })
  check(same(byPriority.rows.map((r) => r.x), ['Low', 'Medium', 'High', '(null)']), 'bars come out Low, Medium, High, then blanks', byPriority.rows.map((r) => r.x))
  check(!tickets.columns.some((c) => c.name === 'id #' || c.name === 'hours #'), 'numeric columns are not coded')

  // A join derives its own codes from the joined text, not the sources'
  const lookup = join(dir, 'teams.csv')
  writeFileSync(lookup, `team,site\n${['A', 'B', 'A', 'B', 'A', 'B'].map((t, i) => `${t},${i % 2 ? 'North' : 'South'}`).join('\n')}\n`)
  const teams = await db.importFile(lookup)
  const joined = await joins.createJoin({ left: tickets.path, right: teams.path, keys: [{ left: 'team', right: 'team' }], type: 'left' })
  const jc = joined.columns.filter((c) => c.coded).map((c) => c.name)
  check(jc.length === new Set(jc).size && jc.includes('priority #') && jc.includes('site #') && jc.includes('team #'), 'a joined dataset has one code per text column', jc)

  // Reloading the same file produces the same dictionary (workspaces rely on this)
  const again = await db.importFile(csv)
  check(same(again.columns.map((c) => c.coded), tickets.columns.map((c) => c.coded)), 'importing again gives the same codes')

  for (const d of [joined, again, teams, tickets, ds]) await db.closeDataset(d.id)
  const left = await db.run(`SELECT (SELECT count(*) FROM duckdb_tables() WHERE table_name LIKE 't_%') + (SELECT count(*) FROM duckdb_views() WHERE NOT internal) n`)
  check(Number(left[0].n) === 0, 'closing datasets drops their tables and views')
} finally {
  rmSync(dir, { recursive: true, force: true })
}

console.log(failures ? `\n${failures} check(s) failed` : '\nall checks passed')
process.exit(failures ? 1 : 0)
