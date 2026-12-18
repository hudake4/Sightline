// Workspace file format (`.sightline`): a versioned JSON document that captures what is open and how it looks.
// Pure functions only (no fs/path/electron) so main, renderer and scripts can share them.
//
// Compatibility rules:
// - `version` only changes for breaking changes. New features add optional fields instead; every object keeps the
//   fields this code does not know about, so a newer file round-trips through an older build untouched.
// - A dataset `source` is a discriminated union on `kind`. `file`, `join`, `sql`, `url` and `db` are loaded; a later kind is kept by
//   older builds (as an unresolved dataset) instead of rejecting the file. `url`, `sql` and `db` were added without a version bump this
//   way: a build that predates them lists the dataset under "Not loaded" ("Needs a newer version of Sightline") and
//   writes the entry back unchanged.
// - A workspace never holds a password. A `db` source names the server, database, user and table; the password is asked for
//   when the workspace is opened and kept in memory for the session only. Anything in a `db` source that looks like a secret
//   is dropped when the file is read and again when it is written (shared/database.ts `withoutSecrets`).
import { isBarSort } from './barSort.ts'
import { CHART_TYPES } from './charts/index.ts'
import { dbOriginOf, withoutSecrets } from './database.ts'
import { mapWells } from './charts/wells.ts'
import { sanitizeCleaningSteps, type CleaningStep, type StepStatus } from './cleaning.ts'
import { sanitizeRefLines } from './overlays.ts'
import { cleanClickAction } from './cardActions.ts'
import { JOIN_TYPES } from './join'
import type { Agg, CalcField, ChartSpec, ChartType, DatasetInfo, Filter, JoinDef, JoinType, SheetChoice, TimeBin } from './types'

export const WORKSPACE_FORMAT = 'sightline-workspace'
export const WORKSPACE_VERSION = 1
export const WORKSPACE_EXT = 'sightline'

type Extra = { [key: string]: unknown }

export type DatasetSource = { kind: string } & Extra
/** A data file. `path` is relative to the workspace file when saved on disk; absolute while the app holds it. */
export type FileSource = { kind: 'file'; path: string; absolutePath?: string; sheet?: string } & Extra

/**
 * A file at a web address (Open from URL, #49). `url` is stored exactly as the user entered it (trimmed): never made
 * relative or absolute, and it is the dataset's `path` while the app holds it, so pins and shared filters follow it
 * like a file path. Anything in it, including a token in the query string, is saved in the workspace file.
 */
export type UrlSource = { kind: 'url'; url: string } & Extra

/**
 * A table of a database (#64): `{ kind: 'db', engine, path | host, port, database, user, ssl, schema?, table }`, built by
 * `dbSourceOf` (shared/database.ts). Read again, as a snapshot, every time the workspace opens; there is no password in it.
 */
export type DbSource = { kind: 'db' } & Extra

export type SavedSpec = Omit<ChartSpec, 'datasetId'>

export interface WorkspaceDataset extends Extra {
  /** Workspace-local key that pins refer to; unrelated to the in-memory dataset id. */
  id: string
  source: DatasetSource
  /** Last Explore state for this dataset. */
  spec?: SavedSpec
  /** Calculated fields defined on this dataset, in dependency order; re-applied when the dataset is loaded. */
  calculatedFields?: CalcField[]
  /**
   * Data cleaning steps (#65), in the order they are applied, including switched-off and failed ones (they are kept so
   * nothing is lost silently). Re-applied when the dataset is loaded, before the calculated fields. Added without a version
   * bump: an older build keeps the field untouched. A step kind this build does not know is kept as it is.
   */
  cleaning?: CleaningStep[]
}

export interface WorkspacePin extends Extra {
  id: string
  title: string
  /** `id` of an entry in `datasets`. */
  dataset: string
  spec: SavedSpec
}

/** A heading or text block on the dashboard. It lives in the same ordered list as the pinned charts. */
export interface WorkspaceTextBlock extends Extra {
  id: string
  kind: 'text'
  style: string
  text: string
}

export type WorkspaceItem = WorkspacePin | WorkspaceTextBlock

export const isTextItem = (item: WorkspaceItem): item is WorkspaceTextBlock => (item as Extra).kind === 'text'

