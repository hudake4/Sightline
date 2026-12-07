// Dashboard export as PNG or HTML (issue #53). This file knows nothing about Electron so the Node test scripts can run it;
// exportDashboardIpc.ts supplies the native save dialog, the dashboard's own page and the PNG renderer through `Deps`.
//
// The renderer never chooses a path and never sends the content. It names a format ('png' | 'html') and a suggested file
// name; this side asks where to save (the path is whatever the user picks in the native dialog), then pulls the snapshot from
// the dashboard page while it is laid out for paper, checks it (shared/dashboardSnapshot.ts), builds the HTML and writes the
// file under a temporary name next to the target before renaming it into place, so a failure never leaves half a file or
// damages the one being replaced. Cancelling the dialog stops there: nothing is collected and nothing is written.
import { randomBytes } from 'node:crypto'
import { rename, rm, writeFile } from 'node:fs/promises'
import { extname, isAbsolute } from 'node:path'
import type { DashboardExportFormat, DashboardExportResult } from '../shared/types'
import { buildSnapshotHtml, parseSnapshot, snapshotName } from '../shared/dashboardSnapshot.ts'

export const DASHBOARD_FORMATS: Record<DashboardExportFormat, { title: string; filter: string; ext: string }> = {
  png: { title: 'Export dashboard as PNG', filter: 'PNG image', ext: 'png' },
  html: { title: 'Export dashboard as HTML', filter: 'HTML page', ext: 'html' }
}

export const isDashboardFormat = (f: unknown): f is DashboardExportFormat => f === 'png' || f === 'html'

export interface SaveOptions {
  title: string
  defaultPath: string
  filters: { name: string; extensions: string[] }[]
}

export interface Deps {
  /** Asks where to save; null when the dialog was closed. */
  pickPath(options: SaveOptions): Promise<string | null>
  /** The snapshot the dashboard page returns while it is laid out for paper. Untrusted: it is checked before use. */
  collect(): Promise<unknown>
  /** A PNG of the HTML page, plus anything the user should know (the image had to be scaled down). */
  renderPng(html: string): Promise<{ png: Buffer; notes: string[] }>
  now?(): Date
}

/**
 * Lays the dashboard out for paper around `fn` and always puts it back, also when `prepare(true)` or `fn` throws (the
 * dashboard would otherwise stay in the light, page-width layout). A failure to restore only surfaces when `fn` succeeded.
 */
export async function withPaper<T>(prepare: (on: boolean) => Promise<unknown>, fn: () => Promise<T>): Promise<T> {
  let result: T | undefined
  let failure: { error: unknown } | null = null
  try {
    await prepare(true)
    result = await fn()
  } catch (e) {
    failure = { error: e }
  }
  try {
    await prepare(false)
  } catch (e) {
    if (!failure) failure = { error: e }
  }
  if (failure) throw failure.error
  return result as T
}

/** A file name from the renderer's suggestion: no folders, no characters Windows rejects. */
export function suggestedName(name: unknown, format: DashboardExportFormat, now: Date): string {
  // eslint-disable-next-line no-control-regex
  const base = (typeof name === 'string' ? name : '').replace(/[\\/:*?"<>|\u0000-\u001F]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 100)
  return `${base || snapshotName(now)}.${DASHBOARD_FORMATS[format].ext}`
}

const message = (e: unknown): string => (e instanceof Error ? e.message : String(e))

/** What went wrong in terms of the user's action, not the OS's. */
function friendly(e: unknown, path: string): Error {
  const code = (e as { code?: string } | null)?.code
  const name = path.split(/[\\/]/).pop() ?? path
  if (code === 'EBUSY' || code === 'EPERM' || code === 'EACCES') return new Error(`Couldn't write "${name}". If it is open in another program, close it and try again; otherwise choose another folder.`)
  if (code === 'ENOENT') return new Error(`Couldn't write "${name}": the folder doesn't exist.`)
  if (code === 'ENOSPC') return new Error(`Couldn't write "${name}": the disk is full.`)
  return e instanceof Error ? e : new Error(String(e))
}

/** Writes `data` to a temporary file beside `path` and moves it into place. */
export async function writeAtomic(path: string, data: string | Buffer): Promise<void> {
  if (typeof path !== 'string' || !isAbsolute(path)) throw new Error('The export needs a full file path')
  const tmp = `${path}.${randomBytes(4).toString('hex')}.part`
  try {
    await writeFile(tmp, data)
    await rename(tmp, path)
  } catch (e) {
    await rm(tmp, { force: true, maxRetries: 3 }).catch(() => undefined)
    throw friendly(e, path)
  }
}

export async function exportDashboard(format: unknown, name: unknown, deps: Deps): Promise<DashboardExportResult> {
  try {
    if (!isDashboardFormat(format)) throw new Error('Unknown export format')
    const def = DASHBOARD_FORMATS[format]
    const now = (deps.now ?? (() => new Date()))()
    const picked = await deps.pickPath({ title: def.title, defaultPath: suggestedName(name, format, now), filters: [{ name: def.filter, extensions: [def.ext] }] })
    if (!picked) return { status: 'canceled' }
    // Windows adds the extension of the chosen filter, but not when the user typed another one.
    const file = extname(picked).toLowerCase() === `.${def.ext}` ? picked : `${picked}.${def.ext}`
    const { snapshot, notes } = parseSnapshot(await deps.collect())
    const html = buildSnapshotHtml(snapshot, snapshotName(now))
    let data: string | Buffer = html
    if (format === 'png') {
      const out = await deps.renderPng(html)
      data = out.png
      notes.push(...out.notes)
    }
    await writeAtomic(file, data)
    return { status: 'saved', file, bytes: Buffer.byteLength(data), notes }
  } catch (e) {
    return { status: 'failed', error: message(e) }
  }
}
