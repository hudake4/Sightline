// Maps the app's in-memory state to and from the workspace file format. Pure functions (plus the legacy
// localStorage helpers at the bottom) so the round trip can be checked without a UI.
import type { CalcField, ChartSpec, DatasetInfo, Filter } from '../../../shared/types'
import { joinKey } from '../../../shared/join'
import {
  isFileSource,
  isTextItem,
  joinDefOf,
  joinSourceOf,
  reconcileSpec,
  sanitizeSpec,
  WORKSPACE_FORMAT,
  WORKSPACE_VERSION,
  type FileSource,
  type OpenedWorkspace,
  type SavedSpec,
  type Workspace,
  type WorkspaceDataset,
  type WorkspaceItem,
  type WorkspacePin
} from '../../../shared/workspace'
import { isTextBlock, sanitizeItems } from './dashLayout'
import { parseSharedFilters, sharedKey, type SharedFilters } from './sharedFilters'
import { pinMatches, type DashItem, type Pin, type Tab } from './state'

export const TAB_IDS: Tab[] = ['data', 'profile', 'explore', 'insights', 'dashboard']

/** A dataset the workspace names but that is not loaded: file missing, failed to import, or not supported by this build. */
export interface Unresolved {
  /** The dataset entry as read from the file (file sources hold an absolute path). Saved back untouched. */
  entry: WorkspaceDataset
  status: 'missing' | 'unsupported' | 'error'
  message?: string
  /** Hidden from the sidebar by "Skip"; still kept in the workspace so saving does not lose it. */
  skipped?: boolean
}

export interface SessionState {
  datasets: DatasetInfo[]
  specs: Record<string, ChartSpec>
  /** Calculated field definitions per dataset id, in dependency order. */
  calcs: Record<string, CalcField[]>
  /** The dashboard in order: pinned charts and text blocks. */
  pins: DashItem[]
  /** Dashboard filters by `sharedKey` (file path, plus worksheet), as the dashboard uses them. */
  sharedFilters: SharedFilters
  unresolved: Unresolved[]
  tab: Tab
  activeId: string | null
  /** The workspace this state was opened from; carries fields this build does not understand. */
  base: Workspace | null
}

type DefaultSpec = (ds: DatasetInfo) => ChartSpec

/** Pins and sidebar entries refer to a dataset by this: the file path, or the entry id for non-file sources. */
export function refOf(entry: WorkspaceDataset): string {
  if (isFileSource(entry.source)) return entry.source.path
  // A joined dataset is known by its definition's key, which is also the `path` of the dataset and of its pins.
  const join = joinDefOf(entry.source)
  return join ? joinKey(join) : entry.id
}