export interface Workspace extends Extra {
  format: typeof WORKSPACE_FORMAT
  version: number
  activeTab?: string
  /** `id` of the dataset that was selected. */
  activeDataset?: string
  datasets: WorkspaceDataset[]
  /** The dashboard, in order: pinned charts and text blocks. */
  pins: WorkspaceItem[]
}

export interface ParsedWorkspace {
  workspace: Workspace
  /** Things that were dropped or repaired; the rest of the workspace is still usable. */
  warnings: string[]
}

export class WorkspaceError extends Error {}

// What the main process hands the renderer when a workspace is opened or restored.
export type EntryStatus = 'loaded' | 'missing' | 'unsupported' | 'error'

export interface OpenedEntry {
  /** `id` of the workspace dataset this describes. */
  id: string
  status: EntryStatus
  dataset?: DatasetInfo
  /** Why the dataset is not loaded, or (when loaded) what could not be restored on it. */
  message?: string
  /** The calculated fields that were applied to `dataset`, so the app can keep editing them. */
  calculatedFields?: CalcField[]
  /**
   * The cleaning steps saved for `dataset` (all of them, including those that failed or are off), so the app keeps listing
   * and saving them. Present whenever the entry has steps and the dataset loaded.
   */
  cleaning?: CleaningStep[]
  /** What happened to each step when it was re-applied. Never saved: it is recomputed on every load. */
  cleaningStatus?: StepStatus[]
}

export interface OpenedWorkspace {
  /** Workspace file the state belongs to (null for an autosaved session that was never saved to a file). */
  file: string | null
  /** True when this came from the autosaved last session rather than a file the user chose. */
  restored: boolean
  /** File sources hold absolute paths (the best guess when the file is missing). */
  workspace: Workspace
  entries: OpenedEntry[]
  warnings: string[]
}

export interface WorkspaceOpenResult {
  opened: OpenedWorkspace | null
  error?: string
}

export interface WorkspaceSaveResult {
  /** Where it was written; null when the user cancelled or saving failed. */
  file: string | null
  error?: string
}

const CHARTS: ChartType[] = CHART_TYPES
const AGGS: Agg[] = ['sum', 'avg', 'min', 'max', 'median', 'count', 'countd']
const BINS: TimeBin[] = ['none', 'year', 'quarter', 'month', 'week', 'day']

const isObject = (v: unknown): v is Extra => typeof v === 'object' && v !== null && !Array.isArray(v)
const isString = (v: unknown): v is string => typeof v === 'string' && v.length > 0

export function isFileSource(source: DatasetSource): source is FileSource {
  return source.kind === 'file' && isString(source.path)
}

export function isUrlSource(source: DatasetSource): source is UrlSource {
  return source.kind === 'url' && isString(source.url)
}

/** A well-formed database source (connection details and a table). */
export function isDbSource(source: DatasetSource): source is DbSource {
  return source.kind === 'db' && dbOriginOf(source) !== null
}

/**
 * The worksheet (and remembered header row) an Excel file source reopens with, as an import choice; null for sources
 * without a worksheet. A missing or unusable header row is left out, so the import suggests one.
 */
export function sheetChoiceOf(source: FileSource): SheetChoice | null {
  if (typeof source.sheet !== 'string' || !source.sheet) return null
  const { headerRow } = source
  return { name: source.sheet, ...(typeof headerRow === 'number' && Number.isInteger(headerRow) && headerRow >= 1 ? { headerRow } : {}) }
}

/**
 * The join a dataset source describes, or null when it is not a well-formed join. A joined dataset is stored as its
 * definition (`{ kind: 'join', type, left, right, keys }`), never as rows; `left` and `right` are source keys
 * (see shared/join.ts) and the join is rebuilt after the files it reads are loaded.
 */
export function joinDefOf(source: DatasetSource): JoinDef | null {
  if (source.kind !== 'join') return null
  const { type, left, right, keys } = source
  if (!JOIN_TYPES.includes(type as JoinType) || !isString(left) || !isString(right) || !Array.isArray(keys) || keys.length === 0) return null
  const pairs: JoinDef['keys'] = []
  for (const k of keys) {
    if (!isObject(k) || !isString(k.left) || !isString(k.right)) return null
    pairs.push({ left: k.left, right: k.right })
  }
  return { type: type as JoinType, left, right, keys: pairs }
}

