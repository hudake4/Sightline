// Refresh a dataset from disk (#50): the pure parts, shared by the main process (what to re-read, what changed) and the
// renderer (what to tell the user, which charts lost columns). No fs / electron / React, so Node test scripts can import it.
import { describeStep, type CleaningStep, type StepStatus } from './cleaning.ts'
import { isDbRef, type DbOrigin } from './database.ts'
import { isUrlRef } from './importUrl.ts'
import { sourceKey } from './join.ts'
import type { ChartSpec, ColumnInfo, DatasetInfo, Filter, SheetChoice } from './types'
import { reconcileSpec, type SavedSpec } from './workspace.ts'

// ---- What changed in the file ----------------------------------------------------------------------------------------

export interface ColumnChanges {
  added: string[]
  removed: string[]
  /** Same name, different DuckDB type (an INTEGER column that now holds text, say). */
  retyped: { name: string; from: string; to: string }[]
}

/** Columns the file itself supplies: not calculated fields and not the numeric codes Sightline derives from text. */
const imported = (c: ColumnInfo): boolean => !c.calculated && !c.coded

export function diffColumns(before: ColumnInfo[], after: ColumnInfo[]): ColumnChanges {
  const was = new Map(before.filter(imported).map((c) => [c.name, c]))
  const now = new Map(after.filter(imported).map((c) => [c.name, c]))
  const changes: ColumnChanges = { added: [], removed: [], retyped: [] }
  for (const [name, c] of now) {
    const old = was.get(name)
    if (!old) changes.added.push(name)
    else if (old.type !== c.type) changes.retyped.push({ name, from: old.type, to: c.type })
  }
  for (const name of was.keys()) if (!now.has(name)) changes.removed.push(name)
  return changes
}

export const hasColumnChanges = (c: ColumnChanges): boolean => c.added.length + c.removed.length + c.retyped.length > 0

// ---- What to re-read -------------------------------------------------------------------------------------------------

/**
 * What Refresh re-imports: the file, and for Excel the worksheet and header row the dataset was opened with. For a dataset
 * opened from a web address (#49) `path` is that address and `url` is set: it is downloaded again, not read from disk.
 */
export type RefreshSource = { ok: true; path: string; sheet?: SheetChoice; url?: true; db?: DbOrigin } | { ok: false; error: string }

/** `https://…`, `s3://…`: two or more letters before `://`, so a Windows drive (`C:\` or `C:/`) is never mistaken for one. */
const SCHEME = /^[a-z][a-z0-9+.-]+:\/\//i

/**
 * Where a dataset's data comes from, as far as Refresh is concerned. This is the seam for datasets that are not a plain
 * file on disk. A joined dataset is a snapshot of other datasets and answers with a readable reason. A dataset opened from
 * a web address (#49) is downloaded again (`url: true`; main/refresh.ts does it with openUrlDataset). Any other scheme
 * (`s3://…`) has no way to be re-read and answers with a reason.
 */
export function refreshSource(ds: Pick<DatasetInfo, 'name' | 'path' | 'sheet' | 'headerRow' | 'join'> & { db?: DbOrigin }): RefreshSource {
  if (ds.join) return { ok: false, error: `${ds.name} is a joined dataset, a snapshot of other datasets. Refresh the files it was built from, then close the join and create it again.` }
  // A table of a database (#64) is read again from the database (main/refresh.ts), with the password this session remembers.
  if (ds.db) return { ok: true, path: ds.path, db: ds.db }
  if (isDbRef(ds.path)) return { ok: false, error: `${ds.name} was read from a database, but its connection is not known any more. Open the table again from Open database…` }
  if (isUrlRef(ds.path)) return { ok: true, path: ds.path, url: true }
  if (SCHEME.test(ds.path)) return { ok: false, error: `${ds.name} did not come from a file on this computer, so there is nothing on disk to refresh.` }
  if (ds.sheet === undefined) return { ok: true, path: ds.path }
  const row = ds.headerRow
  return { ok: true, path: ds.path, sheet: { name: ds.sheet, ...(typeof row === 'number' && Number.isInteger(row) && row >= 1 ? { headerRow: row } : {}) } }
}

/** Whether the sidebar should offer Refresh for this dataset. */
export const canRefresh = (ds: Pick<DatasetInfo, 'name' | 'path' | 'sheet' | 'headerRow' | 'join'> & { db?: DbOrigin }): boolean => refreshSource(ds).ok

// ---- What the session keeps ------------------------------------------------------------------------------------------

/**
 * A chart spec fitted to the columns a dataset has now: fields and filters that name a column that is gone are left out
 * (`removed` lists them), the rest of the chart is untouched. A measure that is gone falls back to counting rows, as when
 * a calculated field is deleted (lib/calcFields.ts).
 */
export function fitSpecToColumns<T extends SavedSpec | ChartSpec>(spec: T, columns: { name: string }[]): { spec: T; removed: string[] } {
  const { spec: next, dropped } = reconcileSpec(spec, columns)
  if (spec.y !== undefined && next.y === undefined) next.agg = 'count'
  return { spec: next, removed: dropped }
}

