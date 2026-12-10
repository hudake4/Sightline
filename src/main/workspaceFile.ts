// Reading and writing workspace files. Handles the one thing the pure format module cannot: file paths.
// In memory every file source holds an absolute `path`; on disk it is relative to the workspace file where
// possible, with the last absolute path kept as a fallback in case only the workspace file is moved.
import { existsSync } from 'node:fs'
import { readFile, rename, writeFile } from 'node:fs/promises'
import { dirname, isAbsolute, relative, resolve, sep } from 'node:path'
import * as db from './db'
import type { DatasetInfo, SheetChoice } from '../shared/types'
import type { StepStatus } from '../shared/cleaning'
import { setCalculatedFields } from './calcFields'
import { setCleaningSteps } from './cleaning'
import { createJoin } from './join'
import { saveSql } from './sqlConsole'
import { openUrlDataset } from './openUrl'
import { openDatabaseTable } from './openDatabase'
import { connectionKey, DatabaseError, dbOriginOf, type DbOrigin } from '../shared/database'
import { isFileSource, isUrlSource, joinDefOf, parseWorkspace, serializeWorkspace, sheetChoiceOf, sqlDefOf, type OpenedEntry, type Workspace, type WorkspaceDataset } from '../shared/workspace'

export interface LoadedWorkspaceFile {
  workspace: Workspace
  warnings: string[]
  /** Dataset ids whose file source exists on disk. Entries of other kinds are absent. */
  found: Record<string, boolean>
}

/** Turns absolute file paths into the on-disk form. `file` is where the workspace is being written. */
export function relativizeWorkspace(ws: Workspace, file: string): Workspace {
  const dir = dirname(file)
  return {
    ...ws,
    datasets: ws.datasets.map((d) => {
      if (!isFileSource(d.source) || !isAbsolute(d.source.path)) return d
      const abs = d.source.path
      const rel = relative(dir, abs)
      // Different drive (or same folder name clash): there is no usable relative form.
      if (!rel || isAbsolute(rel)) return d
      return { ...d, source: { ...d.source, path: rel.split(sep).join('/'), absolutePath: abs } }
    })
  }
}

/** Resolves stored paths to absolute ones. Tries the relative path first, then the saved absolute path. */
export function absolutizeWorkspace(
  ws: Workspace,
  file: string | null,
  exists: (p: string) => boolean = existsSync
): { workspace: Workspace; found: Record<string, boolean> } {
  const found: Record<string, boolean> = {}
  const datasets = ws.datasets.map((d) => {
    if (!isFileSource(d.source)) return d
    const { absolutePath, ...source } = d.source
    const candidates: string[] = []
    if (isAbsolute(source.path)) candidates.push(source.path)
    else if (file) candidates.push(resolve(dirname(file), ...source.path.split(/[\\/]+/)))
    if (typeof absolutePath === 'string' && isAbsolute(absolutePath)) candidates.push(absolutePath)
    const hit = candidates.find(exists)
    found[d.id] = hit !== undefined
    // When nothing exists keep the best guess so pins and the "locate" prompt can still name the file.
    return { ...d, source: { ...source, path: hit ?? candidates[0] ?? source.path } }
  })
  return { workspace: { ...ws, datasets }, found }
}

export async function loadWorkspaceFile(file: string, exists?: (p: string) => boolean): Promise<LoadedWorkspaceFile> {
  const { workspace, warnings } = parseWorkspace(await readFile(file, 'utf8'))
  const abs = absolutizeWorkspace(workspace, file, exists)
  return { workspace: abs.workspace, warnings, found: abs.found }
}

/** Re-applies a dataset's saved calculated fields before its chart is checked against the columns, so charts that use them survive. */
async function restoreCalculatedFields(d: WorkspaceDataset, entry: OpenedEntry): Promise<void> {
  if (!d.calculatedFields?.length || !entry.dataset) return
  const res = await setCalculatedFields(entry.dataset.id, d.calculatedFields)
  if (res.ok) {
    entry.dataset = res.dataset
    entry.calculatedFields = d.calculatedFields
  } else {
    const calc = `Calculated field "${res.field}" could not be restored: ${res.error}`
    entry.message = entry.message ? `${entry.message} ${calc}` : calc
  }
}

