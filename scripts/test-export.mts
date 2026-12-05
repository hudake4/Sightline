// Data export: CSV and Excel files for chart results, filtered dataset rows and the findings list.
// node --experimental-strip-types scripts/test-export.mts
// EXPORT_BIG=1 adds a run past Excel's real row limit (about a minute, 1.1 million rows).
import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { register } from 'node:module'
import { fileURLToPath } from 'node:url'
import type { ChartSpec, Insight } from '../src/shared/types.ts'

// Some renderer sources import each other without extensions (bundler style); teach plain node to find the .ts files.
register(
  'data:text/javascript,' +
    encodeURIComponent(`export async function resolve(s, c, next) {
      try { return await next(s, c) } catch (e) { if (s.startsWith('.')) return next(s + '.ts', c); throw e }
    }`)
)
const db = await import('../src/main/db.ts')
const ex = await import('../src/main/exportData.ts')
const { insights } = await import('../src/main/insights.ts')
const { setCalculatedFields } = await import('../src/main/calcFields.ts')
const { insightsTable } = await import('../src/shared/insightExport.ts')
const { dictionariesFor, resultTableData } = await import('../src/renderer/src/lib/resultTable.ts')
const { default: ExcelJS } = await import('exceljs')

const dir = mkdtempSync(join(tmpdir(), 'sightline-export-'))
const out = (name: string): string => join(dir, name)
const text = (file: string): string => readFileSync(file, 'utf8')
let passed = 0
const test = async (name: string, fn: () => Promise<void> | void): Promise<void> => {
  try {
    await fn()
    passed++
    console.log('ok  ', name)
  } catch (e) {
    console.error('FAIL', name)
    throw e
  }
}
/** The CSV read back by DuckDB, every field as text (an independent parser from the one that wrote it). */
const readCsv = (file: string): Promise<Record<string, unknown>[]> => db.run(`SELECT * FROM read_csv(${db.lit(file)}, all_varchar = true, header = true)`)
const sheet = async (file: string): Promise<import('exceljs').Worksheet> => {
  const book = new ExcelJS.Workbook()
  await book.xlsx.readFile(file)
  return book.worksheets[0]
}
const grid = (ws: import('exceljs').Worksheet): unknown[][] => {
  const rows: unknown[][] = []
  ws.eachRow({ includeEmpty: true }, (row) => rows.push((row.values as unknown[]).slice(1)))
  return rows
}
const q = (s: string): string => `"${s.replace(/"/g, '""')}"`

// ---------------------------------------------------------------------------
// Fixture: awkward text, nulls, a code column ("segment") and column names that need escaping.
// ---------------------------------------------------------------------------
const header = ['id', 'name', 'note', 'amount', 'seen', 'segment', 'flag', 'we"ird', '=evil']
const data: (string | null)[][] = [
  ['1', 'Smith, Jane', 'line1\nline2', '10.5', '2024-01-05', 'A', 'true', 'x', '1'],
  ['2', 'O"Brien', 'say "hi"', '-3', '2024-02-10', 'B', 'false', 'y', '2'],
  ['3', 'Zoë 日本語 ☕ café', null, null, null, 'A', 'true', 'x', '3'],
  ['4', '=1+1', '+SUM(A1)', '0', '2024-03-01', 'A', 'true', 'y', '4'],
  ['5', '-cmd', '@x', '7', null, 'B', 'true', 'x', '5'],
  ['6', '\tindented', '\rcarriage', '8', '2024-04-01', 'B', 'false', 'y', '6'],
  ['7', 'plain', 'it\'s fine', '9', '2024-05-01', 'A', 'true', 'x', '7'],
  ['8', 'hello', 'ok', '1', '2024-06-01', 'A', 'false', 'y', '8']
]
const fixture = out('fixture.csv')
writeFileSync(fixture, [header.map(q).join(','), ...data.map((r) => r.map((v) => (v === null ? '' : q(v))).join(','))].join('\n'))
const ds = await db.importFile(fixture)
const coded = ds.columns.filter((c) => c.coded).map((c) => c.name)
assert.deepEqual(coded.sort(), ['segment #', 'we"ird #'], 'the fixture has two automatic code columns')

