// Data-layer check for multi-sheet Excel import: node --experimental-strip-types scripts/smoke-excel.mts
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import ExcelJS from 'exceljs'
import * as db from '../src/main/db.ts'
import * as excel from '../src/main/excel.ts'
import { pinMatches } from '../src/renderer/src/lib/state.ts'

const dir = await mkdtemp(join(tmpdir(), 'sightline-excel-'))
const day = (m: number, d: number): Date => new Date(Date.UTC(2024, m - 1, d))
const base = { timeBin: 'month', agg: 'sum', filters: [], limit: 30 } as const

async function save(name: string, build: (wb: ExcelJS.Workbook) => void): Promise<string> {
  const wb = new ExcelJS.Workbook()
  build(wb)
  const path = join(dir, name)
  await wb.xlsx.writeFile(path)
  return path
}

try {
  // --- multi-sheet workbook: clean sheet, sheet with title rows, empty sheet, hidden sheet -------------------------
  const multi = await save('multi.xlsx', (wb) => {
    const sales = wb.addWorksheet('Sales')
    sales.addRow(['order_date', 'region', 'amount'])
    sales.addRows([[day(1, 5), 'East', 10], [day(1, 20), 'West', 20], [day(2, 3), 'East', 30], [day(2, 9), 'West', 40], [day(3, 1), 'East', 50]])
    const costs = wb.addWorksheet('Costs')
    costs.addRow(['Q1 cost report'])
    costs.addRow(['Prepared by finance'])
    costs.addRow([])
    costs.addRow(['day', 'cost_center', 'cost', 'stamp'])
    costs.addRows([
      [day(1, 2), 'ops', 5, new Date(Date.UTC(2024, 0, 2, 9, 30))],
      [day(1, 3), 'ops', 6, new Date(Date.UTC(2024, 0, 3, 10, 15))],
      [day(1, 4), 'hr', 7, new Date(Date.UTC(2024, 0, 4, 11, 45))],
      [day(1, 5), 'hr', 8, new Date(Date.UTC(2024, 0, 5, 12, 0))]
    ])
    wb.addWorksheet('Empty')
    const scratch = wb.addWorksheet('Scratch', { state: 'hidden' })
    scratch.addRow(['a', 'b'])
    scratch.addRow([1, 2])
  })

  const book = await excel.listSheets(multi)
  assert.deepEqual(book.sheets.map((s) => s.name), ['Sales', 'Costs', 'Empty', 'Scratch'])
  const [sales, costs, empty, scratch] = book.sheets
  assert.equal(sales.rowCount, 5)
  assert.equal(sales.headerRow, 1)
  assert.deepEqual(sales.warnings, [])
  assert.equal(costs.headerRow, 4, 'title rows above the header are skipped')
  assert.equal(costs.rowCount, 4)
  assert.ok(costs.warnings.some((w) => /Rows 1–3 above the header/.test(w)), costs.warnings.join('|'))
  assert.equal(empty.rowCount, 0)
  assert.ok(scratch.hidden && !sales.hidden)
  assert.deepEqual(costs.preview[0], { row: 1, cells: ['Q1 cost report', '', '', ''] })
  assert.equal(excel.needsSheetChoice(book), true)
  console.log('list ok:', book.sheets.map((s) => `${s.name}(${s.rowCount} rows, header ${s.headerRow})`).join(', '))

  // each chosen sheet becomes its own dataset, named "file / Sheet", and charts independently
  const dsSales = await db.importFile(multi, { name: 'Sales' })
  const dsCosts = await db.importFile(multi, { name: 'Costs' })
  excel.releaseWorkbook()
  assert.equal(dsSales.name, 'multi.xlsx / Sales')
  assert.equal(dsCosts.name, 'multi.xlsx / Costs')
  assert.equal(dsSales.sheet, 'Sales')
  assert.equal(dsCosts.sheetIndex, 1)
  assert.notEqual(dsSales.id, dsCosts.id)
  assert.equal(dsSales.rowCount, 5)
  assert.equal(dsCosts.rowCount, 4)
  // `.coded` columns are numeric codes Sightline derives for text columns, not part of the sheet.
  assert.deepEqual(dsCosts.columns.filter((c) => !c.coded).map((c) => c.name), ['day', 'cost_center', 'cost', 'stamp'])
  // midnight timestamps narrow to DATE on every sheet; real timestamps stay timestamps
  assert.equal(dsSales.columns.find((c) => c.name === 'order_date')?.type, 'DATE')
  assert.equal(dsCosts.columns.find((c) => c.name === 'day')?.type, 'DATE')
  assert.equal(dsCosts.columns.find((c) => c.name === 'stamp')?.type, 'TIMESTAMP')
  const bySales = await db.chart({ ...base, datasetId: dsSales.id, chart: 'bar', x: 'region', y: 'amount' })
  const byCosts = await db.chart({ ...base, datasetId: dsCosts.id, chart: 'bar', x: 'cost_center', y: 'cost' })
  assert.deepEqual(bySales.rows.map((r) => [r.x, r.y]), [['East', 90], ['West', 60]])
  assert.deepEqual(byCosts.rows.map((r) => [r.x, r.y]), [['hr', 15], ['ops', 11]])
  const line = await db.chart({ ...base, datasetId: dsSales.id, chart: 'line', x: 'order_date', y: 'amount' })
  assert.equal(line.rows.length, 3)
  console.log('import + independent charts ok:', JSON.stringify(bySales.rows.map((r) => [r.x, r.y])), JSON.stringify(byCosts.rows.map((r) => [r.x, r.y])))

  // explicit header row; a blank header row snaps to the next non-empty row
  const explicit = await db.importFile(multi, { name: 'Costs', headerRow: 4 })
  assert.deepEqual(explicit.columns.filter((c) => !c.coded).map((c) => c.name), ['day', 'cost_center', 'cost', 'stamp'])
  const snapped = await db.importFile(multi, { name: 'Costs', headerRow: 3 })
  assert.equal(snapped.rowCount, 4)
  assert.ok(snapped.warnings?.some((w) => /Row 3 is blank/.test(w)), String(snapped.warnings))
  const hdr1 = await db.importFile(multi, { name: 'Costs', headerRow: 2 })
  assert.equal(hdr1.columns.filter((c) => !c.coded).length, 4, 'header row 2 still yields the table width')
  await assert.rejects(db.importFile(multi, { name: 'Costs', headerRow: 99 }), /no data/)
  await assert.rejects(db.importFile(multi, { name: 'Nope' }), /no sheet named/)
  await assert.rejects(db.importFile(multi, { name: 'Empty' }), /no data/)
  const hidden = await db.importFile(multi, { name: 'Scratch' })
  assert.equal(hidden.rowCount, 1)
  console.log('header row options ok:', snapped.warnings?.[0])

  // without a choice the first visible sheet with data is read, like before
  const first = await db.importFile(multi)
  assert.equal(first.name, 'multi.xlsx')
  assert.equal(first.sheet, 'Sales')
  assert.equal(first.sheetIndex, 0)

  // --- merged cells and multi-row headers are reported, not imported silently ---------------------------------------
  const merged = await save('merged.xlsx', (wb) => {
    const ws = wb.addWorksheet('Merged')
    ws.addRow(['Region', 'Revenue', null])
    ws.addRow([null, '2023', '2024'])
    ws.addRows([['East', 10, 12], ['West', 20, 22], ['North', 30, 32], [null, 40, 42]])
    ws.mergeCells('A1:A2')
    ws.mergeCells('B1:C1')
    ws.mergeCells('A5:A6')
  })
  const mBook = await excel.listSheets(merged)
  const w = mBook.sheets[0].warnings.join('\n')
  assert.match(w, /Merged cells in the header \(A1:A2, B1:C1\)/)
  assert.match(w, /1 merged range in the data \(A5:A6\)/)
  assert.match(w, /header may span several rows: row 2/)
  const mDs = await db.importFile(merged)
  assert.deepEqual(mDs.warnings?.slice(0, 3), mBook.sheets[0].warnings, 'import reports what the picker showed')
  assert.ok(mDs.warnings?.some((x) => /Duplicate column names \(Revenue\)/.test(x)))
  assert.deepEqual(mDs.columns.filter((c) => !c.coded).map((c) => c.name), ['Region', 'Revenue', 'Revenue_1'])
  console.log('merged / multi-row header warnings ok:\n  - ' + (mDs.warnings ?? []).join('\n  - '))

  // --- single-sheet workbooks behave as before (no picker); title rows above the header are skipped and reported ----
  const single = await save('single.xlsx', (wb) => {
    const ws = wb.addWorksheet('Report')
    ws.addRow(['Monthly report'])
    ws.addRow([])
    ws.addRow(['month', 'units'])
    ws.addRows([[day(1, 1), 3], [day(2, 1), 4], [day(3, 1), 5]])
  })
  const sBook = await excel.listSheets(single)
  assert.equal(excel.needsSheetChoice(sBook), false)
  const sDs = await db.importFile(single)
  assert.equal(sDs.name, 'single.xlsx')
  assert.deepEqual(sDs.columns.filter((c) => !c.coded).map((c) => `${c.name}:${c.type}`), ['month:DATE', 'units:BIGINT'])
  assert.equal(sDs.rowCount, 3)
  assert.ok(sDs.warnings?.some((w) => /Skipped rows 1–2/.test(w)), String(sDs.warnings))

  // a data sheet that is not first, with an empty one before it, still imports without asking
  const late = await save('late.xlsx', (wb) => {
    wb.addWorksheet('Blank')
    const ws = wb.addWorksheet('Data')
    ws.addRow(['k', 'v'])
    ws.addRow(['a', 1])
  })
  const lBook = await excel.listSheets(late)
  assert.equal(excel.needsSheetChoice(lBook), false)
  const lDs = await db.importFile(late)
  assert.equal(lDs.sheet, 'Data')
  assert.equal(lDs.sheetIndex, 1)
  await assert.rejects(db.importFile(await save('blank.xlsx', (wb) => void wb.addWorksheet('S'))), /no data/)

  // an all-numeric header row must still be read as the header (read_csv header=true) and be flagged
  const numHdr = await save('numhdr.xlsx', (wb) => {
    const ws = wb.addWorksheet('Years')
    ws.addRow([2020, 2021, 2022])
    ws.addRows([[1, 2, 3], [4, 5, 6]])
  })
  const nDs = await db.importFile(numHdr)
  assert.deepEqual(nDs.columns.filter((c) => !c.coded).map((c) => c.name), ['2020', '2021', '2022'])
  assert.equal(nDs.rowCount, 2)
  assert.ok(nDs.warnings?.some((w) => /looks like data/.test(w)))

  // blank margin columns are trimmed; blank header cells get names
  const margin = await save('margin.xlsx', (wb) => {
    const ws = wb.addWorksheet('M')
    ws.addRow([null, 'a', null, 'c'])
    ws.addRow([null, 1, 2, 3])
  })
  const mgDs = await db.importFile(margin)
  assert.deepEqual(mgDs.columns.filter((c) => !c.coded).map((c) => c.name), ['a', 'column_2', 'c'])
  assert.ok(mgDs.warnings?.some((w) => /1 header cell was blank/.test(w)))

  // --- non-Excel files are untouched ---------------------------------------------------------------------------------
  const csv = await db.importFile(fileURLToPath(new URL('../sample-data/retail-orders.csv', import.meta.url)))
  assert.equal(csv.name, 'retail-orders.csv')
  assert.equal(csv.sheet, undefined)
  assert.equal(csv.warnings, undefined)

  // --- pins: keyed by (path, sheet); pins saved before sheets existed still find the first sheet ---------------------
  const oldPin = { path: multi }
  assert.equal(pinMatches(oldPin, dsSales), true, 'old pin finds the first sheet')
  assert.equal(pinMatches(oldPin, dsCosts), false, 'old pin must not follow another sheet')
  assert.equal(pinMatches({ path: multi, sheet: 'Costs' }, dsCosts), true)
  assert.equal(pinMatches({ path: multi, sheet: 'Costs' }, dsSales), false)
  assert.equal(pinMatches(oldPin, csv), false)
  assert.equal(pinMatches({ path: csv.path }, csv), true, 'non-Excel pins unchanged')
  assert.equal(pinMatches({ path: multi, sheet: 'Sales' }, first), true, 'direct first-sheet import matches new pins')
  assert.equal(pinMatches(oldPin, first), true)
  console.log('pin matching ok')

  console.log('ALL OK')
} finally {
  excel.releaseWorkbook()
  await rm(dir, { recursive: true, force: true })
}
process.exit(0)
