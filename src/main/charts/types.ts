// What an extended chart type's query module receives from db.ts. Modules only import types from db.ts and reach
// DuckDB through `ctx.sql`, so there is no import cycle and every module can be tested on its own.
import type { Agg, ChartResult, ChartSpec, ColumnInfo, TimeBin } from '../../shared/types.ts'
import type { Dataset } from '../db.ts'

export type Row = Record<string, unknown>

/** The SQL helpers db.ts uses for the legacy charts, already bound to the dataset where they need it. */
export interface SqlKit {
  run(sql: string): Promise<Row[]>
  /** Quotes a column name. Every field name from a spec must go through this. */
  ident(name: string): string
  /** Quotes a text value. */
  lit(value: string): string
  /** A finite number, or null. */
  num(v: unknown): number | null
  /** Adds a condition to a WHERE clause (which may be empty). */
  and(where: string, extra: string): string
  /** Aggregate expression of a column (`count(*)` without one); throws when the aggregate needs a number. */
  aggExpr(agg: Agg, col?: ColumnInfo): string
  /** Grouping expression of a dimension: a code's label, a date truncated to `bin`, a number, or text. */
  dimExpr(col: ColumnInfo, bin: TimeBin): string
  /** Grouping expression of a color field; with `fold`, values past the top 7 by `yAgg` read 'Other'. */
  colorExpr(col: ColumnInfo, where: string, yAgg: string, fold: boolean): Promise<string>
}

export interface QueryContext {
  /** The spec as Explore fitted it to this chart type (only its own wells are set). */
  spec: ChartSpec
  /** `ds.table` is the table or view to read; `ds.columns` its fields. */
  ds: Dataset
  /** WHERE clause of `spec.filters`; '' when there are none. */
  where: string
  /** Rows that pass the filters. */
  matched: number
  /** `spec.limit`, clamped to 1-500. */
  limit: number
  /** `spec.agg`, or 'count' when the spec has no `y` measure. */
  agg: Agg
  /** SQL aggregate of the `y` well with `agg` (`count(*)` when there is no measure). */
  yAgg: string
  /** Columns of a well, in order: top-level `x`/`y`/`color`/`size` or `spec.wells[id]`. Throws on an unknown field. */
  well(id: string): ColumnInfo[]
  sql: SqlKit
}

export type ChartQuery = (ctx: QueryContext) => Promise<ChartResult>
