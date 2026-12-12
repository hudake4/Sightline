import { stat } from 'node:fs/promises'
import type { DatasetInfo, SheetChoice, RefreshResult } from '../shared/types'
import { isImportCanceled } from '../shared/import.ts'
import { diffColumns, refreshSource } from '../shared/refresh.ts'
import type { StepStatus } from '../shared/cleaning.ts'
import { calculatedFieldsOf, restoreCalculatedFields } from './calcFields.ts'
import { cleaningStepsOf, restoreCleaningSteps } from './cleaning.ts'
import * as db from './db.ts'
import { releaseWorkbook } from './excel.ts'
import { openUrlDataset, type OpenUrlOptions } from './openUrl.ts'
import { openDatabaseTable } from './openDatabase.ts'

// Refresh a dataset from disk (#50): re-import its file into the same dataset id.
//
// The import itself is db.importFile with `replaceId` (#51): the new table is built next to the old one and swapped in
// when it is complete, so a missing file, an unreadable file, a sheet that is gone, or a Cancel leaves the old data exactly
// as it was. What this module adds is what `importFile` deliberately leaves to its caller:
//  - the same file, worksheet and header row as the dataset was opened with (shared/refresh.ts `refreshSource`); a dataset
//    opened from a web address is downloaded again with openUrlDataset (#49) through the same `replaceId` and `prepare`, and a
//    table of a database (#64) is read again with openDatabaseTable, using the password this session remembers (a session
//    without it fails with a message that says to connect again; the old data stays);
//  - the dataset's calculated fields, re-applied one by one so a field whose input column vanished is reported and the others
//    still work (calcFields.ts `restoreCalculatedFields`), inside importFile's `prepare` hook so the id never answers with a
//    half-restored dataset;
//  - the dataset's cleaning steps (#65), re-applied first and the same way (a step that no longer fits is reported in
//    `cleaningStatus` and skipped, never fatal), because the calculated fields read the cleaned columns;
//  - the dataset's name (Excel sheets add " / sheet" on import) and a report of added / removed / retyped columns.
// What the session keeps (charts, filters, pins) lives in the renderer and is reconciled there.

/** The importer to use: `db.importFile`, or `op.importFile` of an import operation (progress and Cancel, importIpc.ts). */
export type Importer = (path: string, sheet: SheetChoice | undefined, options: db.ImportOptions) => Promise<DatasetInfo>

/** Datasets being refreshed right now; a second request for the same one is refused, not queued. */
const running = new Set<string>()

/** DuckDB's message as one readable line, without the error class it prefixes ("IO Error: …"). */
const reason = (e: unknown): string =>
  (e instanceof Error ? e.message : String(e))
    .split('\n')[0]
    .replace(/^[\w ]*Error: /, '')
    .slice(0, 240)
    .trim()

const unchanged = ' The data on screen is unchanged.'

/** True for DuckDB's "the file is not there" errors (it reports a deleted file as `No files found that match the pattern`). */
export function isMissingFileError(e: unknown): boolean {
  const code = (e as NodeJS.ErrnoException | null)?.code
  if (code === 'ENOENT' || code === 'ENOTDIR') return true
  return /No files found that match the pattern|No such file or directory|cannot find the (?:file|path) specified/i.test(e instanceof Error ? e.message : String(e))
}

/**
 * `importer` re-reads a file. A dataset that came from a web address (#49) is downloaded again with `openUrlDataset` instead
 * (`urlOptions`: the address policy and the import operation, so the download shows the same progress and Cancel; see
 * refreshIpc.ts). `replaceId` makes both keep the dataset id and leave the old data in place on any failure or cancel.
 */
export async function refreshDataset(id: string, importer: Importer = db.importFile, urlOptions: OpenUrlOptions = {}): Promise<RefreshResult> {
  let old: db.Dataset
  try {
    old = db.get(id)
  } catch (e) {
    return { ok: false, canceled: false, error: reason(e) }
  }
  const source = refreshSource(old)
  if (!source.ok) return { ok: false, canceled: false, error: source.error }
  if (running.has(id)) return { ok: false, canceled: false, error: `${old.name} is already being refreshed.` }
  running.add(id)
  try {
    if (!source.url && !source.db) {
      try {
        if (!(await stat(source.path)).isFile()) throw Object.assign(new Error('not a file'), { code: 'EISDIR' })
      } catch (e) {
        const code = (e as NodeJS.ErrnoException).code
        return { ok: false, canceled: false, error: `Could not refresh ${old.name}: ${code === 'ENOENT' || code === 'ENOTDIR' ? `the file is no longer at ${source.path}` : `the file cannot be read (${reason(e)})`}.${unchanged}` }
      }
    }
    const fields = calculatedFieldsOf(old)
    const steps = cleaningStepsOf(old)
    let outcome: Awaited<ReturnType<typeof restoreCalculatedFields>> = { applied: [], failures: [] }
    let cleaningStatus: StepStatus[] = []
    releaseWorkbook() // never serve a parsed workbook from before the edit
    const prepare = async (fresh: db.Dataset): Promise<void> => {
      fresh.name = old.name
      // Cleaning first (#65): the calculated fields read the cleaned columns. A step that no longer applies is reported and
      // kept (the renderer keeps listing it); it never fails the refresh.
      if (steps.length) cleaningStatus = (await restoreCleaningSteps(fresh, steps)).status
      outcome = await restoreCalculatedFields(fresh, fields)
      // Closed while it was loading: do not bring it back.
      if (!db.loadedDatasets().some((d) => d.id === id)) throw new Error(`${old.name} was closed`)
    }
    const dataset = source.db
      ? await openDatabaseTable(source.db.connection, source.db.table, { run: urlOptions.run, signal: urlOptions.signal, onProgress: urlOptions.onProgress, prepare }, id)
      : source.url
        ? await openUrlDataset(source.path, { ...urlOptions, prepare }, id)
        : await importer(source.path, source.sheet, { replaceId: id, prepare })
    return { ok: true, dataset, changes: diffColumns(old.columns, dataset.columns), calcFields: outcome.applied, calcFailures: outcome.failures, ...(steps.length ? { cleaningStatus } : {}) }
  } catch (e) {
    if (isImportCanceled(e)) return { ok: false, canceled: true, error: `Refresh of ${old.name} was canceled.${unchanged}` }
    // The file went away between the check above and DuckDB opening it: say so the same way, not with DuckDB's own words.
    if (!source.url && !source.db && isMissingFileError(e)) return { ok: false, canceled: false, error: `Could not refresh ${old.name}: the file is no longer at ${source.path}.${unchanged}` }
    return { ok: false, canceled: false, error: `Could not refresh ${old.name}: ${reason(e).replace(/\.$/, '')}.${unchanged}` }
  } finally {
    running.delete(id)
    releaseWorkbook()
  }
}
