import { BrowserWindow, dialog, ipcMain, type IpcMainInvokeEvent } from 'electron'
import { extname } from 'node:path'
import type { ExportFormat, ExportResult, Filter } from '../shared/types'
import { exportDatasetFile, exportTableFile, type ExportOutcome } from './exportData'
import { exportSql } from './sqlConsole'

const FORMATS: Record<ExportFormat, { name: string; label: string }> = {
  csv: { name: 'CSV (comma separated)', label: 'CSV' },
  xlsx: { name: 'Excel workbook', label: 'Excel' }
}

const message = (e: unknown): string => (e instanceof Error ? e.message : String(e))

/** A file name from the renderer's suggestion: no folders, no characters Windows rejects. */
function suggestedName(name: unknown, format: ExportFormat): string {
  const base = (typeof name === 'string' ? name : '').replace(/[\\/:*?"<>|\u0000-\u001F]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 100)
  return `${base || 'Sightline export'}.${format}`
}

/**
 * Asks where to save, then writes there. The renderer only says what to export and in which format; the path is whatever
 * the user picks in the native dialog, so a page script can never choose where a file lands.
 */
async function saveAs(
  event: IpcMainInvokeEvent,
  format: unknown,
  name: unknown,
  write: (path: string, format: ExportFormat) => Promise<ExportOutcome>
): Promise<ExportResult> {
  try {
    if (format !== 'csv' && format !== 'xlsx') throw new Error('Unknown export format')
    const win = BrowserWindow.fromWebContents(event.sender)
    const options = { title: `Export as ${FORMATS[format].label}`, defaultPath: suggestedName(name, format), filters: [{ name: FORMATS[format].name, extensions: [format] }] }
    const res = win ? await dialog.showSaveDialog(win, options) : await dialog.showSaveDialog(options)
    if (res.canceled || !res.filePath) return { status: 'canceled' }
    // Windows adds the extension of the chosen filter, but not when the user typed another one.
    const file = extname(res.filePath).toLowerCase() === `.${format}` ? res.filePath : `${res.filePath}.${format}`
    const out = await write(file, format)
    return { status: 'saved', file, ...out }
  } catch (e) {
    return { status: 'failed', error: message(e) }
  }
}

export function registerExportIpc(): void {
  ipcMain.handle('export-table', (event, table: unknown, format: unknown, name: unknown) => saveAs(event, format, name, (path, fmt) => exportTableFile(path, fmt, table)))
  ipcMain.handle('export-dataset', (event, id: unknown, filters: Filter[], format: unknown, name: unknown) =>
    saveAs(event, format, name, (path, fmt) => exportDatasetFile(path, fmt, String(id), filters ?? []))
  )
  // Every row of a SQL console query (#60), checked and run like the console does.
  ipcMain.handle('export-sql', (event, query: unknown, format: unknown, name: unknown) => saveAs(event, format, name, (path, fmt) => exportSql(path, fmt, query)))
}