export function joinSourceOf(def: JoinDef): DatasetSource {
  return { kind: 'join', type: def.type, left: def.left, right: def.right, keys: def.keys.map((k) => ({ left: k.left, right: k.right })) }
}

/**
 * The result of a SQL console query (#60) a dataset source describes, or null when it is not a well-formed one. Like a join it is stored
 * as its definition, never as rows: `{ kind: 'sql', name, query }`, and rebuilt after the datasets the query reads are loaded.
 */
export function sqlDefOf(source: DatasetSource): { name: string; query: string } | null {
  if (source.kind !== 'sql') return null
  const { name, query } = source
  return isString(name) && isString(query) ? { name, query } : null
}

export function sqlSourceOf(name: string, query: string): DatasetSource {
  return { kind: 'sql', name, query }
}

export function emptyWorkspace(): Workspace {
  return { format: WORKSPACE_FORMAT, version: WORKSPACE_VERSION, datasets: [], pins: [] }
}

function sanitizeFilter(raw: unknown): Filter | null {
  if (!isObject(raw) || !isString(raw.field) || (raw.op !== 'in' && raw.op !== 'range')) return null
  const out: Extra = { ...raw }
  if (raw.op === 'in') {
    if (!Array.isArray(raw.values)) return null
    out.values = raw.values.map(String)
  } else {
    for (const k of ['min', 'max']) {
      if (typeof raw[k] !== 'number' && typeof raw[k] !== 'string') delete out[k]
    }
  }
  if (raw.bin !== undefined && !BINS.includes(raw.bin as TimeBin)) delete out.bin
  return out as unknown as Filter
}

/** Keeps well-formed calculated field definitions (a name and an expression, both text); the rest are dropped. */
export function sanitizeCalcFields(raw: unknown): CalcField[] {
  if (!Array.isArray(raw)) return []
  return raw.flatMap((f) => (isObject(f) && isString(f.name) && isString(f.expression) ? [{ name: f.name, expression: f.expression }] : []))
}

/** Checks a chart spec from a file; fills in the cosmetic fields it can and returns null if the chart is unusable. */
export function sanitizeSpec(raw: unknown): SavedSpec | null {
  if (!isObject(raw) || !CHARTS.includes(raw.chart as ChartType)) return null
  const out: Extra = { ...raw }
  delete out.datasetId
  if (!AGGS.includes(raw.agg as Agg)) out.agg = 'sum'
  if (!BINS.includes(raw.timeBin as TimeBin)) out.timeBin = 'month'
  if (typeof raw.limit !== 'number' || !Number.isFinite(raw.limit) || raw.limit < 1) out.limit = 30
  for (const k of ['x', 'y', 'color', 'size']) {
    if (raw[k] !== undefined && typeof raw[k] !== 'string') delete out[k]
  }
  if (raw.opacity !== undefined && !(typeof raw.opacity === 'number' && raw.opacity >= 0.1 && raw.opacity <= 1)) delete out.opacity
  // A sort this build does not know (or a damaged value) is dropped, which gives the default order.
  if (raw.sort !== undefined && !isBarSort(raw.sort)) delete out.sort
  // Trend and reference lines (#57): a switch, and a short list of average / median / constant lines.
  if (raw.trend !== undefined && typeof raw.trend !== 'boolean') delete out.trend
  // A forecast (#67) is a switch too.
  if (raw.forecast !== undefined && typeof raw.forecast !== 'boolean') delete out.forecast
  if (raw.refLines !== undefined) {
    const lines = sanitizeRefLines(raw.refLines)
    if (lines.length > 0) out.refLines = lines
    else delete out.refLines
  }
  // Multi-field wells: lists of field names; anything else in a well is dropped, and empty wells go.
  if (raw.wells !== undefined) {
    const wells = isObject(raw.wells) ? mapWells(Object.fromEntries(Object.entries(raw.wells).map(([id, v]) => [id, Array.isArray(v) ? v.filter(isString) : []])), (f) => f) : undefined
    if (wells) out.wells = wells
    else delete out.wells
  }
  // Per-chart options are plain settings: text, finite numbers or switches.
  if (raw.options !== undefined) {
    const entries = isObject(raw.options) ? Object.entries(raw.options).filter(([, v]) => typeof v === 'string' || typeof v === 'boolean' || (typeof v === 'number' && Number.isFinite(v))) : []
    if (entries.length > 0) out.options = Object.fromEntries(entries)
    else delete out.options
  }
  out.filters = (Array.isArray(raw.filters) ? raw.filters : []).map(sanitizeFilter).filter((f): f is Filter => f !== null)
  return out as unknown as SavedSpec
}

