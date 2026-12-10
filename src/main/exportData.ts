// Data export: CSV and Excel files for a table the UI shows (a chart's Table view, the findings list) and for the
// filtered rows of a dataset. This file does the work and knows nothing about Electron; exportIpc.ts asks the user where
// to save and calls in here with the path that came out of the native save dialog, never one the renderer typed.
//
// Dataset rows go through DuckDB: CSV with `COPY (SELECT ...) TO file`, which streams, and xlsx through exceljs's
// streaming WorkbookWriter fed from a streamed query, so memory stays flat however many rows there are. Column names
// come from the dataset (never from the caller) and are escaped with `ident`; filters go through db.where, which
// validates fields against the dataset and escapes values with `lit`.
//
// Spreadsheet formula injection. A text cell that starts with = + - @ tab or CR is run as a formula by Excel (and
// LibreOffice, Sheets) when a CSV is opened, so
//   - CSV: such text gets a leading apostrophe (`'=1+1`), which shows as text. That also covers header cells. Numbers,
//     dates and booleans are never touched (a negative number is not an attack), so only text-typed values are affected:
//     a text column holding "-5" or "+1 555 0100" gains the apostrophe.
//   - xlsx: text is written as a string cell, which a spreadsheet never evaluates, so the value is kept as it is.
//
// Files are written next to the destination under a temporary name and renamed into place, so a failure never leaves a
// half-written file or damages the one being replaced.
import { randomBytes } from 'node:crypto'
import { createReadStream, createWriteStream } from 'node:fs'
import { rename, rm } from 'node:fs/promises'
import { extname, isAbsolute } from 'node:path'
import { pipeline } from 'node:stream/promises'
import type { ColumnInfo, ExportFormat, ExportTable, Filter } from '../shared/types'
import * as db from './db.ts'

/** Rows of an Excel sheet, header included. */
export const XLSX_MAX_ROWS = 1_048_576
export const XLSX_MAX_COLUMNS = 16_384
/** Characters of text one Excel cell can hold; a longer string makes Excel report a corrupt file. */
export const XLSX_MAX_CELL_CHARS = 32_767
/** Excel opens a CSV as ANSI unless it starts with a byte order mark, which garbles accents and other non-ASCII text. */
const BOM = '﻿'
const MAX_TABLE_ROWS = 2_000_000

export interface ExportOutcome {
  /** Data rows written, not counting the header. */
  rows: number
  /** Rows the data has in all, when fewer were written. */
  totalRows?: number
  notes: string[]
}

export interface ExportOptions {
  /** Name of the worksheet (xlsx). */
  sheet?: string
  /** Rows a sheet may hold including the header; tests lower it, it is Excel's own limit otherwise. */
  xlsxMaxRows?: number
}

// ---------------------------------------------------------------------------
// Formula neutralisation and cell conversion
// ---------------------------------------------------------------------------

const FORMULA_START = /^[=+\-@\t\r]/

/** Text that a spreadsheet could take for a formula gets a leading apostrophe. */
export const neutralize = (s: string): string => (FORMULA_START.test(s) ? `'${s}` : s)

/** The same rule as `neutralize`, as a DuckDB expression over a VARCHAR expression. */
function neutralizeSql(expr: string): string {
  return `CASE WHEN regexp_matches(${expr}, '^[-=+@\\t\\r]') THEN '''' || ${expr} ELSE ${expr} END`
}

// eslint-disable-next-line no-control-regex
const XML_ILLEGAL = /[\u0000-\u0008\u000B\u000C\u000E-\u001F￾￿]/g

const TEMPORAL = /^(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{2}):(\d{2}):(\d{2})(?:\.(\d+))?)?$/

/** A DuckDB DATE / TIMESTAMP text as a UTC Date, or null when Excel could not show it (before 1900, infinity...). */
export function parseTemporal(s: string): Date | null {
  const m = TEMPORAL.exec(s)
  if (!m) return null
  const [, y, mo, d, h = '0', mi = '0', se = '0', frac = ''] = m
  const d0 = new Date(0)
  d0.setUTCFullYear(Number(y), Number(mo) - 1, Number(d))
  d0.setUTCHours(Number(h), Number(mi), Number(se), frac ? Math.floor(Number(`0.${frac}`) * 1000) : 0)
  const year = d0.getUTCFullYear()
  return Number.isNaN(d0.getTime()) || year < 1900 || year > 9999 ? null : d0
}