// ---------------------------------------------------------------------------
// Dataset -> CSV
// ---------------------------------------------------------------------------
await test('CSV: quoting, commas, newlines, quotes and unicode survive a round trip', async () => {
  const file = out('all.csv')
  const r = await ex.exportDatasetFile(file, 'csv', ds.id, [])
  assert.equal(r.rows, 8)
  const raw = text(file)
  assert.ok(raw.startsWith('﻿'), 'starts with a byte order mark so Excel reads UTF-8')
  assert.ok(raw.includes('"Smith, Jane"'), 'comma is quoted')
  assert.ok(raw.includes('"O""Brien"'), 'quote is doubled')
  assert.ok(raw.includes('"line1\nline2"'), 'newline stays inside quotes')
  assert.ok(raw.includes('Zoë 日本語 ☕ café'), 'unicode is written as UTF-8')
  const rows = await readCsv(file)
  assert.equal(rows.length, 8)
  assert.equal(rows[0].name, 'Smith, Jane')
  assert.equal(rows[0].note, 'line1\nline2')
  assert.equal(rows[1].name, 'O"Brien')
  assert.equal(rows[1].note, 'say "hi"')
  assert.equal(rows[2].name, 'Zoë 日本語 ☕ café')
})

await test('CSV: nulls are empty fields and typed columns are not touched', async () => {
  const rows = await readCsv(out('all.csv'))
  assert.equal(rows[2].note, null)
  assert.equal(rows[2].amount, null)
  assert.equal(rows[2].seen, null)
  assert.equal(Number(rows[1].amount), -3, 'a negative number is a number, not a formula')
  assert.ok(!String(rows[1].amount).startsWith("'"), 'and is not prefixed')
  assert.equal(rows[0].seen, '2024-01-05')
  assert.equal(rows[0].flag, 'true')
})

await test('CSV: the automatic code columns are left out, calculated and escaped names stay', async () => {
  const raw = text(out('all.csv')).replace('﻿', '')
  assert.equal(raw.split('\n')[0], `id,name,note,amount,seen,segment,flag,"we""ird",'=evil`, 'header: escaped quote, neutralized =evil, no "segment #"')
  assert.ok(!raw.includes('segment #'))
})

await test('CSV: values that start like a formula get a leading apostrophe', async () => {
  const rows = await readCsv(out('all.csv'))
  assert.equal(rows[3].name, "'=1+1")
  assert.equal(rows[3].note, "'+SUM(A1)")
  assert.equal(rows[4].name, "'-cmd")
  assert.equal(rows[4].note, "'@x")
  assert.equal(rows[5].name, "'\tindented")
  assert.equal(rows[5].note, "'\rcarriage")
  assert.equal(rows[6].note, "it's fine", 'an apostrophe inside text is not a trigger')
  assert.equal(rows[0].name, 'Smith, Jane', 'ordinary text is unchanged')
  for (const r of rows) for (const v of Object.values(r)) assert.ok(typeof v !== 'string' || !/^[=+@\t\r]/.test(v), `unsafe cell ${JSON.stringify(v)}`)
})

await test('CSV: filters are applied (in, range, on a code column) and combine', async () => {
  const a = await ex.exportDatasetFile(out('a.csv'), 'csv', ds.id, [{ field: 'segment', op: 'in', values: ['B'] }])
  assert.equal(a.rows, 3)
  assert.deepEqual((await readCsv(out('a.csv'))).map((r) => r.id), ['2', '5', '6'])
  const b = await ex.exportDatasetFile(out('b.csv'), 'csv', ds.id, [{ field: 'amount', op: 'range', min: 1, max: 9 }, { field: 'segment #', op: 'in', values: ['1'] }])
  assert.deepEqual((await readCsv(out('b.csv'))).map((r) => r.id), ['7', '8'])
  assert.equal(b.rows, 2)
  const none = await ex.exportDatasetFile(out('none.csv'), 'csv', ds.id, [{ field: 'segment', op: 'in', values: ['Z'] }])
  assert.equal(none.rows, 0)
  assert.equal((await readCsv(out('none.csv'))).length, 0)
  assert.ok(text(out('none.csv')).includes('id,name'), 'a file with no rows still has its header')
})

