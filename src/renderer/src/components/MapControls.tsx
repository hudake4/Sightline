import type { ChartSpec } from '../../../shared/types'
import { MAP_SCALES, MAP_STYLES, mapIsChoropleth, mapReversed, mapScale, mapStyle, withMapOption, type MapScale, type MapStyle } from '../../../shared/charts/map.ts'

interface Props {
  spec: ChartSpec
  /** The chart's new `options`; undefined when every setting is back at its default. */
  onChange: (options: ChartSpec['options']) => void
}

/**
 * The map's display settings in Explore. Points can be drawn as marks or as a density heatmap; a region map's colors can
 * follow a linear, logarithmic or quantile scale, in either direction. They are saved with the chart (`spec.options`),
 * so they follow it into workspaces and onto the dashboard, and they never re-run the query.
 */
export function MapControls({ spec, onChange }: Props): React.JSX.Element {
  if (!mapIsChoropleth(spec)) {
    return (
      <label className="field-label compact" title="Marks show each location; the heatmap shows where the rows are concentrated">
        Draw locations as
        <select value={mapStyle(spec)} onChange={(e) => onChange(withMapOption(spec.options, 'mapStyle', e.target.value as MapStyle))}>
          {MAP_STYLES.map((s) => (
            <option key={s.value} value={s.value}>
              {s.label}
            </option>
          ))}
        </select>
      </label>
    )
  }
  return (
    <>
      <label className="field-label compact" title="Logarithmic keeps a few very large regions from washing out the rest; quantiles give every color about the same number of regions">
        Color scale
        <select value={mapScale(spec)} onChange={(e) => onChange(withMapOption(spec.options, 'mapScale', e.target.value as MapScale))}>
          {MAP_SCALES.map((s) => (
            <option key={s.value} value={s.value}>
              {s.label}
            </option>
          ))}
        </select>
      </label>
      <label className="check map-reverse">
        <input type="checkbox" checked={mapReversed(spec)} onChange={(e) => onChange(withMapOption(spec.options, 'mapReverse', e.target.checked))} /> Reverse colors
      </label>
    </>
  )
}
