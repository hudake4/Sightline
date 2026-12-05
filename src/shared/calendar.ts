// Pure helpers for the calendar heatmap, shared by the query (main) and the chart option (renderer).

/** Calendars stacked in one chart; with more years the most recent ones are kept. */
export const CALENDAR_MAX_YEARS = 5

const ISO_DAY = /^(\d{4})-(\d{2})-(\d{2})$/

/** Calendar year of an ISO `YYYY-MM-DD` day, or null when the text is not one. */
export function dayYear(day: unknown): number | null {
  const m = typeof day === 'string' ? ISO_DAY.exec(day) : null
  return m ? Number(m[1]) : null
}

/** The latest `cap` years of `years` in ascending order, and whether older ones were left out. */
export function latestYears(years: number[], cap = CALENDAR_MAX_YEARS): { years: number[]; truncated: boolean } {
  const sorted = [...new Set(years)].sort((a, b) => a - b)
  return { years: sorted.slice(-cap), truncated: sorted.length > cap }
}

/** Vertical slot of each stacked calendar, in percent of the chart: a lone year does not stretch over the whole canvas. */
export function calendarSlots(count: number, top = 6, bottom = 14): { top: number; height: number }[] {
  const slot = Math.min(24, (100 - top - bottom) / Math.max(count, 1))
  return Array.from({ length: count }, (_, i) => ({ top: top + i * slot + slot * 0.2, height: slot * 0.68 }))
}

/** "Fri, Mar 4, 2022" for an ISO day, independent of the viewer's time zone. */
export function formatDay(day: string): string {
  const m = ISO_DAY.exec(day)
  if (!m) return day
  const at = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])))
  return at.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' })
}
