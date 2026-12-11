import type { ChartType } from '../../../shared/types'

/** The chart-type picker's sections: what question each chart answers, so 20 types read as six short lists. */
export const CHART_GROUPS: { label: string; types: ChartType[] }[] = [
  { label: 'Compare', types: ['bar', 'pie', 'waterfall', 'funnel', 'kpi', 'radar'] },
  { label: 'Trend', types: ['line', 'area', 'candlestick', 'calendar'] },
  { label: 'Distribution', types: ['histogram', 'density'] },
  { label: 'Relationship', types: ['scatter', 'bubble', 'heatmap', 'scatterMatrix', 'parallel'] },
  { label: 'Flow', types: ['sankey', 'sunburst'] },
  { label: 'Geo', types: ['map'] }
]

/**
 * Splits the picker's entries into the sections above, in order. A type no section names (a chart added without a
 * section) is kept, in a final "More" section, so it can never drop out of the picker.
 */
export function groupCharts<T extends { type: ChartType }>(charts: T[]): { label: string; items: T[] }[] {
  const named = new Set(CHART_GROUPS.flatMap((g) => g.types))
  const groups = CHART_GROUPS.map((g) => ({ label: g.label, items: g.types.map((t) => charts.find((c) => c.type === t)).filter((c): c is T => c !== undefined) }))
  const rest = charts.filter((c) => !named.has(c.type))
  if (rest.length > 0) groups.push({ label: 'More', items: rest })
  return groups.filter((g) => g.items.length > 0)
}