type CellKind = 'number' | 'boolean' | 'text' | 'date' | 'datetime' | 'mixed'

interface Counters {
  longCells: number
  stripped: number
}

function cleanText(s: string, c: Counters): string {
  let out = s.replace(XML_ILLEGAL, '')
  if (out !== s) c.stripped++
  if (out.length > XLSX_MAX_CELL_CHARS) {
    c.longCells++
    out = out.slice(0, XLSX_MAX_CELL_CHARS)
  }
  return out
}

/** A value as an Excel cell. Text stays text (see the formula note at the top). */
function xlsxCell(kind: CellKind, v: unknown, c: Counters): string | number | boolean | Date | null {
  if (v === null || v === undefined) return null
  if (kind === 'number') {
    const n = typeof v === 'number' ? v : Number(v)
    return Number.isFinite(n) ? n : null
  }
  if (kind === 'boolean') return typeof v === 'boolean' ? v : String(v).toLowerCase() === 'true'
  if (kind === 'date' || kind === 'datetime') return parseTemporal(String(v)) ?? cleanText(String(v), c)
  if (typeof v === 'number') return Number.isFinite(v) ? v : null
  if (typeof v === 'boolean') return v
  return cleanText(String(v), c)
}

function csvCell(v: unknown): string {
  if (v === null || v === undefined) return ''
  if (typeof v === 'number') return Number.isFinite(v) ? String(v) : ''
  if (typeof v === 'boolean') return v ? 'true' : 'false'
  const s = neutralize(String(v))
  // Like DuckDB's writer: an empty string is quoted so it differs from a missing value.
  return s === '' || /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
}

// ---------------------------------------------------------------------------
// Files
// ---------------------------------------------------------------------------

/** What went wrong in terms of the user's action, not the OS's. */
function friendly(e: unknown, path: string): Error {
  const code = (e as { code?: string } | null)?.code
  const name = path.split(/[\\/]/).pop() ?? path
  const msg = (e instanceof Error ? e.message : String(e)).split('\n')[0]
  // DuckDB reports file problems as text only, Node as error codes.
  if (code === 'EBUSY' || code === 'EPERM' || code === 'EACCES' || /access is denied|permission denied/i.test(msg)) return new Error(`Couldn't write "${name}". If it is open in another program, close it and try again; otherwise choose another folder.`)
  if (code === 'ENOENT' || /cannot find the path|no such file or directory/i.test(msg)) return new Error(`Couldn't write "${name}": the folder doesn't exist.`)
  if (code === 'ENOSPC' || /no space left|not enough space/i.test(msg)) return new Error(`Couldn't write "${name}": the disk is full.`)
  return new Error(msg)
}

function checkPath(path: string, format: ExportFormat): void {
  if (typeof path !== 'string' || !isAbsolute(path)) throw new Error('The export needs a full file path')
  if (extname(path).toLowerCase() !== `.${format}`) throw new Error(`The file name must end in .${format}`)
}

/** Runs `produce` against a temporary file beside `path` and moves it into place only when it succeeds. */
export async function atomic<T>(path: string, format: ExportFormat, produce: (tmp: string) => Promise<T>): Promise<T> {
  checkPath(path, format)
  const tmp = `${path}.${randomBytes(4).toString('hex')}.part`
  try {
    const out = await produce(tmp)
    await rename(tmp, path)
    return out
  } catch (e) {
    // Best effort: the error worth reporting is the first one.
    await rm(tmp, { force: true, maxRetries: 3 }).catch(() => undefined)
    throw friendly(e, path)
  }
}

/** Writes `src` into `dest` behind a byte order mark. */
async function withBom(src: string, dest: string): Promise<void> {
  await pipeline(
    (async function* () {
      yield Buffer.from(BOM, 'utf8')
      for await (const chunk of createReadStream(src)) yield chunk
    })(),
    createWriteStream(dest)
  )
}

const plural = (n: number, one: string, many = `${one}s`): string => `${n.toLocaleString('en-US')} ${n === 1 ? one : many}`

// ---------------------------------------------------------------------------
// Tables from the UI
// ---------------------------------------------------------------------------