await test('CSV: hostile filters are rejected or matched literally, never run', async () => {
  await assert.rejects(ex.exportDatasetFile(out('h1.csv'), 'csv', ds.id, [{ field: 'nope"; DROP TABLE t_1; --', op: 'in', values: ['A'] }]), /Unknown filter field/)
  const r = await ex.exportDatasetFile(out('h2.csv'), 'csv', ds.id, [{ field: 'segment', op: 'in', values: ["A'); DROP TABLE t_1; --"] }])
  assert.equal(r.rows, 0)
  assert.equal((await ex.exportDatasetFile(out('h3.csv'), 'csv', ds.id, [])).rows, 8, 'the data is still there')
  assert.ok(!existsSync(out('h1.csv')))
  await assert.rejects(ex.exportDatasetFile(out('h4.csv'), 'csv', 'ds999', []), /no longer loaded/)
})

await test('calculated fields are exported and the codes still are not', async () => {
  const res = await setCalculatedFields(ds.id, [{ name: 'double amount', expression: '[amount] * 2' }, { name: '=calc', expression: "'-' || [name]" }])
  assert.ok(res.ok, JSON.stringify(res))
  const file = out('calc.csv')
  await ex.exportDatasetFile(file, 'csv', ds.id, [{ field: 'segment', op: 'in', values: ['B'] }])
  const rows = await readCsv(file)
  assert.equal(Number(rows[0]['double amount']), -6)
  assert.equal(rows[0]["'=calc"], `'-O"Brien`, 'a calculated text starting with "-" is neutralized too')
  assert.ok(!Object.keys(rows[0]).some((k) => k.endsWith(' #')))
  assert.deepEqual(Object.keys(rows[0]).slice(-2), ['double amount', "'=calc"])
})

