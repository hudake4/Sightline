// Reading and writing workspace files. Handles the one thing the pure format module cannot: file paths.
// In memory every file source holds an absolute `path`; on disk it is relative to the workspace file where
// possible, with the last absolute path kept as a fallback in case only the workspace file is moved.
import { existsSync } from 'node:fs'
import { readFile, rename, writeFile } from 'node:fs/promises'
import { dirname, isAbsolute, relative, resolve, sep } from 'node:path'
import * as db from './db'
import { setCalculatedFields } from './calcFields'
import { isFileSource, parseWorkspace, serializeWorkspace, type OpenedEntry, type Workspace } from '../shared/workspace'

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

/** Loads every dataset the workspace names. A file that is missing or fails to import never stops the others. */
export async function loadEntries(ws: Workspace, found: Record<string, boolean>): Promise<OpenedEntry[]> {
  const entries: OpenedEntry[] = []
  for (const d of ws.datasets) {
    if (!isFileSource(d.source)) {
      entries.push({ id: d.id, status: 'unsupported', message: `Needs a newer version of Sightline (dataset source "${d.source.kind}").` })
    } else if (!found[d.id]) {
      entries.push({ id: d.id, status: 'missing', message: 'File not found' })
    } else {
      try {
        // An Excel source names its worksheet; other files have none.
        const sheet = typeof d.source.sheet === 'string' && d.source.sheet ? { name: d.source.sheet } : undefined
        const entry: OpenedEntry = { id: d.id, status: 'loaded', dataset: await db.importFile(d.source.path, sheet) }
        // Calculated fields come back before the saved chart is checked against the columns, so charts that use them survive.
        if (d.calculatedFields?.length) {
          const res = await setCalculatedFields(entry.dataset!.id, d.calculatedFields)
          if (res.ok) {
            entry.dataset = res.dataset
            entry.calculatedFields = d.calculatedFields
          } else entry.message = `Calculated field "${res.field}" could not be restored: ${res.error}`
        }
        entries.push(entry)
      } catch (e) {
        entries.push({ id: d.id, status: 'error', message: e instanceof Error ? e.message : String(e) })
      }
    }
  }
  return entries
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
