import type { ChartDef } from './types.ts'

/** Flow between the values of 2-4 categorical fields; each adjacent pair of `levels` is one step of links. */
export const sankey: ChartDef = {
  type: 'sankey',
  label: 'Sankey',
  status: 'ready',
  wells: [
    { id: 'levels', label: 'Flow steps · categories (source → target)', accepts: 'dimension', min: 2, max: 4 },
    { id: 'y', label: 'Link width · measure', accepts: 'measure', min: 0, max: 1, emptyLabel: 'Count of records' }
  ],
  agg: true,
  timeBin: false,
  drill: false,
  prompt: 'Choose at least two category fields for the flow steps.',
  hint: 'Each band is the measure flowing from a value of one field to a value of the next. Only positive flows are drawn, so use Sum or Count.',
  truncatedNote: ' · small values grouped as Other'
}