export function samePath(a: string, b: string): boolean {
  if (a === b) return true
  const winLike = (p: string): boolean => /^[a-z]:[\\/]/i.test(p) || p.includes('\\')
  if (!winLike(a) && !winLike(b)) return false
  const norm = (p: string): string => p.replace(/\//g, '\\').toLowerCase()
  return norm(a) === norm(b)
}

const withoutId = ({ datasetId: _id, ...spec }: ChartSpec): SavedSpec => spec

/**
 * Whether a saved file source is this dataset: same file, and the same worksheet for Excel. A source saved before
 * sheets existed has none and means the first sheet, like a pin without one.
 */
function sourceMatches(source: FileSource, ds: Pick<DatasetInfo, 'path' | 'sheet' | 'sheetIndex'>): boolean {
  if (!samePath(source.path, ds.path)) return false
  if (source.sheet === undefined) return ds.sheet === undefined || ds.sheetIndex === 0
  return source.sheet === ds.sheet
}

/** The `sharedKey` the dashboard filters of a workspace entry that is not loaded are kept under. */
function entrySharedKey(entry: WorkspaceDataset): string {
  return isFileSource(entry.source) ? sharedKey({ path: entry.source.path, sheet: entry.source.sheet }) : refOf(entry)
}

export function toWorkspace(s: SessionState): Workspace {
  const base = s.base
  const entries: WorkspaceDataset[] = []
  const idByDataset = new Map<string, string>()
  const idByUnresolved = new Map<Unresolved, string>()
  /** The dashboard-filter key each workspace entry answers to, so the filters are saved against the entry's id. */
  const keyById = new Map<string, string>()
  const used = new Set<string>()
  const claim = (preferred?: string): string => {
    let id = preferred && !used.has(preferred) ? preferred : ''
    for (let n = used.size + 1; !id; n++) if (!used.has(`d${n}`)) id = `d${n}`
    used.add(id)
    return id
  }

  for (const ds of s.datasets) {
    const old = base?.datasets.find((d) => (ds.join ? d.source.kind === 'join' && refOf(d) === ds.path : isFileSource(d.source) && sourceMatches(d.source, ds)))
    const id = claim(old?.id)
    idByDataset.set(ds.id, id)
    keyById.set(id, sharedKey(ds))
    const spec = s.specs[ds.id]
    const { sheet: _sheet, headerRow: _headerRow, ...oldSource } = (old?.source ?? {}) as Record<string, unknown>
    // A joined dataset is stored as its definition, never as a file path (its `path` is only a key).
    const source = ds.join
      ? { ...oldSource, ...joinSourceOf(ds.join) }
      : { ...oldSource, kind: 'file', path: ds.path, ...(ds.sheet !== undefined ? { sheet: ds.sheet } : {}), ...(ds.headerRow !== undefined ? { headerRow: ds.headerRow } : {}) }
    const entry: WorkspaceDataset = { ...old, id, source, ...(spec ? { spec: withoutId(spec) } : {}) }
    const fields = s.calcs[ds.id]
    if (fields?.length) entry.calculatedFields = fields
    else delete entry.calculatedFields
    entries.push(entry)
  }
  for (const u of s.unresolved) {
    const id = claim(u.entry.id)
    idByUnresolved.set(u, id)
    keyById.set(id, entrySharedKey(u.entry))
    entries.push({ ...u.entry, id })
  }

  // Pins whose file is not open at all (e.g. its dataset was closed) share one bare source per file and sheet.
  const bare = new Map<string, string>()
  const pins: WorkspaceItem[] = s.pins.map((item) => {
    if (isTextBlock(item)) return { ...item } as unknown as WorkspaceItem
    const { path, ...rest } = item
    const loaded = s.datasets.find((d) => pinMatches(item, d))
    // A pin on a non-file dataset (a kind this build cannot load) holds that entry's id in `path`.
    const waiting = s.unresolved.find((u) =>
      isFileSource(u.entry.source) ? samePath(u.entry.source.path, path) && (item.sheet === undefined || u.entry.source.sheet === item.sheet) : refOf(u.entry) === path
    )
    let id = loaded ? idByDataset.get(loaded.id) : waiting ? idByUnresolved.get(waiting) : undefined
    if (!id) {
      const key = `${path}\n${item.sheet ?? ''}`
      id = bare.get(key)
      if (!id) {
        id = claim()
        bare.set(key, id)
        keyById.set(id, sharedKey({ path, sheet: item.sheet }))
        entries.push({ id, source: { kind: 'file', path, ...(item.sheet !== undefined ? { sheet: item.sheet } : {}) } })
      }
    }
    return { ...rest, dataset: id } as WorkspacePin
  })

  const ws: Workspace = { ...base, format: WORKSPACE_FORMAT, version: WORKSPACE_VERSION, datasets: entries, pins }
  // Dashboard filters are saved by entry id (not file path), so they follow the workspace to another machine. Filters
  // for a file that has no entry (no dataset, no pin) are not saved.
  const shared: Record<string, Filter[]> = {}
  for (const entry of entries) {
    const list = s.sharedFilters[keyById.get(entry.id) ?? '']
    if (list?.length) shared[entry.id] = list
  }
  if (Object.keys(shared).length > 0) ws.sharedFilters = shared
  else delete ws.sharedFilters
  const activeEntry = s.activeId ? idByDataset.get(s.activeId) : undefined
  if (activeEntry) ws.activeDataset = activeEntry
  else delete ws.activeDataset
  ws.activeTab = s.tab
  return ws
}

/** Used to tell whether anything worth saving changed; where you are looking (tab, dataset) does not count. */
export function snapshot(ws: Workspace): string {
  return JSON.stringify({ ...ws, activeTab: undefined, activeDataset: undefined })
}

export function fromOpened(opened: OpenedWorkspace, defaultSpec: DefaultSpec): { state: SessionState; notes: string[] } {
  const ws = opened.workspace
  const notes = [...opened.warnings]
  const datasets: DatasetInfo[] = []
  const specs: Record<string, ChartSpec> = {}
  const calcs: Record<string, CalcField[]> = {}
  const unresolved: Unresolved[] = []
  const refById = new Map<string, string>()
  const runtimeById = new Map<string, string>()
  const sharedFilters: SharedFilters = {}
  const saved = ws.sharedFilters ?? {}

  for (const entry of ws.datasets) {
    const result = opened.entries.find((e) => e.id === entry.id)
    refById.set(entry.id, refOf(entry))
    const loadedInfo = result?.status === 'loaded' ? result.dataset : undefined
    // The dashboard filters saved for this entry, under the key the dashboard looks them up by.
    if (saved[entry.id]?.length) sharedFilters[loadedInfo ? sharedKey(loadedInfo) : entrySharedKey(entry)] = saved[entry.id]
    if (result?.status === 'loaded' && result.dataset) {
      const info = result.dataset
      datasets.push(info)
      runtimeById.set(entry.id, info.id)
      refById.set(entry.id, info.path)
      if (result.calculatedFields?.length) calcs[info.id] = result.calculatedFields
      if (result.message) notes.push(`${info.name}: ${result.message}`)
      const fitted = fitSpec(entry.spec, info, defaultSpec, notes)
      specs[info.id] = fitted
    } else {
      const status = result && result.status !== 'loaded' ? result.status : 'error'
      unresolved.push({ entry, status, message: result?.message ?? 'The dataset could not be loaded' })
    }
  }

  const entryById = new Map(ws.datasets.map((e) => [e.id, e]))
  const pins = ws.pins.map((item): DashItem => {
    if (isTextItem(item)) return item as unknown as DashItem
    const { dataset, ...rest } = item
    // A pin remembers its worksheet; one saved without it takes the sheet of the dataset it points at.
    const source = entryById.get(dataset)?.source
    const sheet = typeof rest.sheet === 'string' ? rest.sheet : source && isFileSource(source) ? source.sheet : undefined
    return { ...rest, path: refById.get(dataset) ?? dataset, ...(typeof sheet === 'string' ? { sheet } : {}) } as unknown as Pin
  })
  const activeId = runtimeById.get(ws.activeDataset ?? '') ?? datasets[datasets.length - 1]?.id ?? null
  const wanted = TAB_IDS.find((t) => t === ws.activeTab)
  const tab: Tab = wanted && (activeId || wanted === 'dashboard') ? wanted : activeId ? 'explore' : 'dashboard'
  return { state: { datasets, specs, calcs, pins, sharedFilters, unresolved, tab, activeId, base: ws }, notes }
}

function fitSpec(saved: SavedSpec | undefined, info: DatasetInfo, defaultSpec: DefaultSpec, notes: string[]): ChartSpec {
  const start: SavedSpec = saved ?? withoutId(defaultSpec(info))
  const { spec, dropped } = reconcileSpec(start, info.columns)
  if (dropped.length) notes.push(`${info.name}: the saved chart used ${dropped.map((d) => `"${d}"`).join(', ')}, which is no longer in the file, so it was left out.`)
  return { ...spec, datasetId: info.id }
}

/**
 * The workspace entry a freshly loaded dataset belongs to: the one chosen via "Locate"; else a file with the same path
 * and sheet; else (for a re-created join) the entry holding the same join definition.
 */
export function findWaiting(info: DatasetInfo, unresolved: Unresolved[], target?: Unresolved): Unresolved | undefined {
  return target ?? unresolved.find((u) => (isFileSource(u.entry.source) ? sourceMatches(u.entry.source, info) : info.join !== undefined && refOf(u.entry) === info.path))
}

/**
 * A dataset was loaded: if the workspace was waiting for it (same path, or `target` chosen via "Locate"), take over
 * its saved chart and point its pins at the new location.
 */
export function adopt(
  info: DatasetInfo,
  unresolved: Unresolved[],
  pins: DashItem[],
  base: Workspace | null,
  defaultSpec: DefaultSpec,
  target?: Unresolved,
  shared: SharedFilters = {}
): { spec: ChartSpec; unresolved: Unresolved[]; pins: DashItem[]; sharedFilters: SharedFilters; base: Workspace | null; notes: string[] } {
  const waiting = findWaiting(info, unresolved, target)
  const notes: string[] = []
  if (!waiting) return { spec: defaultSpec(info), unresolved, pins, sharedFilters: shared, base, notes }
  const oldRef = refOf(waiting.entry)
  const oldSheet = isFileSource(waiting.entry.source) ? waiting.entry.source.sheet : undefined
  // The dashboard filters follow the file to its new location, unless it already has some there.
  const oldKey = entrySharedKey(waiting.entry)
  const newKey = sharedKey(info)
  const { [oldKey]: moved, ...others } = shared
  return {
    spec: fitSpec(waiting.entry.spec, info, defaultSpec, notes),
    unresolved: unresolved.filter((u) => u !== waiting),
    sharedFilters: oldKey === newKey || !moved ? shared : { ...others, [newKey]: others[newKey] ?? moved },
    // Only the pins of this file and worksheet follow it to its new location (a pin without a sheet follows any).
    pins: pins.map((p) => (!isTextBlock(p) && samePath(p.path, oldRef) && (p.sheet === undefined || p.sheet === oldSheet) ? { ...p, path: info.path } : p)),
    // Keep the entry's own extra fields attached to the file at its new location.
    // (Only a file moves; a re-created join keeps its definition.)
    base: base && { ...base, datasets: base.datasets.map((d) => (d.id === waiting.entry.id && isFileSource(d.source) ? { ...d, source: { ...d.source, kind: 'file', path: info.path } } : d)) },
    notes
  }
}

// ---- Pins used to live in localStorage, keyed by file path ----

const LEGACY_KEY = 'sightline.pins'

/** Pins saved by earlier versions. Anything that does not look like a pin is skipped, never thrown on. */
export function parseLegacyPins(raw: string | null): DashItem[] {
  if (!raw) return []
  let list: unknown
  try {
    list = JSON.parse(raw)
  } catch {
    return []
  }
  if (!Array.isArray(list)) return []
  const pins: DashItem[] = []
  for (const p of list) {
    if (typeof p !== 'object' || p === null || typeof p.id !== 'string') continue
    // Dashboard text blocks were stored in the same list as the pinned charts.
    if (p.kind === 'text') {
      pins.push(...sanitizeItems<DashItem>([p]))
      continue
    }
    if (typeof p.path !== 'string' || !p.path) continue
    const spec = sanitizeSpec(p.spec)
    if (spec) pins.push({ ...p, title: typeof p.title === 'string' ? p.title : 'Chart', spec } as Pin)
  }
  return pins
}

export function loadLegacyPins(): DashItem[] {
  try {
    return parseLegacyPins(localStorage.getItem(LEGACY_KEY))
  } catch {
    return []
  }
}

export function clearLegacyPins(): void {
  try {
    localStorage.removeItem(LEGACY_KEY)
  } catch {
    /* storage unavailable: nothing to clear */
  }
}

export function mergeLegacyPins(current: DashItem[], legacy: DashItem[]): DashItem[] {
  const have = new Set(current.map((p) => p.id))
  return [...current, ...legacy.filter((p) => !have.has(p.id))]
}

// ---- Shared dashboard filters used to live in localStorage too, keyed like the app keys them (`sharedKey`) ----

const LEGACY_SHARED_KEY = 'sightline.sharedFilters'

/** Dashboard filters saved by earlier versions. Anything that is not a well-formed filter is skipped, never thrown on. */
export function parseLegacySharedFilters(raw: string | null): SharedFilters {
  if (!raw) return {}
  try {
    return parseSharedFilters(JSON.parse(raw))
  } catch {
    return {}
  }
}

export function loadLegacySharedFilters(): SharedFilters {
  try {
    return parseLegacySharedFilters(localStorage.getItem(LEGACY_SHARED_KEY))
  } catch {
    return {}
  }
}

export function clearLegacySharedFilters(): void {
  try {
    localStorage.removeItem(LEGACY_SHARED_KEY)
  } catch {
    /* storage unavailable: nothing to clear */
  }
}

/** The workspace's own filters win; the old ones only fill in files the workspace has none for. */
export function mergeLegacySharedFilters(current: SharedFilters, legacy: SharedFilters): SharedFilters {
  return { ...legacy, ...current }
}
