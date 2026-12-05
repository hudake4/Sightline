import type { ChartDef } from './types.ts'

/** A few categories (one polygon each) compared across several measures (one spoke each). */
export const radar: ChartDef = {
  type: 'radar',
  label: 'Radar',
  status: 'ready',
  wells: [
    { id: 'measures', label: 'Spokes · measures', accepts: 'measure', min: 3, max: 8 },
    { id: 'x', label: 'Polygons · category', accepts: 'dimension', min: 0, max: 1, emptyLabel: 'All rows' }
  ],
  agg: true,
  timeBin: false,
  drill: true,
  prompt: 'Choose at least three measures for the spokes.',
  hint: 'Each spoke is scaled to its own range (shown under its name), so spokes compare shapes, not absolute sizes.',
  truncatedNote: ' · most frequent categories shown'
}