/**
 * Re-applies a dataset's saved cleaning steps (#65). This runs before the calculated fields, which may read columns the steps
 * create or retype. It is forgiving (`restore`): a step that no longer applies is reported in `entry.cleaningStatus` and
 * skipped, but every step, failed ones included, stays in `entry.cleaning` so the next save does not lose it.
 */
async function restoreCleaning(d: WorkspaceDataset, entry: OpenedEntry): Promise<void> {
  const steps = d.cleaning
  if (!steps?.length || !entry.dataset) return
  entry.cleaning = steps
  const rows = entry.dataset.rowCount
  const allFailed = (error: string): StepStatus[] => steps.map((s) => ({ id: s.id, state: 'failed', error, rowsBefore: rows, rowsAfter: rows, cellsChanged: 0 }))
  try {
    const res = await setCleaningSteps(entry.dataset.id, steps, 'restore')
    if (res.ok) {
      entry.dataset = res.dataset
      entry.cleaningStatus = res.status
    } else {
      // Reported once per step, with the reason, by `cleaningNotes` from this status: no second message here.
      entry.cleaningStatus = allFailed(res.error)
    }
  } catch (e) {
    const error = (e instanceof Error ? e.message : String(e)).replace(/^Error invoking remote method '[^']+': (Error: )?/, '')
    entry.cleaningStatus = allFailed(error)
  }
}

/** What a freshly loaded dataset gets from its workspace entry: the cleaning steps first, then the calculated fields that read the cleaned columns. */
async function restoreEntry(d: WorkspaceDataset, entry: OpenedEntry): Promise<void> {
  await restoreCleaning(d, entry)
  await restoreCalculatedFields(d, entry)
}

const failure = (id: string, status: 'missing' | 'unsupported' | 'error', e: unknown): OpenedEntry => ({
  id,
  status,
  message: (e instanceof Error ? e.message : String(e)).replace(/^Error invoking remote method '[^']+': (Error: )?/, '')
})

/**
 * How a workspace file is imported. The window passes one that reports progress and can be cancelled (importIpc.ts); after a
 * cancel every remaining file fails with "Import canceled", so those datasets stay in the workspace as not loaded (Locate
 * brings them back) instead of being lost.
 */
export type FileLoader = (path: string, sheet?: SheetChoice) => Promise<DatasetInfo>
/** How a `url` source is loaded: downloaded again, every time the workspace opens (see openUrl.ts). */
export type UrlLoader = (url: string) => Promise<DatasetInfo>
/**
 * How a `db` source is loaded: the table is read again from the database, with the password this session remembers for the
 * connection (main/dbCredentials.ts). Without one, or with the database unreachable, the dataset stays under "Not loaded" with
 * the reason, and its charts and pins are kept.
 */
export type DbLoader = (origin: DbOrigin) => Promise<DatasetInfo>

/** Connections found unreachable while one workspace opens (by `connectionKey`), with the message: tried once, not once per table. */
type DownConnections = Map<string, string>

