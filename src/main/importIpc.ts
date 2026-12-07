import { ipcMain, type WebContents } from 'electron'
import { basename } from 'node:path'
import type { DatasetInfo, SheetChoice } from '../shared/types'
import type { ImportEvent } from '../shared/import'
import * as db from './db'

// Progress and cancel for imports, between db.importFile and the window.
//
// One *operation* is one user action that loads files: Open data (any number of files), the sheets picked in the sheet
// dialog, a workspace restoring its files. The operation owns one AbortController. Every file it imports goes through
// `op.importFile`, which forwards progress to the window as `import-progress` events and stops at once when the window
// sends `cancel-import` with the operation's id. Cancelling stops the file being imported *and* the rest of the batch.
//
// For code that loads a file in the main process (Refresh #50, Open from URL #49):
//   const op = beginImport(event.sender, 1)
//   try { return await op.importFile(path, sheet, { replaceId, origin, format }) } finally { op.end() }
// and check `isImportCanceled(e)` (shared/import.ts) on the way out.

export const IMPORT_EVENT = 'import-progress'

export interface ImportOperation {
  /** What the window passes to `cancelImport`. */
  readonly id: string
  readonly signal: AbortSignal
  /**
   * Imports the next file of the operation. `label` is the name shown in the progress panel (default: the file name);
   * other options are db.importFile's. Rejects with ImportCanceledError after a cancel, immediately for later files.
   */
  importFile(path: string, sheet?: SheetChoice, options?: db.ImportOptions & { label?: string }): Promise<DatasetInfo>
  cancel(): void
  /** Call once the operation is over (in a `finally`). */
  end(): void
}

const operations = new Map<string, { op: ImportOperation; owner: WebContents | null }>()
let sequence = 0

/** `count` is how many files the operation will import, for "2 of 5". `owner` is the window that gets the events (null: no window, e.g. tests). */
export function beginImport(owner: WebContents | null, count: number): ImportOperation {
  const id = `op${++sequence}`
  const controller = new AbortController()
  let index = 0
  const op: ImportOperation = {
    id,
    signal: controller.signal,
    importFile(path, sheet, options = {}) {
      const { label, onProgress, ...rest } = options
      const event = { op: id, file: label ?? options.origin?.name ?? basename(path), index: Math.min(++index, Math.max(count, 1)), count: Math.max(count, 1) }
      return db.importFile(path, sheet, {
        ...rest,
        signal: controller.signal,
        onProgress: (p) => {
          onProgress?.(p)
          if (owner && !owner.isDestroyed()) owner.send(IMPORT_EVENT, { ...event, ...p } satisfies ImportEvent)
        }
      })
    },
    cancel: () => controller.abort(),
    end: () => {
      operations.delete(id)
    }
  }
  operations.set(id, { op, owner })
  return op
}

export function registerImportIpc(): void {
  // Only the window that started an operation can cancel it.
  ipcMain.on('cancel-import', (event, id: unknown) => {
    const entry = typeof id === 'string' ? operations.get(id) : undefined
    if (entry && entry.owner === event.sender) entry.op.cancel()
  })
}