/** Checks and tidies a table that came from the renderer: every row as wide as the header, cells plain values. */
export function normalizeTable(input: unknown): ExportTable {
  const t = input as Partial<ExportTable> | null
  if (!t || !Array.isArray(t.columns) || !Array.isArray(t.rows)) throw new Error('There is nothing to export')
  if (t.columns.length === 0) throw new Error('The table has no columns')
  if (t.columns.length > XLSX_MAX_COLUMNS) throw new Error(`The table has more than ${XLSX_MAX_COLUMNS.toLocaleString('en-US')} columns`)
  if (t.rows.length > MAX_TABLE_ROWS) throw new Error('The table is too large to export from here')
  const width = t.columns.length
  return {
    columns: t.columns.map((c, i) => ({ label: typeof c?.label === 'string' && c.label !== '' ? c.label : `Column ${i + 1}`, numeric: c?.numeric === true })),
    rows: t.rows.map((r) =>
      Array.from({ length: width }, (_, i) => {
        const v = Array.isArray(r) ? r[i] : null
        // Sums and averages carry binary rounding noise (113023.03999999992); 15 significant digits is all Excel keeps anyway.
        if (typeof v === 'number') return Number.isFinite(v) ? Number(v.toPrecision(15)) : v
        return v === null || v === undefined || typeof v === 'string' || typeof v === 'boolean' ? (v ?? null) : String(v)
      })
    )
  }
}

export async function exportTableFile(path: string, format: ExportFormat, input: unknown, opts: ExportOptions = {}): Promise<ExportOutcome> {
  const table = normalizeTable(input)
  return atomic(path, format, async (tmp) => {
    if (format === 'csv') {
      const lines = [table.columns.map((c) => csvCell(c.label)).join(','), ...table.rows.map((r) => r.map(csvCell).join(','))]
      await pipeline(
        (async function* () {
          yield BOM + lines.join('\n') + '\n'
        })(),
        createWriteStream(tmp)
      )
      return { rows: table.rows.length, notes: [] }
    }
    const cols = table.columns.map((c) => ({ label: c.label, kind: 'mixed' as CellKind }))
    return writeXlsx(tmp, opts.sheet ?? 'Data', cols, table.rows.values(), table.rows.length, opts.xlsxMaxRows ?? XLSX_MAX_ROWS)
  })
}

// ---------------------------------------------------------------------------
// Dataset rows
// ---------------------------------------------------------------------------

/**
 * The columns a dataset export carries: what was imported and the calculated fields. The numeric codes Sightline
 * derives from text columns are chart helpers, not data, so they are left out (as in the Data tab).
 */
export function exportColumns(ds: db.Dataset): ColumnInfo[] {
  return ds.columns.filter((c) => !c.coded)
}

export async function exportDatasetFile(path: string, format: ExportFormat, datasetId: string, filters: Filter[], opts: ExportOptions = {}): Promise<ExportOutcome> {
  const ds = db.get(datasetId)
  const cols = exportColumns(ds)
  if (cols.length === 0) throw new Error('The dataset has no columns to export')
  if (!Array.isArray(filters)) throw new Error('Invalid filters')
  const where = db.where(ds, filters)
  return atomic(path, format, async (tmp) => {
    if (format === 'csv') {
      const select = cols
        .map((c) => {
          const id = db.ident(c.name)
          // Only text can carry a formula; every other type is written as the number, date or flag it is.
          return `${c.kind === 'text' ? neutralizeSql(`CAST(${id} AS VARCHAR)`) : id} AS ${db.ident(neutralize(c.name))}`
        })
        .join(', ')
      const raw = `${tmp}.csv`
      try {
        const [copied] = await db.run(`COPY (SELECT ${select} FROM ${ds.table} ${where}) TO ${db.lit(raw)} (FORMAT CSV, HEADER)`)
        await withBom(raw, tmp)
        return { rows: Number(copied?.Count ?? 0), notes: [] }
      } finally {
        await rm(raw, { force: true })
      }
    }
    if (cols.length > XLSX_MAX_COLUMNS) throw new Error(`Excel sheets have at most ${XLSX_MAX_COLUMNS.toLocaleString('en-US')} columns and this dataset has ${cols.length.toLocaleString('en-US')}. Export to CSV instead.`)
    const maxRows = opts.xlsxMaxRows ?? XLSX_MAX_ROWS
    const [{ n }] = await db.run(`SELECT count(*)::DOUBLE n FROM ${ds.table} ${where}`)
    const total = Number(n)
    const limit = Math.max(0, Math.floor(maxRows) - 1)
    const kinds = cols.map((c): CellKind => (c.kind === 'numeric' ? 'number' : c.kind === 'boolean' ? 'boolean' : c.kind === 'temporal' ? (c.type.toUpperCase() === 'DATE' ? 'date' : 'datetime') : 'text'))
    const select = cols
      .map((c, i) => {
        const id = db.ident(c.name)
        const expr = kinds[i] === 'number' ? `CAST(${id} AS DOUBLE)` : kinds[i] === 'boolean' ? id : `CAST(${id} AS VARCHAR)`
        return `${expr} AS ${db.ident(`c${i}`)}`
      })
      .join(', ')
    const rows = (async function* (): AsyncGenerator<unknown[]> {
      for await (const chunk of db.runStream(`SELECT ${select} FROM ${ds.table} ${where} LIMIT ${limit}`)) yield* chunk
    })()
    return writeXlsx(tmp, opts.sheet ?? 'Data', cols.map((c, i) => ({ label: c.name, kind: kinds[i] })), rows, total, maxRows)
  })
}

