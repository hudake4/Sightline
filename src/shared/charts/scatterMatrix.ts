import type { ChartDef } from './types.ts'

/** Small-multiples grid of scatter plots, one per pair of measures (sampled rows). */
export const scatterMatrix: ChartDef = {
  type: 'scatterMatrix',
  label: 'Scatter matrix',
  status: 'planned',
  wells: [
    { id: 'measures', label: 'Columns · measures', accepts: 'measure', min: 2, max: 6 },
    { id: 'color', label: 'Color by', accepts: 'dimension', min: 0, max: 1 }
  ],
  agg: false,
  timeBin: false,
  drill: false,
  prompt: 'Choose at least two measures to compare.',
  truncatedNote: ' · sampled rows'
}
