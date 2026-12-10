import type { ImportEvent } from '../../../shared/import.ts'
import { formatBytes } from '../../../shared/importUrl.ts'

// Pure helpers behind the import progress panel (ImportProgress.tsx), kept free of React so Node tests can run them.

/** What the panel shows. `percent` is null while DuckDB cannot say how far it is (CSV type detection): show a moving bar. */
export interface ImportView {
  operation: string
  /** "retail-orders.csv" or "retail-orders.csv (2 of 5)". */
  title: string
  /** Progress line under the bar; includes elapsed time so a stalled-looking bar still shows life. */
  detail: string
  percent: number | null
  indeterminate: boolean
  /** Text for `aria-valuetext` and the live region: said once per file and phase, not on every tick. */
  spoken: string
}

/** "8 s", "1 min 5 s". */
export function formatElapsed(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000))
  return s < 60 ? `${s} s` : `${Math.floor(s / 60)} min ${s % 60} s`
}

/**
 * Folds a new event into the last one shown. Within one file the fraction never goes down (the main process already
 * guarantees that; this keeps a late or reordered event from moving the bar back). A new file or operation starts over.
 * Events cannot arrive after the call that started the operation has returned, so there is no stale-event case to filter.
 */
export function foldImportEvent(prev: ImportEvent | null, next: ImportEvent): ImportEvent {
  if (prev && prev.op === next.op && prev.index === next.index && prev.fraction !== null && next.fraction !== null && next.fraction < prev.fraction) {
    return { ...next, fraction: prev.fraction }
  }
  return next
}

const PHASE: Record<ImportEvent['phase'], string> = {
  downloading: 'Downloading',
  fetching: 'Reading from the database',
  preparing: 'Reading the workbook',
  reading: 'Loading the file',
  finishing: 'Finishing up'
}

const compact = (n: number): string => (n >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : n >= 1e3 ? `${Math.round(n / 1e3)}K` : String(Math.round(n)))

export function describeImport(e: ImportEvent | null, canceling: boolean): ImportView | null {
  if (!e) return null
  const title = e.count > 1 ? `${e.file} (${e.index} of ${e.count})` : e.file
  const percent = e.fraction === null ? null : Math.min(100, Math.max(0, Math.floor(e.fraction * 100)))
  const elapsed = formatElapsed(e.elapsedMs)
  let detail: string
  let spoken: string
  if (canceling) {
    detail = 'Canceling… the file is released as soon as the database stops reading it'
    spoken = `Canceling the import of ${e.file}`
  } else if (e.phase === 'downloading') {
    // Bytes are always known; a percentage only when the server announced the size. Otherwise the bar is indeterminate.
    const got = formatBytes(e.bytes ?? 0)
    detail = `Downloading… ${e.totalBytes ? `${got} of ${formatBytes(e.totalBytes)}` : got}${percent === null ? '' : ` · ${percent}%`} · ${elapsed}`
    spoken = `Downloading ${e.file}`
  } else if (e.phase === 'fetching') {
    // The size of a table is not known up front, so there is no percentage: rows and bytes so far, and the time.
    detail = `${PHASE.fetching}… ${(e.rows ?? 0).toLocaleString('en-US')} rows · ${formatBytes(e.bytes ?? 0)} · ${elapsed}`
    spoken = `Reading ${e.file} from the database`
  } else if (percent === null) {
    // Nothing from DuckDB: say so honestly instead of inventing a percentage.
    detail = e.phase === 'reading' ? `${PHASE.reading}, detecting column types… ${elapsed}` : `${PHASE[e.phase]}… ${elapsed}`
    spoken = `${PHASE[e.phase]}, ${e.file}`
  } else {
    detail = `${PHASE[e.phase]}… ${percent}%${e.rows ? ` · ${compact(e.rows)} rows` : ''} · ${elapsed}`
    spoken = `${PHASE[e.phase]}, ${e.file}`
  }
  return { operation: e.op, title, detail, percent: canceling ? null : percent, indeterminate: canceling || percent === null, spoken }
}
