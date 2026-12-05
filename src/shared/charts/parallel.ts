import type { ChartDef } from './types.ts'

/** One line per row (sampled) across a vertical axis per measure. */
export const parallel: ChartDef = {
  type: 'parallel',
  label: 'Parallel',
  status: 'planned',
  wells: [
    { id: 'measures', label: 'Axes · measures', accepts: 'measure', min: 2, max: 12 },
    { id: 'color', label: 'Color by', accepts: 'dimension', min: 0, max: 1 }
  ],
  agg: false,
  timeBin: false,
  drill: false,
  prompt: 'Choose at least two measures for the axes.',
  truncatedNote: ' · sampled rows'
}
