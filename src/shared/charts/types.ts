// Definitions of the extended chart types: what they are called, which field wells they show and when they can draw.
// Pure data and functions (no DOM, no DuckDB) so main, renderer and test scripts can all read them.
import type { ChartSpec, ColumnInfo, ExtendedChartType } from '../types.ts'

/**
 * Which columns a well takes.
 * - `dimension`: categories (text, dates, booleans, and numeric codes of text columns)
 * - `measure`: numbers that can be aggregated (numeric, not a code)
 * - `temporal`: dates and timestamps only
 * - `numeric`: any number, codes included
 * - `any`: every column
 */
export type WellAccept = 'dimension' | 'measure' | 'temporal' | 'numeric' | 'any'

/** The ids of the wells stored as top-level single fields of `ChartSpec`; every other id lives in `spec.wells`. */
export const TOP_LEVEL_WELLS = ['x', 'y', 'color', 'size'] as const
export type TopLevelWell = (typeof TOP_LEVEL_WELLS)[number]

export interface WellDef {
  /** `x`, `y`, `color` or `size` bind to the existing spec fields (max 1); any other id is a key of `spec.wells`. */
  id: string
  /** Shelf label, e.g. 'Rings · categories (inner → outer)'. */
  label: string
  accepts: WellAccept
  /** Fields required before the chart can draw (0 = optional). */
  min: number
  /** Most fields the well holds (1 = a single-field shelf). */
  max: number
  /** Text of the empty choice on a single-field shelf (default 'None'; the `y` well usually says 'Count of records'). */
  emptyLabel?: string
}

export interface ChartDef {
  type: ExtendedChartType
  /** Button text in the chart-type picker. */
  label: string
  /** 'planned' types are hidden from the picker (unless chart previews are on) and never query. */
  status: 'planned' | 'ready'
  /** Shelves in display order. */
  wells: WellDef[]
  /** Show the Aggregate selector; the chart applies `spec.agg` to its measure(s). */
  agg?: boolean
  /** Show 'Group dates by' when the `x` well holds a date. */
  timeBin?: boolean
  /** Clicking a mark can drill into it (the renderer module supplies `pick`). */
  drill?: boolean
  /** Shown in place of the chart until the required wells are filled. */
  prompt: string
  /** Line under the chart explaining how to read it. */
  hint?: string
  /** Suffix of the row-count line when `ChartResult.truncated` is set, e.g. ' · sampled 2,000 rows'. */
  truncatedNote?: string
  /** Card title; defaults to "<label> of <fields>". */
  title?(spec: ChartSpec): string
  /** Overrides the min-count readiness check, for either/or wells (a map takes a region field or a lat/lon pair). */
  isReady?(spec: ChartSpec, columns: ColumnInfo[]): boolean
}
