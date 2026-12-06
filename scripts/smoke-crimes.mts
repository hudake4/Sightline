// Runs the main pipeline (import, profile, charts, insights) against the large real-world example dataset.
// Usage: node scripts/smoke-crimes.mts [path-to-csv]
// The path comes from the argument, else the SIGHTLINE_EXAMPLE_CSV environment variable. Built for the Chicago
// crimes export (about 211k rows, 22 columns) but any large CSV works.
import { existsSync } from 'node:fs'
import * as db from '../src/main/db.ts'

const file = process.argv[2] ?? process.env.SIGHTLINE_EXAMPLE_CSV
// The dataset is too large to commit, so a run with no path (CI, `npm test` on a fresh clone) has nothing to check:
// skip it. A path that was given but does not exist is still an error.
if (!file) {
  console.log('SKIP  no example dataset: pass a CSV path or set SIGHTLINE_EXAMPLE_CSV to run this smoke test.')
  process.exit(0)
}
if (!existsSync(file)) {
  console.error(`Example dataset not found: ${file}`)
  process.exit(1)
}

const t0 = Date.now()
const ds = await db.importFile(file)
console.log(`imported ${ds.rowCount.toLocaleString()} rows x ${ds.columns.length} cols in ${Date.now() - t0}ms`)
console.log(ds.columns.map((c) => `${c.name}:${c.type}/${c.kind}`).join(' '))

const p = await db.profile(ds.id)
console.log('duplicate rows', p.duplicateRows)

const base = { datasetId: ds.id, timeBin: 'month' as const, agg: 'count' as const, filters: [], limit: 30 }
const top = await db.chart({ ...base, chart: 'bar', x: 'Primary Type' })
console.log('top Primary Type', JSON.stringify(top.rows.slice(0, 3)))
const report = await (await import('../src/main/insights.ts')).insights(ds.id)
for (const i of report.insights) console.log('-', i.severity, i.title, '|', i.detail.slice(0, 90))
console.log(`done in ${Date.now() - t0}ms`)
process.exit(0)