await test('paths: only absolute files with the right extension are written, nothing is left behind', async () => {
  await assert.rejects(ex.exportDatasetFile('relative.csv', 'csv', ds.id, []), /full file path/)
  await assert.rejects(ex.exportDatasetFile(out('wrong.txt'), 'csv', ds.id, []), /must end in \.csv/)
  await assert.rejects(ex.exportDatasetFile(join(dir, 'missing-folder', 'x.csv'), 'csv', ds.id, []), /the folder doesn't exist/)
  await assert.rejects(ex.exportTableFile(out('x.xlsx'), 'csv', { columns: [{ label: 'a' }], rows: [] }), /must end in \.csv/)
  const keep = out('keep.csv')
  writeFileSync(keep, 'precious')
  await assert.rejects(ex.exportDatasetFile(keep, 'csv', ds.id, [{ field: 'nope', op: 'in', values: ['1'] }]))
  assert.equal(text(keep), 'precious', 'a failed export does not damage the file it would have replaced')
  assert.deepEqual(readdirSync(dir).filter((f) => f.endsWith('.part') || f.endsWith('.part.csv')), [], 'no temporary files remain')
})

// ---------------------------------------------------------------------------
// Tables from the UI
// ---------------------------------------------------------------------------
const table = {
  columns: [{ label: 'Label' }, { label: 'Note, with comma' }, { label: '=Sum', numeric: true }, { label: 'Flag' }],
  rows: [
    ['a,b', 'multi\nline "q"', 1.5, true],
    [null, '', -2, false],
    ['=HYPERLINK("http://evil","x")', '+1 555', Number.NaN, null],
    ['Zoë 日本語', '\t', 1e21, 'short'],
    ['ragged']
  ]
}

await test('table CSV: quoting, nulls, empty strings, formulas and a short row', async () => {
  const file = out('table.csv')
  const r = await ex.exportTableFile(file, 'csv', table)
  assert.equal(r.rows, 5)
  const lines = text(file).replace('﻿', '')
  assert.equal(lines.split('\n')[0], `Label,"Note, with comma",'=Sum,Flag`, 'header is quoted where needed and neutralized')
  const rows = await readCsv(file)
  assert.equal(rows[0].Label, 'a,b')
  assert.equal(rows[0]['Note, with comma'], 'multi\nline "q"')
  assert.equal(rows[0]["'=Sum"], '1.5')
  assert.equal(rows[0].Flag, 'true')
  assert.equal(rows[1].Label, null, 'null is an empty field')
  assert.ok(lines.includes(`\n,"",-2,false\n`), 'null is empty and an empty string is a quoted empty field, as in DuckDB\'s own writer')
  assert.equal(rows[1]["'=Sum"], '-2', 'a negative number stays a number')
  assert.equal(rows[2].Label, `'=HYPERLINK("http://evil","x")`)
  assert.equal(rows[2]['Note, with comma'], "'+1 555")
  assert.equal(rows[2]["'=Sum"], null, 'NaN is empty')
  assert.equal(rows[3].Label, 'Zoë 日本語')
  assert.equal(rows[3]['Note, with comma'], "'\t")
  assert.equal(rows[3]["'=Sum"], '1e+21')
  assert.equal(rows[4].Label, 'ragged')
  assert.equal(rows[4].Flag, null, 'a short row is padded')
})

await test('table: binary rounding noise from sums is trimmed to 15 significant digits', async () => {
  // The over-precise literal is the point: it checks that the export trims to 15 significant digits.
  // eslint-disable-next-line no-loss-of-precision
  await ex.exportTableFile(out('noise.csv'), 'csv', { columns: [{ label: 'v' }], rows: [[113023.03999999992], [0.1 + 0.2], [123456789.123456789], [-1e-7]] })
  assert.deepEqual((await readCsv(out('noise.csv'))).map((r) => r.v), ['113023.04', '0.3', '123456789.123457', '-1e-7'])
})

await test('table CSV: malformed input is refused', async () => {
  await assert.rejects(ex.exportTableFile(out('bad.csv'), 'csv', null), /nothing to export/)
  await assert.rejects(ex.exportTableFile(out('bad.csv'), 'csv', { columns: [], rows: [] }), /no columns/)
  await assert.rejects(ex.exportTableFile(out('bad.csv'), 'csv', { columns: [{ label: 'a' }], rows: 'x' }), /nothing to export/)
  const r = await ex.exportTableFile(out('odd.csv'), 'csv', { columns: [{ label: '' }, {}], rows: [[{ a: 1 }, ['x']]] })
  assert.deepEqual(Object.keys((await readCsv(out('odd.csv')))[0]), ['Column 1', 'Column 2'])
  assert.equal(r.rows, 1)
})

// ---------------------------------------------------------------------------
// xlsx
// ---------------------------------------------------------------------------
await test('table xlsx: values round-trip as the types they are, text is never a formula', async () => {
  const file = out('table.xlsx')
  const r = await ex.exportTableFile(file, 'xlsx', table, { sheet: 'A/B:C' })
  assert.equal(r.rows, 5)
  assert.deepEqual(r.notes, [])
  const ws = await sheet(file)
  assert.equal(ws.name, 'A B C', 'characters Excel rejects in a sheet name are replaced')
  const g = grid(ws)
  assert.deepEqual(g[0], ['Label', 'Note, with comma', '=Sum', 'Flag'])
  assert.deepEqual(g[1], ['a,b', 'multi\nline "q"', 1.5, true])
  assert.ok(ws.getCell('A3').value === null || ws.getCell('A3').value === undefined, 'null is an empty cell')
  assert.equal(ws.getCell('C3').value, -2)
  const hostile = ws.getCell('A4')
  assert.equal(hostile.value, '=HYPERLINK("http://evil","x")', 'the text is kept as it is')
  assert.equal(hostile.type, ExcelJS.ValueType.String, 'and stored as a string, which no spreadsheet evaluates')
  assert.equal(ws.getCell('C1').type, ExcelJS.ValueType.String, 'a header like =Sum is a string too')
  assert.equal(ws.getCell('B4').value, '+1 555')
  assert.equal(ws.getCell('C4').value === null || ws.getCell('C4').value === undefined, true, 'NaN is an empty cell')
  assert.equal(ws.getCell('A5').value, 'Zoë 日本語')
  assert.equal(ws.getCell('B5').value, '\t')
  assert.equal(ws.getCell('C5').value, 1e21)
  assert.equal(ws.getCell('A6').value, 'ragged')
  assert.deepEqual(ws.views[0]?.state, 'frozen', 'the header row is frozen')
  assert.equal(ws.getRow(1).font?.bold, true)
})

await test('table xlsx: no formula element is ever written', async () => {
  const { default: JSZip } = await import('jszip')
  const zip = await JSZip.loadAsync(readFileSync(out('table.xlsx')))
  const xml = await zip.file('xl/worksheets/sheet1.xml')!.async('string')
  assert.ok(!/<f[ >]/.test(xml), 'no <f> formula cell')
  assert.ok(xml.includes('=HYPERLINK'), 'the text itself is there')
})

await test('dataset xlsx: types, dates, nulls, filters, no code columns', async () => {
  const file = out('data.xlsx')
  const r = await ex.exportDatasetFile(file, 'xlsx', ds.id, [{ field: 'amount', op: 'range', min: 0 }])
  assert.equal(r.rows, 6)
  assert.deepEqual(r.notes, [])
  const ws = await sheet(file)
  const g = grid(ws)
  assert.deepEqual(g[0], ['id', 'name', 'note', 'amount', 'seen', 'segment', 'flag', 'we"ird', '=evil', 'double amount', '=calc'])
  assert.equal(g.length, 7)
  assert.equal(g[1][0], 1)
  assert.equal(g[1][3], 10.5)
  assert.ok(g[1][4] instanceof Date && g[1][4].toISOString() === '2024-01-05T00:00:00.000Z', 'a DATE is a real Excel date')
  assert.equal(ws.getCell('E2').numFmt, 'yyyy-mm-dd')
  assert.equal(g[1][6], true)
  assert.equal(g[1][1], 'Smith, Jane')
  assert.equal(g[1][2], 'line1\nline2')
  const four = g.find((row) => row[0] === 4)!
  assert.equal(four[1], '=1+1', 'text starting with = stays text')
  assert.equal(ws.getCell(`B${g.indexOf(four) + 1}`).type, ExcelJS.ValueType.String)
  assert.equal(ws.getCell('J2').value, 21)
  assert.ok(!g[0].some((h) => String(h).endsWith(' #')))
  // The row with the missing seen date (id 5) has an empty cell, not text.
  const five = g.find((row) => row[0] === 5)!
  assert.ok(five[4] === null || five[4] === undefined)
})

await test('dataset xlsx: unicode, long text, control characters, old dates, huge numbers', async () => {
  await db.materialize(
    `SELECT i::BIGINT AS n, repeat('x', 40000) AS big, 'a' || chr(1) || 'b' AS ctl, DATE '1850-01-01' AS old, TIMESTAMP '2024-03-01 10:20:30.5' AS ts, (i % 2 = 0) AS flag, 'Zoë 日本語' AS u, 12345678901234567890::HUGEINT AS huge FROM range(3) t(i)`,
    'wide',
    'wide'
  ).then(async (w) => {
    const file = out('wide.xlsx')
    const r = await ex.exportDatasetFile(file, 'xlsx', w.id, [])
    assert.equal(r.rows, 3)
    assert.equal(r.notes.length, 2, r.notes.join(' | '))
    assert.ok(r.notes.some((n) => /3 cells longer than 32,767/.test(n)))
    assert.ok(r.notes.some((n) => /Control characters .* 3 cells/.test(n)))
    const ws = await sheet(file)
    assert.equal(String(ws.getCell('B2').value).length, ex.XLSX_MAX_CELL_CHARS)
    assert.equal(ws.getCell('C2').value, 'ab')
    assert.equal(ws.getCell('D2').value, '1850-01-01', 'a date Excel cannot show is kept as text')
    const ts = ws.getCell('E2').value as Date
    assert.ok(ts instanceof Date && Math.abs(ts.getTime() - Date.UTC(2024, 2, 1, 10, 20, 30, 500)) < 1000)
    assert.equal(ws.getCell('E2').numFmt, 'yyyy-mm-dd hh:mm:ss')
    assert.equal(ws.getCell('F2').value, true)
    assert.equal(ws.getCell('F3').value, false)
    assert.equal(ws.getCell('G2').value, 'Zoë 日本語')
    assert.equal(typeof ws.getCell('H2').value, 'number')
    // The same dataset as CSV keeps the full text.
    await ex.exportDatasetFile(out('wide.csv'), 'csv', w.id, [])
    assert.equal(String((await readCsv(out('wide.csv')))[0].big).length, 40000)
  })
})

await test('xlsx row limit: the file is cut at the limit, valid, and says so', async () => {
  assert.equal(ex.XLSX_MAX_ROWS, 1_048_576)
  const big = await db.materialize(`SELECT i AS n, 'row ' || i AS label FROM range(10) t(i)`, 'ten', 'ten')
  const cut = out('cut.xlsx')
  const r = await ex.exportDatasetFile(cut, 'xlsx', big.id, [], { xlsxMaxRows: 6 })
  assert.equal(r.rows, 5, 'the header takes one of the six rows')
  assert.equal(r.totalRows, 10)
  assert.equal(r.notes.length, 1)
  assert.match(r.notes[0], /only the first 5 rows of 10 were written/)
  assert.match(r.notes[0], /Export to CSV/)
  const g = grid(await sheet(cut))
  assert.equal(g.length, 6)
  assert.deepEqual(g[5], [4, 'row 4'])
  // Exactly at the limit nothing is lost and nothing is said.
  const fit = await ex.exportDatasetFile(out('fit.xlsx'), 'xlsx', big.id, [], { xlsxMaxRows: 11 })
  assert.equal(fit.rows, 10)
  assert.equal(fit.totalRows, undefined)
  assert.deepEqual(fit.notes, [])
  // A filtered subset under the limit is complete.
  const sub = await ex.exportDatasetFile(out('sub.xlsx'), 'xlsx', big.id, [{ field: 'n', op: 'range', max: 2 }], { xlsxMaxRows: 6 })
  assert.equal(sub.rows, 3)
  // A table is cut the same way.
  const t = await ex.exportTableFile(out('tcut.xlsx'), 'xlsx', { columns: [{ label: 'n' }], rows: Array.from({ length: 9 }, (_, i) => [i]) }, { xlsxMaxRows: 4 })
  assert.equal(t.rows, 3)
  assert.equal(t.totalRows, 9)
  assert.equal(grid(await sheet(out('tcut.xlsx'))).length, 4)
  // The same ten rows as CSV have no limit.
  assert.equal((await ex.exportDatasetFile(out('ten.csv'), 'csv', big.id, [])).rows, 10)
})

await test('xlsx: a failure halfway leaves no open or half-written file', async () => {
  const half = out('half.xlsx.part')
  const rows = (async function* (): AsyncGenerator<unknown[]> {
    yield [1]
    yield [2]
    throw new Error('boom')
  })()
  await assert.rejects(ex.writeXlsx(half, 'Data', [{ label: 'n', kind: 'number' }], rows, 10, 100), /boom/)
  rmSync(half) // would fail on Windows if the stream were still open
  assert.ok(!existsSync(half))
})
// ---------------------------------------------------------------------------
// Chart results (what the Table view shows) and the findings list
// ---------------------------------------------------------------------------
const retail = await db.importFile(fileURLToPath(new URL('../sample-data/retail-orders.csv', import.meta.url)))
const base = { datasetId: retail.id, timeBin: 'month', agg: 'sum', filters: [], limit: 30 } as const
const labelsOf = (name: string): string[] => retail.columns.find((c) => c.name === name)!.coded!.labels

await test('chart result: code labels, not numbers, in the exported table', async () => {
  const avg: ChartSpec = { ...base, chart: 'bar', x: 'category', y: 'region #', agg: 'avg' }
  const res = await db.chart(avg)
  const t = resultTableData(avg, res, dictionariesFor(avg, retail))
  assert.deepEqual(t.columns.map((c) => c.label), ['category', 'Average of region #'])
  assert.equal(t.rows.length, res.rows.length)
  for (const row of t.rows) assert.ok(typeof row[1] === 'string' && labelsOf('region #').some((l) => String(row[1]).includes(l)), `label expected, got ${row[1]}`)

  const byCode: ChartSpec = { ...base, chart: 'bar', x: 'region #', agg: 'count' }
  const t2 = resultTableData(byCode, await db.chart(byCode), dictionariesFor(byCode, retail))
  assert.deepEqual(t2.columns.map((c) => c.label), ['region #', 'Count of records'])
  assert.ok(t2.rows.every((r) => labelsOf('region #').includes(String(r[0]))))

  const scatter: ChartSpec = { ...base, chart: 'scatter', x: 'segment #', y: 'sales', color: 'region #' }
  const sres = await db.chart(scatter)
  const t3 = resultTableData(scatter, sres, dictionariesFor(scatter, retail))
  assert.deepEqual(t3.columns.map((c) => c.label), ['segment #', 'region #', 'sales'])
  assert.ok(t3.rows.every((r) => labelsOf('segment #').includes(String(r[0]))), 'x numbers are named by the dictionary')
  assert.ok(sres.rows.length === 5000 && t3.rows.length === 5000, 'the export has every row of the result')
})

await test('chart result: exported file equals the table, for legacy and extended charts', async () => {
  const hist: ChartSpec = { ...base, chart: 'histogram', x: 'sales' }
  const sun: ChartSpec = { ...base, chart: 'sunburst', wells: { levels: ['region', 'category'] }, y: 'sales' }
  const bar: ChartSpec = { ...base, chart: 'bar', x: 'region', y: 'sales', color: 'segment' }
  for (const [name, spec] of [['hist', hist], ['sun', sun], ['bar', bar]] as const) {
    const res = await db.chart(spec)
    const t = resultTableData(spec, res, dictionariesFor(spec, retail))
    assert.ok(t.rows.length > 0 && t.columns.length >= 2, name)
    for (const format of ['csv', 'xlsx'] as const) {
      const file = out(`${name}.${format}`)
      const r = await ex.exportTableFile(file, format, t)
      assert.equal(r.rows, t.rows.length, `${name} ${format}`)
      if (format === 'csv') {
        const back = await readCsv(file)
        assert.deepEqual(Object.keys(back[0]), t.columns.map((c) => c.label))
        assert.equal(back.length, t.rows.length)
        assert.equal(back[0][t.columns[0].label], String(t.rows[0][0]))
      } else {
        const g = grid(await sheet(file))
        assert.deepEqual(g[0], t.columns.map((c) => c.label))
        assert.equal(g.length, t.rows.length + 1)
        assert.equal(g[1][0], t.rows[0][0])
      }
    }
  }
  assert.deepEqual(resultTableData(hist, await db.chart(hist), {}).columns.map((c) => c.label), ['sales (from)', 'sales (to)', 'Rows'])
  assert.deepEqual(resultTableData(sun, await db.chart(sun), {}).columns.map((c) => c.label), ['region', 'category', 'Sum of sales'])
})

await test('findings: the list becomes a CSV with title, type, importance, summary and numbers', async () => {
  const report = await insights(retail.id)
  assert.ok(report.insights.length > 0)
  const t = insightsTable(report.insights)
  assert.deepEqual(t.columns.slice(0, 5).map((c) => c.label), ['Title', 'Type', 'Importance', 'Summary', 'Numbers'])
  const file = out('findings.csv')
  const r = await ex.exportTableFile(file, 'csv', t)
  assert.equal(r.rows, report.insights.length)
  const back = await readCsv(file)
  assert.equal(back.length, report.insights.length)
  const first = report.insights[0]
  assert.equal(back[0].Title, ex.neutralize(first.title))
  assert.equal(back[0].Summary, ex.neutralize(first.detail))
  assert.equal(back[0].Numbers, ex.neutralize((first.facts ?? []).map((f) => `${f.label}: ${f.value}`).join('; ')))
  assert.ok(['Needs attention', 'Notable', 'For context'].includes(String(back[0].Importance)))
  // A finding with awkward text.
  const odd: Insight = { id: 'x', severity: 'warning', category: 'quality', title: '=cmd|"x"', detail: 'a, b\n"c"', facts: [{ label: 'Rows', value: '1,234' }], examples: ['é'], advice: '-do it' }
  const o = insightsTable([odd])
  assert.deepEqual(o.rows[0].slice(0, 5), ['=cmd|"x"', 'Data quality', 'Needs attention', 'a, b\n"c"', 'Rows: 1,234'])
  await ex.exportTableFile(out('odd-findings.csv'), 'csv', o)
  const ob = (await readCsv(out('odd-findings.csv')))[0]
  assert.equal(ob.Title, `'=cmd|"x"`)
  assert.equal(ob.Summary, 'a, b\n"c"')
  assert.equal(ob['What to do'], "'-do it")
  assert.equal((await insights(retail.id)).insights.length, report.insights.length)
})

// ---------------------------------------------------------------------------
// Optional: the real Excel limit on a real million-row dataset
// ---------------------------------------------------------------------------
if (process.env['EXPORT_BIG']) {
  await test('BIG: 1.1 million rows stream to CSV in full and to xlsx up to Excel\'s limit', async () => {
    const big = await db.materialize(`SELECT i AS n, 'row ' || i AS label, i * 0.5 AS half FROM range(1100000) t(i)`, 'million', 'million')
    const before = process.memoryUsage().rss
    const csv = await ex.exportDatasetFile(out('big.csv'), 'csv', big.id, [])
    assert.equal(csv.rows, 1_100_000)
    const t0 = Date.now()
    const x = await ex.exportDatasetFile(out('big.xlsx'), 'xlsx', big.id, [])
    console.log(`     xlsx ${((Date.now() - t0) / 1000).toFixed(1)} s, rss +${Math.round((process.memoryUsage().rss - before) / 1e6)} MB`)
    assert.equal(x.rows, 1_048_575)
    assert.equal(x.totalRows, 1_100_000)
    assert.match(x.notes[0], /1,048,576 rows per sheet/)
    const reader = new ExcelJS.stream.xlsx.WorkbookReader(out('big.xlsx'), { worksheets: 'emit', sharedStrings: 'ignore', styles: 'ignore' })
    let rows = 0
    let last: unknown
    for await (const wsr of reader) for await (const row of wsr) { rows++; last = row.getCell(1).value }
    assert.equal(rows, 1_048_576)
    assert.equal(last, 1_048_574)
  })
}

rmSync(dir, { recursive: true, force: true })
console.log(`\n${passed} tests passed`)
process.exit(0)
