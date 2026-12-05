import type { ChartDef } from './types.ts'
import { wellFields } from './wells.ts'

/** One line per row (sampled) across a vertical axis per measure. */
export const parallel: ChartDef = {
  type: 'parallel',
  label: 'Parallel',
  status: 'ready',
  wells: [
    { id: 'measures', label: 'Axes · measures', accepts: 'measure', min: 2, max: 12 },
    { id: 'color', label: 'Color by', accepts: 'dimension', min: 0, max: 1 }
  ],
  agg: false,
  timeBin: false,
  drill: false,
  prompt: 'Choose at least two measures for the axes.',
  hint: 'Each line is one row, crossing every axis at its value (each axis scaled to its own range). Drag along an axis to keep only the lines through that range.',
  truncatedNote: ' · sampled 2,000 rows',
  title: (spec) => {
    const fields = wellFields(spec, 'measures')
    return fields.length === 0 ? 'Parallel coordinates' : `Parallel coordinates of ${fields.length > 2 ? `${fields.slice(0, -1).join(', ')} and ${fields[fields.length - 1]}` : fields.join(' and ')}`
  }
}
