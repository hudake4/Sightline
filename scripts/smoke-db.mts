import { fileURLToPath } from 'node:url'
import * as db from '../src/main/db.ts'
const ds = await db.importFile(fileURLToPath(new URL('../sample-data/retail-orders.csv', import.meta.url)))
console.log(ds.rowCount, ds.columns.map(c => c.name + ':' + c.type + '/' + c.kind).join(' '))
const p = await db.profile(ds.id)
console.log('dupes', p.duplicateRows, JSON.stringify(p.columns.find(c => c.name === 'profit')).slice(0, 400))
const base = { datasetId: ds.id, timeBin: 'month', agg: 'sum', filters: [], limit: 30 }
console.log('bar', JSON.stringify((await db.chart({ ...base, chart: 'bar', x: 'category', y: 'sales' })).rows))
console.log('line', JSON.stringify((await db.chart({ ...base, chart: 'line', x: 'order_date', y: 'sales', color: 'region' })).rows.slice(0, 3)))
console.log('hist', (await db.chart({ ...base, chart: 'histogram', x: 'sales' })).rows.length)
console.log('scatter', (await db.chart({ ...base, chart: 'scatter', x: 'sales', y: 'profit', color: 'category' })).rows.length)
console.log('heat', (await db.chart({ ...base, chart: 'heatmap', x: 'region', color: 'category', y: 'profit' })).rows.length)
console.log('filter', (await db.chart({ ...base, chart: 'bar', x: 'region', y: 'sales', filters: [{ field: 'order_date', op: 'in', values: ['2022-03-01'], bin: 'month' }, { field: 'quantity', op: 'in', values: ['2', '3'] }] })).matched)
const report = await (await import('../src/main/insights.ts')).insights(ds.id)
for (const i of report.insights) {
  console.log('-', i.severity, i.category, i.title, '|', i.detail.slice(0, 160))
  for (const f of i.facts ?? []) console.log('     ', f.label + ':', f.value)
  if (i.examples?.length) console.log('      e.g.', i.examples.join(' ; '))
  if (i.advice) console.log('      >', i.advice.slice(0, 100))
}
console.log('notes', report.notes, `${report.ms}ms`)
const d = await db.drivers({ datasetId: ds.id, measure: 'profit', agg: 'sum', filters: [] })
console.log(d.map(x => x.dimension + ' ' + x.explained.toFixed(3)).join(', '))
process.exit(0)


