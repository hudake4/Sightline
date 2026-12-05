// Default Table view of an extended chart: one column per part of a ChartRow that the result uses, named after the
// wells that produced it.
import { chartDef } from '../../../../shared/charts/index.ts'
import { isTopLevelWell, wellFields } from '../../../../shared/charts/wells.ts'
import type { ChartResult, ChartSpec } from '../../../../shared/types.ts'
import { measureLabel } from '../format.ts'
import type { ResultTableData } from './types.ts'

export function defaultTable(spec: ChartSpec, res: ChartResult): ResultTableData {
  const def = chartDef(spec.chart)
  const rows = res.rows
  // Multi-field wells in order: dimension wells name the path, number wells name the values.
  const named = (dims: boolean): string[] =>
    (def?.wells ?? [])
      .filter((w) => !isTopLevelWell(w.id) && (dims ? w.accepts === 'dimension' : w.accepts === 'measure' || w.accepts === 'numeric'))
      .flatMap((w) => wellFields(spec, w.id))
  const pathNames = named(true)
  const valueNames = named(false)
  const pathLen = Math.max(0, ...rows.map((r) => r.path?.length ?? 0))
  const valueLen = Math.max(0, ...rows.map((r) => r.v?.length ?? 0))
  const hasX = rows.some((r) => r.x !== null && r.x !== undefined)
  const hasC = rows.some((r) => r.c !== undefined)
  const hasY = rows.some((r) => r.y !== null)
  const columns: ResultTableData['columns'] = [
    ...(hasX ? [{ label: spec.x ?? 'X' }] : []),
    ...Array.from({ length: pathLen }, (_, i) => ({ label: pathNames[i] ?? `Level ${i + 1}` })),
    ...(hasC ? [{ label: spec.color ?? 'Color' }] : []),
    ...(hasY ? [{ label: measureLabel(spec), numeric: true }] : []),
    ...Array.from({ length: valueLen }, (_, i) => ({ label: valueNames[i] ?? `Value ${i + 1}`, numeric: true }))
  ]
  return {
    columns,
    rows: rows.map((r) => [
      ...(hasX ? [r.x] : []),
      ...Array.from({ length: pathLen }, (_, i) => r.path?.[i] ?? null),
      ...(hasC ? [r.c ?? null] : []),
      ...(hasY ? [r.y] : []),
      ...Array.from({ length: valueLen }, (_, i) => r.v?.[i] ?? null)
    ])
  }
}