// ---------------------------------------------------------------------------
// xlsx writer
// ---------------------------------------------------------------------------

const NUM_FMT: Partial<Record<CellKind, string>> = { date: 'yyyy-mm-dd', datetime: 'yyyy-mm-dd hh:mm:ss' }

/** Excel sheet names: at most 31 characters, none of []:*?/\ . */
const sheetName = (s: string): string => s.replace(/[[\]:*?/\\]/g, ' ').trim().slice(0, 31) || 'Data'

/**
 * Streams `rows` into a one-sheet workbook at `file`. `total` is how many rows the source has; `maxRows` is the sheet's row
 * limit including the header, so anything past `maxRows - 1` data rows is left out and said so in the notes.
 */
export async function writeXlsx(file: string, sheet: string, cols: { label: string; kind: CellKind }[], rows: AsyncIterable<unknown[]> | Iterable<unknown[]>, total: number, maxRows: number): Promise<ExportOutcome> {
  const { default: ExcelJS } = await import('exceljs')
  const counters: Counters = { longCells: 0, stripped: 0 }
  const book = new ExcelJS.stream.xlsx.WorkbookWriter({ filename: file, useStyles: true, useSharedStrings: false })
  const ws = book.addWorksheet(sheetName(sheet), { views: [{ state: 'frozen', ySplit: 1 }] })
  ws.columns = cols.map((c) => ({ width: Math.min(40, Math.max(10, c.label.length + 2)), ...(NUM_FMT[c.kind] ? { style: { numFmt: NUM_FMT[c.kind] } } : {}) }))
  const head = ws.addRow(cols.map((c) => cleanText(c.label, counters)))
  head.font = { bold: true }
  head.commit()
  const limit = Math.max(0, Math.floor(maxRows) - 1)
  let written = 0
  try {
    for await (const r of rows) {
      if (written >= limit) break
      ws.addRow(cols.map((c, i) => xlsxCell(c.kind, r[i], counters))).commit()
      written++
    }
    ws.commit()
    await book.commit()
  } catch (e) {
    // Close the half-written file so it can be deleted (Windows will not remove an open file).
    await book.commit().catch(() => undefined)
    throw e
  }

  const notes: string[] = []
  if (total > written) notes.push(`Excel holds ${plural(Math.floor(maxRows), 'row')} per sheet, so only the first ${plural(written, 'row')} of ${total.toLocaleString('en-US')} were written. Export to CSV to get every row.`)
  if (counters.longCells > 0) notes.push(`${plural(counters.longCells, 'cell')} longer than ${XLSX_MAX_CELL_CHARS.toLocaleString('en-US')} characters ${counters.longCells === 1 ? 'was' : 'were'} shortened, which is the most an Excel cell can hold.`)
  if (counters.stripped > 0) notes.push(`Control characters Excel cannot store were removed from ${plural(counters.stripped, 'cell')}.`)
  return { rows: written, ...(total > written ? { totalRows: total } : {}), notes }
}
