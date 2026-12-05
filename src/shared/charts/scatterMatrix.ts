import type { ChartDef } from './types.ts'
import { wellFields } from './wells.ts'

/** Small-multiples grid of scatter plots, one per pair of measures (sampled rows). */
export const scatterMatrix: ChartDef = {
  type: 'scatterMatrix',
  label: 'Scatter matrix',
  status: 'ready',
  wells: [
    { id: 'measures', label: 'Columns · measures', accepts: 'measure', min: 2, max: 6 },
    { id: 'color', label: 'Color by', accepts: 'dimension', min: 0, max: 1 }
  ],
  agg: false,
  timeBin: false,
  drill: false,
  prompt: 'Choose at least two measures to compare.',
  hint: 'Each plot compares a pair of measures, one point per sampled row. The diagonal shows each measure’s distribution; the upper triangle gives the pair’s correlation (blue positive, orange negative).',
  truncatedNote: ' · sampled 1,500 rows',
  // Without this the color field would be listed as one of the matrix's columns.
  title: (spec) => {
    const fields = wellFields(spec, 'measures')
    return fields.length === 0 ? 'Scatter matrix' : `Scatter matrix of ${fields.length > 2 ? `${fields.slice(0, -1).join(', ')} and ${fields[fields.length - 1]}` : fields.join(' and ')}`
  }
}
