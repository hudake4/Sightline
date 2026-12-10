// Progress and cancellation of data imports, shared by the main process (db.importFile) and the renderer.
// Pure types and helpers only, so Node test scripts can import this file.

/** Which part of an import is running. Only `reading` (DuckDB loading the file) can report a fraction. */
export type ImportPhase =
  /** Open from URL (#49): the file is being fetched from the web, before DuckDB reads it. Reports bytes. */
  | 'downloading'
  /** Open from a database (#64): the rows are being read out of the database, before DuckDB loads them. Reports `rows` and `bytes`. */
  | 'fetching'
  /** A non-DuckDB step before reading: an Excel sheet is written out as a CSV. Cannot be interrupted, only skipped. */
  | 'preparing'
  /** DuckDB loads the file into a table. Percent is reported only where DuckDB can tell (e.g. Parquet), see below. */
  | 'reading'
  /** Type clean-up, row count, text-to-number codes. */
  | 'finishing'

/**
 * What `importFile` reports to its `onProgress` callback.
 *
 * `fraction` is 0..1 and never decreases within one import, or `null` when DuckDB cannot say how far it is. It cannot for
 * CSV files: type detection reads the whole file first (`sample_size=-1`), and DuckDB reports no progress for that
 * step (measured on a 576 MB file: no value for the whole 4.8 s). Parquet, JSON and in-database scans do report.
 * Callers must treat `null` as "indeterminate" and show elapsed time instead of a percentage.
 */
export interface ImportProgress {
  phase: ImportPhase
  fraction: number | null
  /** Rows DuckDB has processed so far, when it reports them. */
  rows: number | null
  elapsedMs: number
  /** Only while `downloading` or `fetching`: bytes received so far, and the size the server announced (null: unknown, so no fraction). */
  bytes?: number
  totalBytes?: number | null
}

/**
 * What the main process sends the renderer (channel `import-progress`) while an operation (one open-files action, one
 * workspace load) runs. An operation may import several files one after the other.
 */
export interface ImportEvent extends ImportProgress {
  /** Identifies the operation; pass it to `cancelImport`. */
  op: string
  /** Display name of the file being imported. */
  file: string
  /** 1-based position of that file in the operation, and how many files the operation has. */
  index: number
  count: number
}

/** The error an import rejects with after it was cancelled. Nothing it was building is left behind. */
export class ImportCanceledError extends Error {
  constructor() {
    super('Import canceled')
    this.name = 'ImportCanceledError'
  }
}

export const isImportCanceled = (e: unknown): boolean => e instanceof Error && e.name === 'ImportCanceledError'
