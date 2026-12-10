import { BrowserWindow, dialog, ipcMain } from 'electron'
import { listTables } from './database'
import { forgetPassword, hasPassword, passwordFor, rememberPassword } from './dbCredentials'
import { beginImport } from './importIpc'
import { openDatabaseTable, sweepStaleDatabaseTemps } from './openDatabase'
import { checkConnection, checkTable, connectionKey, DatabaseError, describeDbError, needsPassword, type DbTableRef, type DbTablesResult } from '../shared/database'
import { isImportCanceled } from '../shared/import'
import type { OpenResult } from '../shared/types'

/** The most tables one request may open, and the longest password accepted. Anything else is not something the dialog sends. */
const MAX_TABLES = 200
const MAX_PASSWORD = 1024

const SQLITE_FILTERS = [
  { name: 'SQLite database', extensions: ['db', 'sqlite', 'sqlite3', 'db3', 's3db'] },
  { name: 'All files', extensions: ['*'] }
]

/**
 * Databases (#64). The window sends the connection details and, once, the password; the password is used for that connection,
 * remembered in this process for the session (dbCredentials.ts) and never returned, saved or logged. Opening tables is one import
 * operation, so the window shows the same progress panel with Cancel as for any other import (importIpc.ts).
 */
export function registerDatabaseIpc(): void {
  void sweepStaleDatabaseTemps().catch(() => undefined)

  ipcMain.handle('db-tables', async (_event, rawConnection: unknown, rawPassword: unknown): Promise<DbTablesResult> => {
    const checked = checkConnection(rawConnection)
    if (!checked.ok) return { ok: false, error: checked.error }
    const connection = checked.value
    const key = connectionKey(connection)
    const given = typeof rawPassword === 'string' && rawPassword.length <= MAX_PASSWORD ? rawPassword : undefined
    const password = needsPassword(connection) ? (given ?? passwordFor(key)) : undefined
    try {
      const tables = await listTables(connection, password)
      if (needsPassword(connection) && password !== undefined) rememberPassword(key, password)
      return { ok: true, tables }
    } catch (e) {
      // A remembered password that no longer works (it was changed) is not tried again.
      if (given === undefined && e instanceof DatabaseError && e.connection) forgetPassword(key)
      return { ok: false, error: e instanceof DatabaseError ? e.message : describeDbError(e, connection, password) }
    }
  })

  ipcMain.handle('db-open', async (event, rawConnection: unknown, rawTables: unknown): Promise<OpenResult> => {
    const checked = checkConnection(rawConnection)
    if (!checked.ok) return { datasets: [], errors: [checked.error] }
    const list = Array.isArray(rawTables) ? rawTables.slice(0, MAX_TABLES) : []
    const tables: DbTableRef[] = []
    for (const raw of list) {
      const t = checkTable(raw)
      if (t.ok) tables.push(t.value)
    }
    if (tables.length === 0) return { datasets: [], errors: ['Choose at least one table.'] }
    const op = beginImport(event.sender, tables.length)
    const result: OpenResult = { datasets: [], errors: [] }
    try {
      for (const table of tables) {
        try {
          result.datasets.push(await openDatabaseTable(checked.value, table, { run: op }))
        } catch (e) {
          if (isImportCanceled(e)) return { ...result, canceled: true }
          const message = e instanceof DatabaseError ? e.message : `Could not open the table: ${e instanceof Error ? e.message : String(e)}`
          result.errors.push(message)
          // The database itself is out of reach: the other tables would only repeat the message.
          if (e instanceof DatabaseError && e.connection) break
        }
      }
      return result
    } finally {
      op.end()
    }
  })

  ipcMain.handle('db-session', (_event, rawConnection: unknown): boolean => {
    const checked = checkConnection(rawConnection)
    return checked.ok && (!needsPassword(checked.value) || hasPassword(connectionKey(checked.value)))
  })

  ipcMain.handle('db-pick-file', async (event): Promise<string | null> => {
    const win = BrowserWindow.fromWebContents(event.sender) ?? undefined
    const options = { title: 'Open a SQLite database', properties: ['openFile' as const], filters: SQLITE_FILTERS }
    const res = win ? await dialog.showOpenDialog(win, options) : await dialog.showOpenDialog(options)
    return res.canceled || res.filePaths.length === 0 ? null : res.filePaths[0]
  })
}