/** Shared (dashboard) filters whose field is gone. They are ignored by every chart (mergeFilters), never sent to a query. */
export const filtersWithout = (filters: Filter[], columns: { name: string }[]): Filter[] => {
  const known = new Set(columns.map((c) => c.name))
  return filters.filter((f) => !known.has(f.field))
}

/**
 * Joined datasets that were built (directly or through another join) from the refreshed one. They are snapshots and keep
 * the old rows, so the user is told they are out of date.
 */
export function staleJoins(refreshed: Pick<DatasetInfo, 'path' | 'sheet'>, all: DatasetInfo[]): DatasetInfo[] {
  const stale = new Set([sourceKey(refreshed)])
  const out: DatasetInfo[] = []
  for (let grew = true; grew; ) {
    grew = false
    for (const d of all) {
      if (!d.join || out.includes(d) || !(stale.has(d.join.left) || stale.has(d.join.right))) continue
      out.push(d)
      stale.add(sourceKey(d))
      grew = true
    }
  }
  return out
}

// ---- What to tell the user -------------------------------------------------------------------------------------------

/** One chart (the Explore chart, a dashboard card) and the removed columns it used. */
export interface ChartUse {
  where: string
  removed: string[]
}

export interface RefreshReport {
  name: string
  rowsBefore: number
  rowsAfter: number
  changes: ColumnChanges
  /** Calculated fields that could not be applied to the new data. */
  calcFailures: { name: string; error: string }[]
  /** Cleaning steps (#65) that no longer apply to the new data (see `cleaningIssues`). They are kept in the list. */
  cleaningIssues?: CleaningIssue[]
  uses: ChartUse[]
  /** Fields of dashboard filters that are no longer in the data. */
  ignoredFilters: string[]
  staleJoins: string[]
  /** The dataset was downloaded again (opened from a web address) instead of read from disk. */
  fromUrl?: boolean
  /** The table was read again from the database (#64). */
  fromDb?: boolean
}

/** A cleaning step that could not be applied to the refreshed data: what it does, and why it did not apply. */
export interface CleaningIssue {
  step: string
  error: string
}

/**
 * The steps among `steps` whose status is failed (the column is gone, the data no longer fits) or unsupported (from a newer
 * build). Switched-off and no-op steps are not problems. `status` is `RefreshResult.cleaningStatus`.
 */
export function cleaningIssues(steps: CleaningStep[] | undefined, status: StepStatus[] | undefined): CleaningIssue[] {
  const out: CleaningIssue[] = []
  for (const s of status ?? []) {
    if (s.state !== 'failed' && s.state !== 'unsupported') continue
    const step = steps?.find((x) => x.id === s.id)
    out.push({ step: step ? describeStep(step) : 'A cleaning step', error: s.state === 'unsupported' ? 'it needs a newer version of Sightline' : s.error || 'it no longer fits the data' })
  }
  return out
}

const count = (n: number): string => n.toLocaleString('en-US')
const quoted = (names: string[]): string => names.map((n) => `"${n}"`).join(', ')

/** The one notice shown after a refresh: one line per kind of thing that needs attention. Never empty. */
export function summarizeRefresh(r: RefreshReport): string[] {
  const rows = r.rowsBefore === r.rowsAfter ? `${count(r.rowsAfter)} rows` : `${count(r.rowsBefore)} → ${count(r.rowsAfter)} rows`
  const lines = [`Refreshed ${r.name} ${r.fromDb ? 'by reading the table again from the database' : r.fromUrl ? 'by downloading it again' : 'from disk'}: ${rows}. Charts, filters, calculated fields and dashboard pins were kept.`]
  const { added, removed, retyped } = r.changes
  const parts = [
    ...(added.length ? [`added ${quoted(added)}`] : []),
    ...(removed.length ? [`removed ${quoted(removed)}`] : []),
    ...(retyped.length ? [`changed type of ${retyped.map((c) => `"${c.name}" (${c.from} → ${c.to})`).join(', ')}`] : [])
  ]
  if (parts.length) lines.push(`Columns changed: ${parts.join('; ')}.`)
  for (const f of r.calcFailures) lines.push(`Calculated field "${f.name}" no longer works and was removed: ${f.error}`)
  // Unlike a calculated field, a step that no longer applies is kept (switched to "could not apply") so it can come back.
  for (const c of r.cleaningIssues ?? []) lines.push(`Cleaning step "${c.step}" no longer applies to the new data and was skipped: ${c.error}. It stays in the cleaning steps; remove it if you no longer need it.`)
  if (r.uses.length) lines.push(`Charts that used removed columns: ${r.uses.map((u) => `${u.where} (${quoted(u.removed)})`).join('; ')}. They keep everything else.`)
  if (r.ignoredFilters.length) lines.push(`Dashboard filters on removed columns are ignored: ${quoted(r.ignoredFilters)}.`)
  if (r.staleJoins.length) {
    lines.push(`Joined datasets built from this file are snapshots and are now out of date: ${r.staleJoins.map((n) => `"${n}"`).join(', ')}. Close the join and create it again to update it.`)
  }
  return lines
}
