// Field-well helpers shared by every extended chart type: reading and writing wells, checking which columns fit,
// and keeping wells valid when columns are renamed or disappear.
import type { ChartSpec, ColumnInfo } from '../types.ts'
import { TOP_LEVEL_WELLS, type ChartDef, type TopLevelWell, type WellAccept, type WellDef } from './types.ts'

export const isTopLevelWell = (id: string): id is TopLevelWell => (TOP_LEVEL_WELLS as readonly string[]).includes(id)

/** The fields in a well, in order. Top-level wells give zero or one field. */
export function wellFields(spec: Pick<ChartSpec, TopLevelWell | 'wells'>, id: string): string[] {
  if (isTopLevelWell(id)) {
    const v = spec[id]
    return v ? [v] : []
  }
  // Own keys only: 'toString' or 'constructor' from a saved file must not resolve to something inherited.
  return spec.wells && Object.prototype.hasOwnProperty.call(spec.wells, id) ? spec.wells[id] : []
}

/** A copy of `spec` with a well's fields replaced; an empty list clears the well. */
export function withWell<T extends Pick<ChartSpec, TopLevelWell | 'wells'>>(spec: T, id: string, fields: string[]): T {
  if (isTopLevelWell(id)) return { ...spec, [id]: fields[0] }
  const { [id]: _old, ...rest } = spec.wells ?? {}
  const wells = fields.length > 0 ? { ...rest, [id]: [...fields] } : rest
  const { wells: _w, ...others } = spec
  return (Object.keys(wells).length > 0 ? { ...others, wells } : others) as T
}

/** Whether a column can go in a well that takes `accept`. */
export function accepts(col: Pick<ColumnInfo, 'kind' | 'coded'>, accept: WellAccept): boolean {
  switch (accept) {
    case 'dimension':
      return col.kind !== 'numeric' || !!col.coded
    case 'measure':
      return col.kind === 'numeric' && !col.coded
    case 'temporal':
      return col.kind === 'temporal'
    case 'numeric':
      return col.kind === 'numeric'
    default:
      return true
  }
}

/** The columns that fit a well. */
export function wellColumns(well: WellDef, columns: ColumnInfo[]): ColumnInfo[] {
  return columns.filter((c) => accepts(c, well.accepts))
}

/**
 * The spec as this chart type reads it: wells the chart does not have are cleared, and each well keeps only existing
 * columns it accepts, without repeats, up to its maximum. Like ExploreView's `fit` for the legacy types, the stored
 * spec keeps everything so switching back restores the user's choices.
 */
export function fitWells(spec: ChartSpec, def: ChartDef, columns: ColumnInfo[]): ChartSpec {
  const byName = new Map(columns.map((c) => [c.name, c]))
  let next: ChartSpec = { ...spec }
  for (const id of TOP_LEVEL_WELLS) if (!def.wells.some((w) => w.id === id)) next[id] = undefined
  delete next.wells
  for (const well of def.wells) {
    const kept: string[] = []
    for (const f of wellFields(spec, well.id)) {
      const col = byName.get(f)
      if (col && accepts(col, well.accepts) && !kept.includes(f) && kept.length < well.max) kept.push(f)
    }
    next = withWell(next, well.id, kept)
  }
  // A chart measured by its `y` well only counts while that well is empty, as on the legacy shelves. Charts whose
  // measures sit in other wells (radar's spokes) keep the chosen aggregate.
  if (def.wells.some((w) => w.id === 'y') && !next.y && next.agg !== 'count') next.agg = 'count'
  return next
}

/** True when every well holds at least its minimum of existing, accepted columns (or the chart's own check passes). */
export function wellsReady(spec: ChartSpec, def: ChartDef, columns: ColumnInfo[]): boolean {
  if (def.status !== 'ready') return false
  if (def.isReady) return def.isReady(spec, columns)
  const byName = new Map(columns.map((c) => [c.name, c]))
  return def.wells.every((w) => {
    const ok = wellFields(spec, w.id).filter((f) => {
      const col = byName.get(f)
      return col !== undefined && accepts(col, w.accepts)
    })
    return ok.length >= w.min
  })
}

/**
 * Maps every field name in `spec.wells` through `fn` (undefined drops the field; a well left empty is removed).
 * Top-level wells are left to the caller, which already handles them.
 */
export function mapWells(wells: ChartSpec['wells'], fn: (field: string) => string | undefined): ChartSpec['wells'] {
  if (!wells) return undefined
  const out: Record<string, string[]> = {}
  for (const [id, fields] of Object.entries(wells)) {
    if (id === '__proto__') continue // from a hostile saved file: assigning it would swap the object's prototype
    const mapped = fields.map(fn).filter((f): f is string => f !== undefined)
    if (mapped.length > 0) out[id] = mapped
  }
  return Object.keys(out).length > 0 ? out : undefined
}

/** "<label> of a, b and c", the default card title of an extended chart. */
export function defaultTitle(def: ChartDef, spec: ChartSpec): string {
  const fields = def.wells.flatMap((w) => wellFields(spec, w.id))
  if (fields.length === 0) return def.label
  const list = fields.length === 1 ? fields[0] : `${fields.slice(0, -1).join(', ')} and ${fields[fields.length - 1]}`
  return `${def.label} of ${list}`
}
