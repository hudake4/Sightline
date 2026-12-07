import { codeOf } from '../../../shared/codes.ts'
import type { ChartSpec, ColumnInfo, DatasetInfo, Filter } from '../../../shared/types'

/** Dashboard-level filters, keyed by `sharedKey` (like pins, so they outlive the in-memory dataset id). */
export type SharedFilters = Record<string, Filter[]>

/**
 * Which shared filters a dataset follows: its file, plus the worksheet for Excel, since sheets of one workbook share a path.
 * A dataset from a web address (#49) is keyed by its address, verbatim, the same way.
 */
export function sharedKey(ds: Pick<DatasetInfo, 'path' | 'sheet'>): string {
  return ds.sheet === undefined ? ds.path : `${ds.path}#${ds.sheet}`
}

export interface MergedFilters {
  /** What the chart query should use: inherited filters first, then the card's own. */
  effective: Filter[]
  /** Shared filters that apply to this card. */
  inherited: Filter[]
  /** Shared filters dropped because the card filters the same field itself (the card wins). */
  overridden: Filter[]
  /** Shared filters dropped because the card's dataset has no such field. */
  ignored: Filter[]
}

/**
 * Combine dashboard filters with a card's own. Precedence: when the card filters a field,
 * its filters for that field replace the shared ones, whatever the operator. Shared filters
 * on fields the dataset lacks are ignored rather than sent to the query, which would error.
 * `inherit: false` is the card's opt-out.
 */
export function mergeFilters(shared: Filter[], own: Filter[], fields: string[], inherit = true): MergedFilters {
  const inherited: Filter[] = []
  const overridden: Filter[] = []
  const ignored: Filter[] = []
  if (inherit) {
    const known = new Set(fields)
    const ownFields = new Set(own.map((f) => f.field))
    for (const f of shared) {
      if (!known.has(f.field)) ignored.push(f)
      else if (ownFields.has(f.field)) overridden.push(f)
      else inherited.push(f)
    }
  }
  return { effective: [...inherited, ...own], inherited, overridden, ignored }
}

/** Add filters, replacing any existing one on the same field and operator (as the Explore filter bar does). */
export function addFilters(existing: Filter[], fresh: Filter[]): Filter[] {
  return [...existing.filter((f) => !fresh.some((n) => n.field === f.field && n.op === f.op)), ...fresh]
}

/** Return `all` with one dataset's filters replaced; an empty list removes the entry. */
export function withFilters(all: SharedFilters, key: string, filters: Filter[]): SharedFilters {
  const { [key]: _old, ...rest } = all
  return filters.length > 0 ? { ...rest, [key]: filters } : rest
}

/** The clicked mark of a chart, as reported by ChartView's onPick. */
export interface MarkPick {
  x?: string | number
  x2?: number
  series?: string
  /** Filters the chart worked out itself (an extended chart's `pick`, e.g. a Sankey link); used as they are. */
  filters?: Filter[]
}

/** Filters that selecting a mark implies, the same ones Explore's click-to-drill creates. */
export function pickFilters(spec: Pick<ChartSpec, 'chart' | 'x' | 'color' | 'timeBin'>, columns: ColumnInfo[], pick: MarkPick): Filter[] {
  if (pick.filters) return pick.filters
  if (spec.chart === 'scatter' || spec.chart === 'bubble' || spec.chart === 'density' || pick.x === undefined) return []
  const out: Filter[] = []
  const xCol = columns.find((c) => c.name === spec.x)
  // Charts name a code by its label; a filter on the code field carries the code itself.
  const value = (col: ColumnInfo | undefined, label: string): string | null => (col?.coded ? codeOf(col.coded.labels, label) : label)
  if (spec.chart === 'histogram' && typeof pick.x === 'number' && spec.x) {
    out.push({ field: spec.x, op: 'range', min: pick.x, max: pick.x2 })
  } else if (spec.x && xCol) {
    // A calendar cell is always one day, whatever the time bin says.
    const bin = xCol.kind === 'temporal' ? (spec.chart === 'calendar' ? 'day' : spec.timeBin === 'none' ? 'month' : spec.timeBin) : undefined
    const v = value(xCol, String(pick.x))
    if (v !== null) out.push({ field: spec.x, op: 'in', values: [v], bin })
  }
  if (spec.color && pick.series && pick.series !== 'Other') {
    const v = value(columns.find((c) => c.name === spec.color), pick.series)
    if (v !== null) out.push({ field: spec.color, op: 'in', values: [v] })
  }
  return out
}

/** Read shared filters back from storage, dropping anything that is not a well-formed filter. */
export function parseSharedFilters(raw: unknown): SharedFilters {
  const out: SharedFilters = {}
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return out
  for (const [path, list] of Object.entries(raw)) {
    if (!Array.isArray(list)) continue
    const ok = list.filter(
      (f): f is Filter => typeof f === 'object' && f !== null && typeof f.field === 'string' && (f.op === 'in' || f.op === 'range')
    )
    if (ok.length > 0) out[path] = ok
  }
  return out
}
