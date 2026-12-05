import type { Agg, ChartSpec, TimeBin } from '../types.ts'
import type { ChartDef } from './types.ts'

/** Most periods of the trend a KPI result carries; the headline only needs the last two. */
export const KPI_MAX_BINS = 500

/** The bin a KPI actually uses: Explore's "none" has always meant month for date groupings. */
export function effectiveBin(bin: TimeBin): Exclude<TimeBin, 'none'> {
  return bin === 'none' ? 'month' : bin
}

/** Start of the bin before `start` (a 'YYYY-MM-DD' bin start as the server formats it), or null for anything else. */
export function previousBin(start: string, bin: TimeBin): string | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(start)
  if (!m) return null
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])))
  switch (effectiveBin(bin)) {
    case 'day':
      d.setUTCDate(d.getUTCDate() - 1)
      break
    case 'week':
      d.setUTCDate(d.getUTCDate() - 7)
      break
    case 'month':
      d.setUTCDate(1)
      d.setUTCMonth(d.getUTCMonth() - 1)
      break
    case 'quarter':
      d.setUTCDate(1)
      d.setUTCMonth(d.getUTCMonth() - 3)
      break
    case 'year':
      d.setUTCDate(1)
      d.setUTCFullYear(d.getUTCFullYear() - 1)
      break
  }
  return d.toISOString().slice(0, 10)
}

const AGG_WORD: Record<Agg, string> = { sum: 'Sum', avg: 'Average', median: 'Median', min: 'Min', max: 'Max', count: 'Count', countd: 'Distinct count' }

/** "Sum of sales", or "Count of records" for no measure. */
export function kpiTitle(spec: ChartSpec): string {
  return !spec.y || spec.agg === 'count' ? 'Count of records' : `${AGG_WORD[spec.agg]} of ${spec.y}`
}

/**
 * Big-number tile: the aggregated measure, its change against the prior period, and an optional sparkline when a
 * date field is set. Mainly for dashboards.
 *
 * Without a date field the headline is the measure over all filtered rows and there is no comparison. With one, rows
 * are binned by `timeBin`: the headline is the latest bin and it is compared with the bin right before it (no
 * comparison when that bin has no rows). Result `stats` keys: `value`, `prior`.
 */
export const kpi: ChartDef = {
  type: 'kpi',
  label: 'KPI',
  status: 'ready',
  wells: [
    { id: 'y', label: 'Value · measure', accepts: 'measure', min: 0, max: 1, emptyLabel: 'Count of records' },
    { id: 'x', label: 'Trend · date', accepts: 'temporal', min: 0, max: 1 }
  ],
  agg: true,
  timeBin: true,
  drill: false,
  prompt: 'Choose a measure for the value.',
  hint: 'With a date field the headline is the latest period, compared with the period before it; without one it is the value over all rows.',
  truncatedNote: ' · trend shows the latest 500 periods',
  title: kpiTitle
}