/** Drops fields and filters that name columns the dataset no longer has (the file may have changed since saving). */
export function reconcileSpec<T extends SavedSpec | ChartSpec>(spec: T, columns: { name: string }[]): { spec: T; dropped: string[] } {
  const known = new Set(columns.map((c) => c.name))
  const dropped: string[] = []
  const next = { ...spec } as T & Extra
  for (const k of ['x', 'y', 'color', 'size'] as const) {
    const v = next[k]
    if (typeof v === 'string' && !known.has(v)) {
      dropped.push(v)
      next[k] = undefined
    }
  }
  const wells = mapWells(spec.wells, (f) => {
    if (known.has(f)) return f
    dropped.push(f)
    return undefined
  })
  if (wells) next.wells = wells
  else delete next.wells
  next.filters = spec.filters.filter((f) => {
    if (known.has(f.field)) return true
    dropped.push(f.field)
    return false
  })
  return { spec: next, dropped: [...new Set(dropped)] }
}

/** Validates an already-parsed value. Throws WorkspaceError when the file is not a usable workspace at all. */
export function validateWorkspace(raw: unknown): ParsedWorkspace {
  if (!isObject(raw) || raw.format !== WORKSPACE_FORMAT) throw new WorkspaceError('This is not a Sightline workspace file.')
  if (typeof raw.version !== 'number' || !Number.isInteger(raw.version) || raw.version < 1) {
    throw new WorkspaceError('The workspace file has no valid version.')
  }
  if (raw.version > WORKSPACE_VERSION) {
    throw new WorkspaceError(`This workspace was saved by a newer version of Sightline (format ${raw.version}; this one reads up to ${WORKSPACE_VERSION}).`)
  }
  const warnings: string[] = []
  const rawDatasets = raw.datasets === undefined ? [] : raw.datasets
  const rawPins = raw.pins === undefined ? [] : raw.pins
  if (!Array.isArray(rawDatasets) || !Array.isArray(rawPins)) throw new WorkspaceError('The workspace file is damaged (datasets and pins must be lists).')

  const datasets: WorkspaceDataset[] = []
  for (const d of rawDatasets) {
    if (!isObject(d) || !isString(d.id) || !isObject(d.source) || !isString(d.source.kind)) {
      warnings.push('Skipped a dataset entry that is missing its id or source.')
      continue
    }
    if (datasets.some((x) => x.id === d.id)) {
      warnings.push(`Skipped a duplicate dataset entry "${d.id}".`)
      continue
    }
    if (d.source.kind === 'file' && !isString(d.source.path)) {
      warnings.push(`Skipped dataset "${d.id}": its file path is missing.`)
      continue
    }
    if (d.source.kind === 'url' && !isString(d.source.url)) {
      warnings.push(`Skipped dataset "${d.id}": its web address is missing.`)
      continue
    }
    if (d.source.kind === 'sql' && !sqlDefOf(d.source as DatasetSource)) {
      warnings.push(`Skipped dataset "${d.id}": its query is missing.`)
      continue
    }
    if (d.source.kind === 'db' && !dbOriginOf(d.source as DatasetSource)) {
      warnings.push(`Skipped dataset "${d.id}": its database connection or table is missing.`)
      continue
    }
    const entry = { ...d } as WorkspaceDataset
    if (d.source.kind === 'db') {
      const { source, removed } = withoutSecrets(d.source as DatasetSource)
      if (removed.length > 0) {
        entry.source = source
        warnings.push(`Ignored ${removed.map((k) => `"${k}"`).join(', ')} in the database connection of "${d.id}": a workspace never keeps a password. Sightline asks for it when the workspace opens.`)
      }
    }
    if (d.spec !== undefined) {
      const spec = sanitizeSpec(d.spec)
      if (spec) entry.spec = spec
      else {
        delete entry.spec
        warnings.push(`Reset the chart for "${d.id}": its saved chart was not valid.`)
      }
    }
    if (d.calculatedFields !== undefined) {
      const fields = sanitizeCalcFields(d.calculatedFields)
      if (fields.length > 0) entry.calculatedFields = fields
      else delete entry.calculatedFields
      const wanted = Array.isArray(d.calculatedFields) ? d.calculatedFields.length : 0
      if (fields.length < wanted || !Array.isArray(d.calculatedFields)) warnings.push(`Dropped calculated fields for "${d.id}" that were not valid.`)
    }
    if (d.cleaning !== undefined) {
      const { steps, dropped } = sanitizeCleaningSteps(d.cleaning)
      if (steps.length > 0) entry.cleaning = steps
      else delete entry.cleaning
      if (dropped > 0) warnings.push(`Dropped ${dropped} cleaning step${dropped === 1 ? '' : 's'} for "${d.id}" that ${dropped === 1 ? 'was' : 'were'} not valid.`)
    }
    datasets.push(entry)
  }

  const pins: WorkspaceItem[] = []
  for (const p of rawPins) {
    if (!isObject(p) || !isString(p.id)) {
      warnings.push('Skipped a pinned chart without an id.')
      continue
    }
    if (p.kind === 'text') {
      if (pins.some((x) => x.id === p.id)) {
        warnings.push('Skipped a duplicate text block.')
        continue
      }
      pins.push({ ...p, id: p.id, kind: 'text', style: p.style === 'heading' ? 'heading' : 'text', text: typeof p.text === 'string' ? p.text : '' })
      continue
    }
    const title = typeof p.title === 'string' ? p.title : 'Chart'
    if (!datasets.some((d) => d.id === p.dataset)) {
      warnings.push(`Skipped pinned chart "${title}": its dataset is not in the workspace.`)
      continue
    }
    const spec = sanitizeSpec(p.spec)
    if (!spec) {
      warnings.push(`Skipped pinned chart "${title}": its saved chart was not valid.`)
      continue
    }
    if (pins.some((x) => x.id === p.id)) {
      warnings.push(`Skipped a duplicate pinned chart "${title}".`)
      continue
    }
    const pin: WorkspacePin = { ...p, id: p.id, title, dataset: p.dataset as string, spec }
    // A click action this version does not know is dropped, so the card follows the dashboard's switch again (#59).
    if (pin.click !== undefined && cleanClickAction(pin.click) === undefined) {
      delete pin.click
      warnings.push(`Reset the click action of "${title}": it was not one this version knows.`)
    }
    pins.push(pin)
  }

  const workspace: Workspace = { ...raw, format: WORKSPACE_FORMAT, version: raw.version, datasets, pins }
  if (typeof raw.activeTab !== 'string') delete workspace.activeTab
  if (!datasets.some((d) => d.id === raw.activeDataset)) delete workspace.activeDataset
  return { workspace, warnings }
}

export function parseWorkspace(text: string): ParsedWorkspace {
  let raw: unknown
  try {
    raw = JSON.parse(text.replace(/^\uFEFF/, ''))
  } catch {
    throw new WorkspaceError('The file is not valid JSON, so it cannot be a Sightline workspace.')
  }
  return validateWorkspace(raw)
}

export function serializeWorkspace(ws: Workspace): string {
  const { format: _f, version: _v, ...rest } = ws
  // The last line of defence for "a workspace never contains a password": whatever the app state holds, a database source is
  // written without anything that looks like a secret. (`rest` keeps its key order, so files stay stable for diffs.)
  if (Array.isArray(rest.datasets)) rest.datasets = rest.datasets.map((d) => (d.source?.kind === 'db' ? { ...d, source: withoutSecrets(d.source).source } : d))
  return JSON.stringify({ format: WORKSPACE_FORMAT, version: WORKSPACE_VERSION, ...rest }, null, 2) + '\n'
}