/** Loads one workspace dataset: a file is imported, a web address is downloaded, a table is read from its database, a join is rebuilt from the datasets that are already loaded. */
async function loadEntry(d: WorkspaceDataset, found: Record<string, boolean>, load: FileLoader, loadUrl: UrlLoader, loadDb: DbLoader, down: DownConnections): Promise<OpenedEntry> {
  if (d.source.kind === 'join') {
    const def = joinDefOf(d.source)
    if (!def) return failure(d.id, 'error', 'The saved join is not valid.')
    try {
      const entry: OpenedEntry = { id: d.id, status: 'loaded', dataset: await createJoin(def) }
      await restoreEntry(d, entry)
      return entry
    } catch (e) {
      // Typically one of the files it joins is not open; the entry stays so the join can be re-created.
      return failure(d.id, 'error', e)
    }
  }
  if (d.source.kind === 'sql') {
    const def = sqlDefOf(d.source)
    if (!def) return failure(d.id, 'error', 'The saved query is not valid.')
    try {
      const entry: OpenedEntry = { id: d.id, status: 'loaded', dataset: await saveSql(def.query, def.name) }
      await restoreEntry(d, entry)
      return entry
    } catch (e) {
      // Typically a dataset the query reads is not open; the entry stays so the result can be built again.
      return failure(d.id, 'error', e)
    }
  }
  if (isUrlSource(d.source)) {
    // No "missing" check: the address is tried. A failure (offline, 404, not data) leaves the entry under "Not loaded" with the reason.
    try {
      const entry: OpenedEntry = { id: d.id, status: 'loaded', dataset: await loadUrl(d.source.url) }
      await restoreEntry(d, entry)
      return entry
    } catch (e) {
      return failure(d.id, 'error', e)
    }
  }
  if (d.source.kind === 'db') {
    const origin = dbOriginOf(d.source)
    if (!origin) return failure(d.id, 'error', 'The saved database connection is not valid.')
    const key = connectionKey(origin.connection)
    const known = down.get(key)
    if (known) return failure(d.id, 'error', known)
    try {
      const entry: OpenedEntry = { id: d.id, status: 'loaded', dataset: await loadDb(origin) }
      await restoreEntry(d, entry)
      return entry
    } catch (e) {
      // Offline, a wrong password, a missing file: the other tables of this connection are not tried (each would wait for the same timeout).
      if (e instanceof DatabaseError && e.connection) down.set(key, e.message)
      return failure(d.id, 'error', e)
    }
  }
  if (!isFileSource(d.source)) return failure(d.id, 'unsupported', `Needs a newer version of Sightline (dataset source "${d.source.kind}").`)
  if (!found[d.id]) return failure(d.id, 'missing', 'File not found')
  try {
    // An Excel source names its worksheet and the header row the user picked; other files have neither. A file saved
    // before the header row was remembered (or with an unusable value) falls back to the suggested row.
    const entry: OpenedEntry = { id: d.id, status: 'loaded', dataset: await load(d.source.path, sheetChoiceOf(d.source) ?? undefined) }
    await restoreEntry(d, entry)
    return entry
  } catch (e) {
    return failure(d.id, 'error', e)
  }
}

/**
 * Loads every dataset the workspace names. A file that is missing or fails to import never stops the others.
 * Files load first. Joins and saved queries (#60) are built from loaded datasets, and may read each other (a join of a query's
 * result, a query over a join), so they are tried in rounds: whatever could not be built is tried again after the others,
 * until a round builds nothing new.
 */
export async function loadEntries(
  ws: Workspace,
  found: Record<string, boolean>,
  load: FileLoader = (path, sheet) => db.importFile(path, sheet),
  loadUrl: UrlLoader = (url) => openUrlDataset(url),
  loadDb: DbLoader = (origin) => openDatabaseTable(origin.connection, origin.table)
): Promise<OpenedEntry[]> {
  const byId = new Map<string, OpenedEntry>()
  const down: DownConnections = new Map()
  const derived = (d: WorkspaceDataset): boolean => d.source.kind === 'join' || d.source.kind === 'sql'
  for (const d of ws.datasets) if (!derived(d)) byId.set(d.id, await loadEntry(d, found, load, loadUrl, loadDb, down))
  let waiting = ws.datasets.filter(derived)
  while (waiting.length > 0) {
    const failed: WorkspaceDataset[] = []
    for (const d of waiting) {
      const entry = await loadEntry(d, found, load, loadUrl, loadDb, down)
      byId.set(d.id, entry)
      if (entry.status !== 'loaded') failed.push(d)
    }
    if (failed.length === waiting.length) break // nothing new in this round: what is left cannot be built
    waiting = failed
  }
  return ws.datasets.map((d) => byId.get(d.id)!)
}

/** Writes `ws` (absolute paths in memory) to `file`; replaces the old file only once the new one is complete. */
export async function saveWorkspaceFile(ws: Workspace, file: string): Promise<void> {
  const tmp = `${file}.tmp`
  await writeFile(tmp, serializeWorkspace(relativizeWorkspace(ws, file)), 'utf8')
  await rename(tmp, file)
}

/** Autosave form: absolute paths only, since the file lives in app data and is never moved with the data. */
export async function saveSessionFile(ws: Workspace, file: string): Promise<void> {
  const tmp = `${file}.tmp`
  await writeFile(tmp, serializeWorkspace(ws), 'utf8')
  await rename(tmp, file)
}
