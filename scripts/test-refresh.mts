// Refresh a dataset from disk (#50) against real DuckDB (and real Excel files): same id, new data, calculated fields kept
// where they still work, old data intact on every failure. node --experimental-strip-types scripts/test-refresh.mts
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readdir, rm, writeFile } from 'node:fs/promises'
import { register } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import ExcelJS from 'exceljs'

// The sources import each other without extensions (bundler style); teach plain node to find the .ts files.
register(
  'data:text/javascript,' +
    encodeURIComponent(`export async function resolve(s, c, next) {
      try { return await next(s, c) } catch (e) { if (s.startsWith('.')) return next(s + '.ts', c); throw e }
    }`)
)

const db = await import('../src/main/db.ts')
const calc = await import('../src/main/calcFields.ts')
const joins = await import('../src/main/join.ts')
const { refreshDataset } = await import('../src/main/refresh.ts')
const { ImportCanceledError } = await import('../src/shared/import.ts')
type ChartSpec = import('../src/shared/types.ts').ChartSpec
type RefreshResult = import('../src/shared/types.ts').RefreshResult

// The system temp folder is shared with other tests, so check for leftover Excel temp folders in a private one.
const root = await mkdtemp(join(tmpdir(), 'sl-refresh-'))
const dir = join(root, 'data')
const scratch = join(root, 'tmp')
await mkdir(dir)
await mkdir(scratch)
for (const v of ['TEMP', 'TMP', 'TMPDIR']) process.env[v] = scratch

let checks = 0
const ok = (name: string): void => {
  checks++
  console.log('ok  ', name)
}
const objects = async (): Promise<string[]> =>
  [
    ...(await db.run('SELECT table_name n FROM duckdb_tables()')).map((r) => String(r.n)),
    ...(await db.run('SELECT view_name n FROM duckdb_views() WHERE NOT internal')).map((r) => String(r.n))
  ].sort()
const good = (r: RefreshResult): Extract<RefreshResult, { ok: true }> => {
  assert.ok(r.ok, r.ok ? '' : `refresh failed: ${r.error}`)
  return r
}
const bad = (r: RefreshResult): Extract<RefreshResult, { ok: false }> => {
  assert.ok(!r.ok, 'refresh should have failed')
  return r as Extract<RefreshResult, { ok: false }>
}
const bar = (id: string, over: Partial<ChartSpec>): ChartSpec => ({ datasetId: id, chart: 'bar', timeBin: 'month', agg: 'sum', filters: [], limit: 30, ...over })

const csv = (rows: string[][]): string => rows.map((r) => r.join(',')).join('\n') + '\n'
const HEAD = ['order_id', 'region', 'segment', 'sales', 'cost', 'qty']
const base = [HEAD, ['1', 'West', 'Retail', '100', '60', '2'], ['2', 'East', 'Retail', '200', '120', '4'], ['3', 'West', 'Online', '300', '150', '1'], ['4', 'East', 'Online', '50', '70', '5']]

