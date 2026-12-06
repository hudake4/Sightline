import { stat, writeFile } from 'node:fs/promises'
import { basename, join } from 'node:path'
import type { Workbook, Worksheet } from 'exceljs'
import type { SheetChoice, SheetInfo, SheetPreviewRow, WorkbookInfo } from '../shared/types'

// How many non-empty rows are inspected to find the header and spot multi-row headers.
const SCAN_ROWS = 30
const PREVIEW_ROWS = 10
const PREVIEW_COLS = 8
const PREVIEW_WIDTH = 24

type CellKind = 'blank' | 'text' | 'number' | 'date' | 'other'

interface ScanRow {
  n: number
  cells: string[]
  kinds: CellKind[]
}

export interface ExtractedSheet {
  csv: string
  sheet: string
  sheetIndex: number
  /** 1-based row the column names were read from (after skipping a blank requested row). */
  headerRow: number
  warnings: string[]
}

// ---------------------------------------------------------------------------
// Workbook cache: listing sheets and importing them should not parse the file twice.
// ---------------------------------------------------------------------------

let cached: { path: string; mtime: number; book: Workbook; timer: NodeJS.Timeout } | null = null

export function releaseWorkbook(): void {
  if (cached) clearTimeout(cached.timer)
  cached = null
}

async function load(path: string): Promise<Workbook> {
  const mtime = (await stat(path)).mtimeMs
  if (cached && cached.path === path && cached.mtime === mtime) return cached.book
  releaseWorkbook()
  const { default: ExcelJS } = await import('exceljs')
  const book = new ExcelJS.Workbook()
  await book.xlsx.readFile(path)
  // A picker the user walks away from must not pin a big workbook in memory forever.
  const timer = setTimeout(releaseWorkbook, 5 * 60_000)
  timer.unref()
  cached = { path, mtime, book, timer }
  return book
}

// ---------------------------------------------------------------------------
// Cell helpers
// ---------------------------------------------------------------------------

function csvCell(value: unknown): string {
  if (value === null || value === undefined) return ''
  let s: string
  if (value instanceof Date) {
    // ExcelJS dates are UTC wall-clock values; drop the zone so DuckDB infers DATE/TIMESTAMP, not TIMESTAMPTZ.
    const iso = value.toISOString()
    s = iso.slice(0, 19).replace('T', ' ')
  } else if (typeof value === 'object') {
    const v = value as Record<string, unknown>
    if ('result' in v) return csvCell(v.result)
    if ('richText' in v && Array.isArray(v.richText)) s = v.richText.map((r: { text: string }) => r.text).join('')
    else if ('text' in v) s = String(v.text)
    else if ('error' in v) s = ''
    else s = String(value)
  } else s = String(value)
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
}

function cellKind(value: unknown): CellKind {
  if (value === null || value === undefined) return 'blank'
  if (value instanceof Date) return 'date'
  if (typeof value === 'number') return 'number'
  if (typeof value === 'string') return value.trim() === '' ? 'blank' : 'text'
  if (typeof value === 'object') {
    const v = value as Record<string, unknown>
    if ('result' in v) return cellKind(v.result)
    if ('richText' in v && Array.isArray(v.richText)) return cellKind(v.richText.map((r: { text: string }) => r.text).join(''))
    if ('text' in v) return cellKind(String(v.text))
    if ('error' in v) return 'blank'
  }
  return 'other'
}

/** Display text for a header or preview cell (no CSV quoting). */
function plain(value: unknown): string {
  const s = csvCell(value)
  return s.startsWith('"') ? s.slice(1, -1).replace(/""/g, '"') : s
}

const filledCount = (r: ScanRow): number => r.kinds.reduce((n, k) => (k === 'blank' ? n : n + 1), 0)

function scanRows(ws: Worksheet, from: number, limit: number): ScanRow[] {
  // columnCount is the last used column; actualColumnCount only counts filled cells per row and misses gaps.
  const width = ws.columnCount
  const rows: ScanRow[] = []
  ws.eachRow({ includeEmpty: false }, (row, n) => {
    if (n < from || rows.length >= limit || !row.hasValues) return
    const cells: string[] = []
    const kinds: CellKind[] = []
    for (let c = 1; c <= width; c++) {
      const v = row.getCell(c).value
      cells.push(plain(v))
      kinds.push(cellKind(v))
    }
    rows.push({ n, cells, kinds })
  })
  return rows
}

// ---------------------------------------------------------------------------
// Layout detection
// ---------------------------------------------------------------------------

/**
 * First row that is about as wide as the widest of the first rows: skips titles and notes above the table.
 * Falls back to the first non-empty row when nothing is wider than one cell.
 */
