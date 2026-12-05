// The Insights list as a table, for export, and the labels the Insights tab shows for severities and categories.
import type { ExportTable, Insight, InsightCategory, InsightSeverity } from './types.ts'

export const SEVERITY_LABEL: Record<InsightSeverity, string> = {
  warning: 'Needs attention',
  notable: 'Notable',
  info: 'For context'
}

export const CATEGORY_LABEL: Record<InsightCategory, string> = {
  quality: 'Data quality',
  correlation: 'Relationship',
  outlier: 'Outliers',
  trend: 'Trend',
  distribution: 'Distribution',
  segment: 'Group difference'
}

/** One row per finding: what it is, how much it matters, what was found, the numbers behind it and what to do next. */
export function insightsTable(insights: Insight[]): ExportTable {
  return {
    columns: [
      { label: 'Title' },
      { label: 'Type' },
      { label: 'Importance' },
      { label: 'Summary' },
      { label: 'Numbers' },
      { label: 'Fields' },
      { label: 'Examples' },
      { label: 'What to do' }
    ],
    rows: insights.map((i) => [
      i.title,
      CATEGORY_LABEL[i.category] ?? i.category,
      SEVERITY_LABEL[i.severity] ?? i.severity,
      i.detail,
      (i.facts ?? []).map((f) => `${f.label}: ${f.value}`).join('; '),
      (i.columns ?? []).join('; '),
      (i.examples ?? []).join('; '),
      i.advice ?? ''
    ])
  }
}
