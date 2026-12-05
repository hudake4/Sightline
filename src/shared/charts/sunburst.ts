import type { ChartDef } from './types.ts'

/** Hierarchical pie: the first field is the inner ring, each further field splits its parent's slice. */
export const sunburst: ChartDef = {
  type: 'sunburst',
  label: 'Sunburst',
  status: 'planned',
  wells: [
    { id: 'levels', label: 'Rings · categories (inner → outer)', accepts: 'dimension', min: 2, max: 4 },
    { id: 'y', label: 'Size · measure', accepts: 'measure', min: 0, max: 1, emptyLabel: 'Count of records' }
  ],
  agg: true,
  timeBin: false,
  drill: false,
  prompt: 'Choose at least two category fields for the rings.',
  truncatedNote: ' · small values grouped as Other'
}