try {
  // --- AC-50.1: a CSV refresh keeps the id, swaps the table and shows the new data ------------------------------------------------
  const file = join(dir, 'orders.csv')
  await writeFile(file, csv(base))
  const first = await db.importFile(file)
  const id = first.id
  assert.equal(first.rowCount, 4)
  const oldTable = db.get(id).table
  const before = await db.profile(id)
  assert.equal(before.rowCount, 4)
  assert.ok(db.get(id).profile, 'the profile is cached')
  const known = await objects()
  assert.ok(known.includes(oldTable))

  await writeFile(file, csv([...base, ['5', 'North', 'Retail', '400', '100', '3'], ['6', 'North', 'Online', '10', '5', '9']]))
  const r1 = good(await refreshDataset(id))
  assert.equal(r1.dataset.id, id, 'same dataset id')
  assert.equal(r1.dataset.rowCount, 6)
  assert.equal(r1.dataset.name, 'orders.csv')
  assert.equal(r1.dataset.path, file)
  assert.deepEqual(r1.changes, { added: [], removed: [], retyped: [] })
  assert.deepEqual(db.loadedDatasets().map((d) => d.id), [id], 'no second dataset')
  const after = await db.profile(id)
  assert.equal(after.rowCount, 6, 'the cached profile was reset')
  assert.equal(after.columns.find((c) => c.name === 'sales')?.max, 400)
  const names = await objects()
  assert.ok(!names.includes(oldTable), `old table ${oldTable} is gone`)
  assert.deepEqual(names.filter((n) => !n.startsWith('t_')), [])
  assert.equal(names.filter((n) => !n.endsWith('_calc')).length, 1, 'exactly one table remains')
  const chart = await db.chart(bar(id, { x: 'region', y: 'sales' }))
  assert.equal(chart.rows.length, 3, 'the new region shows in a chart')
  ok('AC-50.1 CSV refresh: same id, rowCount 4 → 6, profile reset, old table and view gone, chart sees the new region')

  // --- AC-50.2: calculated fields and text codes -------------------------------------------------------------------------------------
  const set = await calc.setCalculatedFields(id, [
    { name: 'margin', expression: 'sales - cost' },
    { name: 'margin2', expression: 'margin * 2' },
    { name: 'doubled', expression: 'sales * 2' }
  ])
  assert.ok(set.ok)
  assert.ok(db.get(id).columns.some((c) => c.name === 'margin2'))
  // Same columns, new data: every field still evaluates, and the new region got a code.
  await writeFile(file, csv([...base, ['5', 'North', 'Retail', '400', '100', '3'], ['6', 'North', 'Online', '10', '5', '9'], ['7', 'South', 'Online', '75', '25', '2'], ['8', 'South', 'Retail', '5', '2', '1']]))
  const r2 = good(await refreshDataset(id))
  assert.equal(r2.dataset.rowCount, 8)
  assert.deepEqual(r2.calcFailures, [])
  assert.deepEqual(r2.calcFields.map((f) => f.name), ['margin', 'margin2', 'doubled'], 'all three came back, in order')
  const regionCode = r2.dataset.columns.find((c) => c.name === 'region #')
  assert.deepEqual([...(regionCode?.coded?.labels ?? [])].sort(), ['East', 'North', 'South', 'West'], 'text-as-number codes were regenerated for the new data')
  assert.ok(r2.dataset.columns.find((c) => c.name === 'margin')?.calculated)
  const m = await db.chart(bar(id, { x: 'region', y: 'margin2' }))
  assert.equal(m.rows.length, 4)
  assert.equal(calc.calculatedFieldsOf(db.get(id)).length, 3)
  ok('AC-50.2a calculated fields re-applied on the new data (3 of 3), codes regenerated with the new region labels')

  // Now the input column of two of them vanishes: they are reported with a reason, the independent one still works.
  const noCost = [HEAD.filter((h) => h !== 'cost'), ...base.slice(1).map((r) => r.filter((_, i) => i !== 4))]
  await writeFile(file, csv(noCost))
  const r3 = good(await refreshDataset(id))
  assert.deepEqual(r3.calcFailures.map((f) => f.name), ['margin', 'margin2'], 'margin lost its input, margin2 reads margin')
  assert.ok(r3.calcFailures.every((f) => f.error.length > 0 && !f.error.includes('\n')), 'each failure has a one-line reason')
  assert.deepEqual(r3.calcFields, [{ name: 'doubled', expression: 'sales * 2' }])
  assert.deepEqual(r3.changes.removed, ['cost'])
  assert.deepEqual(r3.changes.added, [])
  const cols3 = r3.dataset.columns.map((c) => c.name)
  assert.ok(cols3.includes('doubled') && !cols3.includes('margin') && !cols3.includes('cost'))
  const d3 = await db.chart(bar(id, { x: 'region', y: 'doubled' }))
  assert.ok(d3.rows.length > 0, 'the surviving calculated field still charts')
  await assert.rejects(() => db.chart(bar(id, { x: 'region', y: 'margin' })), /Unknown/)
  ok(`AC-50.2b a vanished input is reported (${r3.calcFailures.map((f) => `${f.name}: ${f.error}`).join(' | ')}); the other field still works`)

  // --- AC-50.3: structured change report; a missing or unreadable file keeps the old data ---------------------------------------------------
  await writeFile(file, csv([['order_id', 'region', 'segment', 'sales', 'qty', 'channel'], ['1', 'West', 'Retail', 'n/a', 'x', 'Web'], ['2', 'East', 'Online', '5', 'y', 'Store']]))
  const r4 = good(await refreshDataset(id))
  assert.deepEqual(r4.changes.added, ['channel'])
  assert.deepEqual(r4.changes.removed, [])
  assert.deepEqual(r4.changes.retyped.map((c) => c.name).sort(), ['qty', 'sales'])
  assert.ok(r4.changes.retyped.every((c) => c.from !== c.to))
  ok(`AC-50.3a change report: added [channel], retyped ${JSON.stringify(r4.changes.retyped)}`)

  const stable = db.get(id)
  const snapshotRows = stable.rowCount
  const snapshotTable = stable.table
  const snapshotObjects = await objects()
  await rm(file)
  const gone = bad(await refreshDataset(id))
  assert.equal(gone.canceled, false)
  assert.match(gone.error, /^Could not refresh orders\.csv: the file is no longer at .*orders\.csv\. The data on screen is unchanged\.$/)
  assert.ok(!gone.error.includes('\n'))
  assert.equal(db.get(id), stable, 'the same dataset object is still registered')
  assert.equal(db.get(id).rowCount, snapshotRows)
  assert.equal(db.get(id).table, snapshotTable)
  assert.deepEqual(await objects(), snapshotObjects, 'nothing was added or dropped')
  assert.ok((await db.chart(bar(id, { x: 'region' , agg: 'count' }))).rows.length > 0, 'the old data still charts')
  ok(`AC-50.3b deleted file: ${gone.error}`)

  // A file that exists but cannot be read as the format it claims.
  const pq = join(dir, 'p.parquet')
  await db.run(`COPY (SELECT i AS a, 'x' || i AS b FROM range(10) t(i)) TO '${pq.replace(/\\/g, '/')}' (FORMAT parquet)`)
  const pds = await db.importFile(pq)
  await writeFile(pq, 'this is not a parquet file at all')
  const broken = bad(await refreshDataset(pds.id))
  assert.match(broken.error, /^Could not refresh p\.parquet: .+\. The data on screen is unchanged\.$/)
  assert.ok(!broken.error.includes('\n'))
  assert.equal(db.get(pds.id).rowCount, 10)
  assert.equal((await db.profile(pds.id)).rowCount, 10)
  assert.deepEqual((await objects()).filter((n) => n.startsWith('t_') && !snapshotObjects.includes(n)).length, 1, 'only the parquet dataset table was added (no half-built table)')
  ok(`AC-50.3c unreadable file: ${broken.error}`)

  // A folder in place of the file is not a file.
  const folderCsv = join(dir, 'folder.csv')
  await writeFile(folderCsv, csv(base))
  const fds = await db.importFile(folderCsv)
  await rm(folderCsv)
  await mkdir(folderCsv)
  assert.match(bad(await refreshDataset(fds.id)).error, /cannot be read/)
  assert.equal(db.get(fds.id).rowCount, 4)
  ok('AC-50.3d a folder where the file was is refused, old data kept')

  // --- Cancel and concurrency ---------------------------------------------------------------------------------------------------------
  const live = join(dir, 'live.csv')
  await writeFile(live, csv(base))
  const lds = await db.importFile(live)
  await writeFile(live, csv([...base, ['9', 'West', 'Retail', '1', '1', '1']]))
  const ac = new AbortController()
  ac.abort()
  const canceled = bad(await refreshDataset(lds.id, (p, s, o) => db.importFile(p, s, { ...o, signal: ac.signal })))
  assert.equal(canceled.canceled, true)
  assert.match(canceled.error, /canceled\. The data on screen is unchanged/)
  assert.equal(db.get(lds.id).rowCount, 4)
  await db.importsSettled()
  // Two refreshes of one dataset at once: the second is refused, the first completes.
  let release: () => void = () => undefined
  const gate = new Promise<void>((r) => (release = r))
  const slow = refreshDataset(lds.id, async (p, s, o) => {
    await gate
    return db.importFile(p, s, o)
  })
  const second = bad(await refreshDataset(lds.id))
  assert.match(second.error, /already being refreshed/)
  release()
  assert.equal(good(await slow).dataset.rowCount, 5)
  ok('refresh: cancel keeps the old data; a second refresh of the same dataset while one runs is refused')

  // Closed while it was loading: it must not come back.
  const closing = join(dir, 'closing.csv')
  await writeFile(closing, csv(base))
  const cds = await db.importFile(closing)
  const closedTable = db.get(cds.id).base ?? db.get(cds.id).table
  const objectsBefore = await objects()
  const afterClose = bad(
    await refreshDataset(cds.id, (p, s, o) =>
      db.importFile(p, s, {
        ...o,
        prepare: async (fresh) => {
          await db.closeDataset(cds.id)
          await o.prepare?.(fresh)
        }
      })
    )
  )
  assert.match(afterClose.error, /was closed/)
  assert.ok(!db.loadedDatasets().some((d) => d.id === cds.id), 'a dataset closed during a refresh stays closed')
  assert.deepEqual(await objects(), objectsBefore.filter((n) => n !== closedTable && n !== `${closedTable}_calc`), 'only the closed dataset\'s own table went; the half-built one is gone too')
  ok('refresh: a dataset closed while it reloads stays closed and leaves nothing behind')

  // --- Joined datasets are snapshots: they keep working, with the old rows ---------------------------------------------------------------------
  const people = join(dir, 'people.csv')
  await writeFile(people, csv([['order_id', 'rep'], ['1', 'Ann'], ['2', 'Bo'], ['3', 'Cy'], ['4', 'Di']]))
  const jl = join(dir, 'jl.csv')
  await writeFile(jl, csv(base))
  const pj = await db.importFile(people)
  const lj = await db.importFile(jl)
  const joined = await joins.createJoin({ type: 'inner', left: lj.path, right: pj.path, keys: [{ left: 'order_id', right: 'order_id' }] })
  assert.equal(joined.rowCount, 4)
  await writeFile(jl, csv(base.slice(0, 3)))
  assert.equal(good(await refreshDataset(lj.id)).dataset.rowCount, 2)
  assert.equal(db.get(joined.id).rowCount, 4, 'the join is a snapshot: it still has the rows from before')
  assert.equal((await db.profile(joined.id)).rowCount, 4)
  const asJoin = bad(await refreshDataset(joined.id))
  assert.match(asJoin.error, /snapshot/)
  ok('joined dataset keeps working after one of its inputs is refreshed; refreshing the join itself is refused with a reason')

  // --- Unknown id ------------------------------------------------------------------------------------------------------------------------------
  assert.match(bad(await refreshDataset('ds9999')).error, /no longer loaded/)
  ok('an unknown dataset id answers with an error, nothing thrown')

  // --- AC-50.4: Excel keeps worksheet and header row; a missing sheet keeps the old data --------------------------------------------------------
  const xlsx = join(dir, 'book.xlsx')
  const write = async (sheets: { name: string; rows: (string | number)[][] }[]): Promise<void> => {
    const wb = new ExcelJS.Workbook()
    for (const s of sheets) {
      const ws = wb.addWorksheet(s.name)
      for (const r of s.rows) ws.addRow(r)
    }
    await wb.xlsx.writeFile(xlsx)
  }
  const title = [['Quarterly report'], ['generated by a tool']]
  const hdr = ['region', 'sales', 'units']
  await write([
    { name: 'Notes', rows: [['nothing here']] },
    { name: 'Data', rows: [...title, hdr, ['West', 100, 1], ['East', 200, 2]] },
    { name: 'Other', rows: [['k', 'v'], ['a', 1]] }
  ])
  const xds = await db.importFile(xlsx, { name: 'Data', headerRow: 3 })
  assert.equal(xds.rowCount, 2)
  assert.equal(xds.headerRow, 3)
  assert.equal(xds.name, 'book.xlsx / Data')
  await write([
    { name: 'Notes', rows: [['nothing here']] },
    { name: 'Data', rows: [...title, [...hdr, 'margin'], ['West', 100, 1, 0.1], ['East', 200, 2, 0.2], ['East', 50, 3, 0.3]] },
    { name: 'Other', rows: [['k', 'v'], ['a', 1]] }
  ])
  const rx = good(await refreshDataset(xds.id))
  assert.equal(rx.dataset.rowCount, 3, 'the same sheet and header row were re-read (row 3 is still the header)')
  assert.equal(rx.dataset.sheet, 'Data')
  assert.equal(rx.dataset.headerRow, 3)
  assert.equal(rx.dataset.name, 'book.xlsx / Data', 'the name does not grow another sheet suffix')
  assert.deepEqual(rx.changes.added, ['margin'])
  ok('AC-50.4a Excel: sheet "Data" with header row 3 re-read, new column reported, name unchanged')

  // A sheet opened without a choice (first sheet with data) also keeps its sheet.
  const xplain = join(dir, 'plain.xlsx')
  const wbp = new ExcelJS.Workbook()
  const wsp = wbp.addWorksheet('Sales')
  for (const r of [['a', 'b'], [1, 2]]) wsp.addRow(r)
  await wbp.xlsx.writeFile(xplain)
  const pds2 = await db.importFile(xplain)
  assert.equal(pds2.name, 'plain.xlsx')
  const wbp2 = new ExcelJS.Workbook()
  const wsp2 = wbp2.addWorksheet('Sales')
  for (const r of [['a', 'b'], [1, 2], [3, 4]]) wsp2.addRow(r)
  await wbp2.xlsx.writeFile(xplain)
  const rp = good(await refreshDataset(pds2.id))
  assert.equal(rp.dataset.rowCount, 2)
  assert.equal(rp.dataset.name, 'plain.xlsx')
  ok('AC-50.4b Excel opened without a sheet choice: refresh re-reads the same sheet, name unchanged')

  // The sheet is gone.
  const before5 = db.get(xds.id)
  await write([{ name: 'Notes', rows: [['nothing here']] }, { name: 'Other', rows: [['k', 'v'], ['a', 1]] }])
  const noSheet = bad(await refreshDataset(xds.id))
  assert.match(noSheet.error, /^Could not refresh book\.xlsx \/ Data: The workbook has no sheet named "Data"\. The data on screen is unchanged\.$/)
  assert.equal(db.get(xds.id), before5)
  assert.equal(db.get(xds.id).rowCount, 3)
  assert.equal((await db.profile(xds.id)).rowCount, 3)
  ok(`AC-50.4c Excel sheet removed: ${noSheet.error}`)

  // No Excel temp folder is left behind by any of the above (success, failure, cancel).
  await db.importsSettled()
  assert.deepEqual(await readdir(scratch), [], 'no leftover temp folder')
  ok('no leftover Excel temp folders after refreshes that succeeded, failed or were cancelled')

  // --- A chart reading the old table while it is replaced (the old table is dropped after the swap) -----------------------------------------------
  const bigFile = join(dir, 'big.csv')
  await db.run(`COPY (SELECT i AS id, i % 7 AS g, random() AS r FROM range(3000000) t(i)) TO '${bigFile.replace(/\\/g, '/')}' (HEADER)`)
  const bds = await db.importFile(bigFile)
  const oldBig = db.get(bds.id).table
  // A query that keeps reading the old table for a few seconds (a cross product with a small range), calibrated alone first.
  const heavy = `SELECT g, sum(sqrt(r + x))::DOUBLE s FROM ${oldBig}, range(5000) t(x) GROUP BY g`
  const tCalibrate = performance.now()
  await db.run(heavy)
  const alone = performance.now() - tCalibrate
  console.log(`info the chart query alone takes ${alone.toFixed(0)} ms`)
  const tStart = performance.now()
  let chartDone = 0
  const longChart = db.cancellable('test:long', () => db.run(heavy)).then(
    () => {
      chartDone = performance.now() - tStart
      return 'finished'
    },
    (e: unknown) => {
      chartDone = performance.now() - tStart
      return `failed: ${e instanceof Error ? e.message.split('\n')[0] : String(e)}`
    }
  )
  await new Promise((r) => setTimeout(r, 30))
  await db.run(`COPY (SELECT i AS id, i % 7 AS g, random() AS r FROM range(3100000) t(i)) TO '${bigFile.replace(/\\/g, '/')}' (HEADER)`)
  const rb = good(await refreshDataset(bds.id))
  const refreshDone = performance.now() - tStart
  const stillReading = chartDone === 0
  const settled = await longChart
  const leftover = (await objects()).includes(oldBig)
  console.log(`info refresh finished at ${refreshDone.toFixed(0)} ms (${stillReading ? 'the chart was still reading the old table' : 'chart had already finished'}); chart ${settled} at ${chartDone.toFixed(0)} ms; old table ${leftover ? 'STILL THERE (leaked)' : 'dropped'}`)
  assert.equal(rb.dataset.rowCount, 3_100_000)
  assert.ok(stillReading, 'the chart query must overlap the swap for this check to mean anything (raise the range)')
  assert.ok(!leftover, 'the old table is dropped even when a chart was reading it')
  ok(`refresh while a chart query reads the old table: refresh succeeds, old table dropped, the reader ${settled}`)

  // Not used by any of the above; keeps the unused-import check honest.
  assert.ok(new ImportCanceledError() instanceof Error)
  console.log(`\n${checks} checks passed`)
} finally {
  await db.importsSettled()
  await rm(root, { recursive: true, force: true }).catch(() => undefined)
}