function suggestHeaderRow(rows: ScanRow[]): number {
  if (rows.length === 0) return 1
  const filled = rows.map(filledCount)
  const widest = Math.max(...filled)
  const need = widest >= 2 ? Math.max(2, Math.ceil(widest * 0.6)) : 1
  return rows[filled.findIndex((f) => f >= need)].n
}

interface MergeRange {
  ref: string
  top: number
  bottom: number
}

function mergeRanges(ws: Worksheet): MergeRange[] {
  const out: MergeRange[] = []
  for (const ref of (ws.model as { merges?: string[] }).merges ?? []) {
    const m = /^[A-Z]+(\d+):[A-Z]+(\d+)$/.exec(ref)
    if (m) out.push({ ref, top: Number(m[1]), bottom: Number(m[2]) })
  }
  return out.sort((a, b) => a.top - b.top || a.ref.localeCompare(b.ref))
}

const examples = (refs: string[]): string => refs.slice(0, 3).join(', ') + (refs.length > 3 ? ', …' : '')

/** Reports layouts that would import as garbage: merged cells, multi-row headers, header-less or blank headers. */
function layoutWarnings(ws: Worksheet, header: number, rows: ScanRow[]): string[] {
  const warnings: string[] = []
  const merges = mergeRanges(ws)
  const inHeader = merges.filter((m) => m.top <= header && m.bottom >= header).map((m) => m.ref)
  const inData = merges.filter((m) => m.top > header).map((m) => m.ref)
  if (inHeader.length > 0)
    warnings.push(
      `Merged cells in the header (${examples(inHeader)}): a merged name is repeated across every column it spans, so column names will be duplicated. Unmerge them in Excel for cleaner names.`
    )
  if (inData.length > 0)
    warnings.push(
      `${inData.length} merged range${inData.length === 1 ? '' : 's'} in the data (${examples(inData)}): a merged cell's value is repeated for every row and column it spans.`
    )

  const at = rows.filter((r) => r.n >= header)
  const head = at[0]
  if (!head) return warnings
  const [next, after] = [at[1], at[2]]
  if (next && after) {
    // Text sitting above numbers/dates in the same column is a units or sub-heading row, not data.
    let dataCols = 0
    let textAbove = 0
    after.kinds.forEach((k, i) => {
      if (k !== 'number' && k !== 'date') return
      dataCols++
      if (next.kinds[i] === 'text') textAbove++
    })
    if (textAbove >= 2 && textAbove / dataCols >= 0.6)
      warnings.push(
        `The header may span several rows: row ${next.n} looks like more header text (units or sub-headings) rather than data. Only row ${head.n} is used for column names.`
      )
  }
  const named = head.kinds.filter((k) => k !== 'blank')
  if (named.length >= 2 && named.filter((k) => k === 'number' || k === 'date').length / named.length >= 0.5)
    warnings.push(`Row ${head.n} looks like data (mostly numbers or dates), not column names. Choose the row that holds the names.`)
  return warnings
}

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

function describe(ws: Worksheet, index: number): SheetInfo {
  const rows = scanRows(ws, 1, SCAN_ROWS)
  const headerRow = suggestHeaderRow(rows)
  let nonEmpty = 0
  let aboveAndHeader = 0
  ws.eachRow({ includeEmpty: false }, (row, n) => {
    if (!row.hasValues) return
    nonEmpty++
    if (n <= headerRow) aboveAndHeader++
  })
  const warnings = nonEmpty === 0 ? [] : layoutWarnings(ws, headerRow, rows)
  if (rows.length > 0 && rows[0].n < headerRow) {
    const skipped = rows[0].n === headerRow - 1 ? `Row ${rows[0].n}` : `Rows ${rows[0].n}–${headerRow - 1}`
    warnings.unshift(`${skipped} above the header look like a title or notes and are skipped; row ${headerRow} is used as the header.`)
  }

  const firstCol = Math.max(0, Math.min(...rows.map((r) => r.kinds.findIndex((k) => k !== 'blank')).filter((i) => i >= 0)))
  const preview: SheetPreviewRow[] = rows.slice(0, PREVIEW_ROWS).map((r) => ({
    row: r.n,
    cells: r.cells
      .slice(firstCol, firstCol + PREVIEW_COLS)
      .map((c) => c.replace(/ 00:00:00$/, ''))
      .map((c) => (c.length > PREVIEW_WIDTH ? `${c.slice(0, PREVIEW_WIDTH - 1)}…` : c))
  }))
  return {
    name: ws.name,
    index,
    hidden: ws.state !== 'visible',
    rowCount: Math.max(0, nonEmpty - aboveAndHeader),
    columnCount: ws.actualColumnCount,
    headerRow,
    preview,
    warnings
  }
}

