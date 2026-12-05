// What an extended chart type's renderer module provides. ChartView and chartOption.ts dispatch to it by chart type.
import type { EChartsOption } from 'echarts'
import type { ChartResult, ChartSpec, Filter } from '../../../../shared/types.ts'
import type { ChartContext } from '../chartKit.ts'

/** The ECharts click event fields ChartView passes on. */
export interface ChartClick {
  componentType: string
  seriesType?: string
  seriesName?: string
  /** 'node' or 'edge' on graph-like series (Sankey). */
  dataType?: string
  dataIndex: number
  name?: string
  value?: unknown
  data?: unknown
}

/** What a click selects: an X value / series for the legacy drill, or explicit filters. */
export interface ChartPick {
  /** The clicked x value (category, bin start or date). */
  x?: string | number
  x2?: number
  /** The clicked series name when the chart is split by color. */
  series?: string
  /** Filters the chart worked out itself (e.g. both ends of a Sankey link); applied as they are. */
  filters?: Filter[]
}

/** The Table view of a chart: column headings and cell values. */
export interface ResultTableData {
  columns: { label: string; numeric?: boolean }[]
  rows: (string | number | null)[][]
}

export interface ChartRenderer {
  /** The ECharts option for a result. Use the helpers in ../chartKit for the shared look. */
  option(spec: ChartSpec, res: ChartResult, ctx: ChartContext): EChartsOption
  /** Turns a click into a drill-down; omit (or return null) when marks are not drillable. Set `drill` in the def too. */
  pick?(click: ChartClick, res: ChartResult, spec: ChartSpec): ChartPick | null
  /** The Table view; the default lists x, path, color, y and v columns named after the wells. */
  table?(spec: ChartSpec, res: ChartResult): ResultTableData
}
