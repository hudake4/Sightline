import { mapWells } from '../../../shared/charts/wells.ts'
import type { ChartSpec, DatasetInfo } from '../../../shared/types'

/** Keeps a chart spec valid after calculated fields change: follows a rename, drops fields that no longer exist. */
export function pruneSpec(spec: ChartSpec, ds: DatasetInfo, rename?: [string, string]): ChartSpec {
  const names = new Set(ds.columns.map((c) => c.name))
  const map = (n?: string): string | undefined => {
    const m = rename && n === rename[0] ? rename[1] : n
    return m !== undefined && names.has(m) ? m : undefined
  }
  const y = map(spec.y)
  const { wells: _w, ...rest } = spec
  const wells = mapWells(spec.wells, map)
  return {
    ...rest,
    ...(wells ? { wells } : {}),
    x: map(spec.x),
    y,
    agg: spec.y && !y ? 'count' : spec.agg,
    color: map(spec.color),
    size: map(spec.size),
    filters: spec.filters.flatMap((f) => {
      const field = map(f.field)
      return field ? [{ ...f, field }] : []
    })
  }
}