export async function listSheets(path: string): Promise<WorkbookInfo> {
  const book = await load(path)
  return { path, name: basename(path), sheets: book.worksheets.map((ws, i) => describe(ws, i)) }
}

/** A workbook only needs the sheet picker when more than one sheet holds data; otherwise it imports as before. */
export const needsSheetChoice = (book: WorkbookInfo): boolean => book.sheets.filter((s) => s.rowCount > 0).length > 1

/** Writes one sheet as a CSV, starting at its header row. Leading blank rows and blank edge columns are dropped. */
export async function extractSheet(path: string, choice: SheetChoice | undefined, dir: string): Promise<ExtractedSheet> {
  const book = await load(path)
  if (book.worksheets.length === 0) throw new Error('The workbook has no sheets')
  const sheets = book.worksheets
  let index: number
  if (choice) {
    index = sheets.findIndex((s) => s.name === choice.name)
    if (index < 0) throw new Error(`The workbook has no sheet named "${choice.name}"`)
  } else {
    // Not asked which sheet: the first one with data, preferring visible ones (hidden sheets are usually scratch).
    index = sheets.findIndex((s) => s.state === 'visible' && s.actualRowCount > 0)
    if (index < 0) index = sheets.findIndex((s) => s.actualRowCount > 0)
    if (index < 0) throw new Error('The workbook has no data')
  }
  const ws = sheets[index]

  let header = choice?.headerRow ?? suggestHeaderRow(scanRows(ws, 1, SCAN_ROWS))
  if (!Number.isInteger(header) || header < 1) throw new Error(`Invalid header row ${header}`)
  const rows = scanRows(ws, header, SCAN_ROWS)
  // A header row remembered in a workspace can end up past the data when the file shrinks; say how to recover.
  const rechoose = choice?.headerRow !== undefined ? '. The saved header row may no longer fit the file: open it again and choose the header row.' : ''
  if (rows.length === 0) throw new Error(`Sheet "${ws.name}" has no data${header > 1 ? ` at or below row ${header}` : ''}${rechoose}`)
  const notes: string[] = []
  if (rows[0].n !== header) {
    notes.push(`Row ${header} is blank, so the header was taken from row ${rows[0].n}.`)
    header = rows[0].n
  }
  if (header > 1) {
    const first = scanRows(ws, 1, 1)[0]?.n ?? header
    if (first < header)
      notes.push(`Skipped ${header - first === 1 ? `row ${first}` : `rows ${first}–${header - 1}`} above the header (title or notes).`)
  }
  const warnings = [...notes, ...layoutWarnings(ws, header, rows)]

  // Pass 1: the used column range, so blank margin columns do not become column_N fields.
  let minCol = Infinity
  let maxCol = 0
  ws.eachRow({ includeEmpty: false }, (row, n) => {
    if (n < header || !row.hasValues) return
    row.eachCell({ includeEmpty: false }, (cell, c) => {
      if (cellKind(cell.value) === 'blank') return
      if (c < minCol) minCol = c
      if (c > maxCol) maxCol = c
    })
  })

  const lines: string[] = []
  let blankNames = 0
  const seen = new Set<string>()
  const dupes = new Set<string>()
  ws.eachRow({ includeEmpty: false }, (row, n) => {
    if (n < header || !row.hasValues) return
    const cells: string[] = []
    for (let c = minCol; c <= maxCol; c++) {
      let cell = csvCell(row.getCell(c).value)
      if (n === header) {
        if (cell.trim() === '') {
          cell = `column_${c - minCol + 1}`
          blankNames++
        } else {
          const key = plain(row.getCell(c).value).trim().toLowerCase()
          if (seen.has(key)) dupes.add(plain(row.getCell(c).value).trim())
          seen.add(key)
        }
      }
      cells.push(cell)
    }
    lines.push(cells.join(','))
  })
  if (lines.length < 2) throw new Error(`Sheet "${ws.name}" has a header but no data rows below it${rechoose}`)
  if (blankNames > 0) warnings.push(`${blankNames} header cell${blankNames === 1 ? ' was' : 's were'} blank and named column_N.`)
  if (dupes.size > 0) warnings.push(`Duplicate column names (${examples([...dupes])}) were renamed with a numeric suffix.`)

  const out = join(dir, `sheet-${index}.csv`)
  await writeFile(out, lines.join('\n'), 'utf8')
  return { csv: out, sheet: ws.name, sheetIndex: index, headerRow: header, warnings }
}
