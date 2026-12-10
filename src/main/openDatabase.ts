// Open a table of a database (#64): read it out of the database into a temp CSV, then import that file through the one import
// pipeline (db.importFile), like openUrl.ts does for a download. The dataset's `path` is the table's reference (shared/database.ts
// `dbRef`: no password), its `db` says where it came from, and Refresh reads the table again.
//
// This module has no Electron imports so Node test scripts can run it (the window-facing part is databaseIpc.ts).
import { mkdtemp, readdir, rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import * as db from './db.ts'
import { readTableToCsv } from './database.ts'
import { passwordFor } from './dbCredentials.ts'
import { connectionKey, DatabaseError, dbRef, describeConnection, needsPassword, tableName, type DbConnection, type DbOrigin, type DbTableRef } from '../shared/database.ts'
import { isImportCanceled, type ImportProgress } from '../shared/import.ts'
import type { DatasetInfo, SheetChoice } from '../shared/types'

/** Temp folders of a read carry this prefix, so a leftover from a crash can be recognised and swept. They hold table data: never keep them. */
export const DB_TEMP_PREFIX = 'sightline-db-'

/** How the window's import operation (importIpc.ts `beginImport`) looks to this module: only what is used. */
export interface DbImportRunner {
  readonly signal: AbortSignal
  importFile(path: string, sheet?: SheetChoice, options?: db.ImportOptions & { label?: string; afterDownload?: boolean }): Promise<DatasetInfo>
  report?(progress: ImportProgress, label: string, startsFile?: boolean): void
}

export interface OpenDatabaseOptions {
  /** The window's import operation: progress goes to the window and its Cancel stops the read and the import. */
  run?: DbImportRunner
  /** Without `run`: cancels, and receives progress of the read and of the import. */
  signal?: AbortSignal
  onProgress?: (p: ImportProgress) => void
  /** Passed to `importFile` (see ImportOptions.prepare): Refresh restores calculated fields with it. */
  prepare?: db.ImportOptions['prepare']
  /** The password to use; by default the one this session remembers for the connection (dbCredentials.ts). */
  password?: string
  /** Tests only. */
  maxBytes?: number
}

const cleanups = new Set<Promise<unknown>>()

/** Resolves once the temp folders of cancelled reads are gone (they wait for DuckDB to let go of the file). */
export async function databaseCleanupsSettled(): Promise<void> {
  while (cleanups.size > 0) await Promise.allSettled([...cleanups])
}

const removeDir = (dir: string): Promise<void> => rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }).catch(() => undefined)

/** DuckDB's message with our temp path taken out. */
function tidy(e: unknown, paths: string[]): string {
  let text = (e instanceof Error ? e.message : String(e)).split('\n')[0].replace(/^Error invoking remote method '[^']+': (Error: )?/, '')
  for (const p of paths) text = text.split(p).join('the table data')
  return text.length > 300 ? `${text.slice(0, 300)}…` : text
}

/**
 * Reads a table of a database and imports it as a dataset named after the table. The temp file is removed whatever happens
 * (after a cancel, once DuckDB has stopped reading it).
 *
 * `replaceId` re-imports into an existing dataset (see db.importFile): this one call is what Refresh uses for a dataset from a
 * database: `openDatabaseTable(ds.db.connection, ds.db.table, { run }, ds.id)`.
 * Rejects with DatabaseError (message fit for the user; `needsPassword` when only the password is missing) or ImportCanceledError.
 */
export async function openDatabaseTable(connection: DbConnection, table: DbTableRef, opts: OpenDatabaseOptions = {}, replaceId?: string): Promise<DatasetInfo> {
  const origin: DbOrigin = { connection, table }
  const ref = dbRef(connection, table)
  const name = tableName(table)
  const password = needsPassword(connection) ? (opts.password ?? passwordFor(connectionKey(connection))) : undefined
  if (needsPassword(connection) && password === undefined) {
    throw new DatabaseError(`The password for ${describeConnection(connection)} is not known in this session. Choose Open database… and connect to it again to enter it.`, { needsPassword: true })
  }
  const signal = opts.run?.signal ?? opts.signal
  const t0 = performance.now()
  const dir = await mkdtemp(join(tmpdir(), DB_TEMP_PREFIX))
  const file = join(dir, 'table.csv')
  let importing = false
  let canceled = false
  let announced = false
  const report = (p: ImportProgress): void => {
    opts.onProgress?.(p)
    opts.run?.report?.(p, name, !announced)
    announced = true
  }
  try {
    // Tells the window at once that something started (and under which operation id to cancel it).
    report({ phase: 'fetching', fraction: null, rows: 0, elapsedMs: 0, bytes: 0 })
    const read = await readTableToCsv(connection, password, table, file, {
      signal,
      maxBytes: opts.maxBytes,
      onProgress: ({ rows, bytes }) => report({ phase: 'fetching', fraction: null, rows, elapsedMs: performance.now() - t0, bytes })
    })
    importing = true
    const options: db.ImportOptions = { signal, replaceId, format: '.csv', typed: read.columns, db: origin, origin: { path: ref, name }, onProgress: opts.onProgress, prepare: opts.prepare }
    try {
      return await (opts.run ? opts.run.importFile(file, undefined, { ...options, afterDownload: true }) : db.importFile(file, undefined, options))
    } catch (e) {
      if (isImportCanceled(e)) throw e
      throw new DatabaseError(`${name} was read from the database but could not be loaded: ${tidy(e, [file, dir])}`)
    }
  } catch (e) {
    canceled = isImportCanceled(e)
    throw e
  } finally {
    // After a cancel DuckDB may still be scanning the file for a moment (importFile has already returned): wait for it.
    if (canceled && importing) {
      const done = db.importsSettled().then(() => removeDir(dir))
      cleanups.add(done)
      void done.finally(() => cleanups.delete(done))
    } else await removeDir(dir)
  }
}

/** Removes temp folders that reads left behind (the app was killed mid-read). Only our own, only old ones. */
export async function sweepStaleDatabaseTemps(maxAgeMs = 60 * 60 * 1000): Promise<number> {
  let removed = 0
  const root = tmpdir()
  for (const entry of await readdir(root).catch(() => [] as string[])) {
    if (!entry.startsWith(DB_TEMP_PREFIX)) continue
    const dir = join(root, entry)
    try {
      if (Date.now() - (await stat(dir)).mtimeMs < maxAgeMs) continue
      await rm(dir, { recursive: true, force: true })
      removed++
    } catch {
      // In use or already gone: leave it.
    }
  }
  return removed
}
