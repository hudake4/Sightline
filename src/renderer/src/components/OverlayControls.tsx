import { useEffect, useState } from 'react'
import type { ChartSpec, ColumnInfo, RefLine } from '../../../shared/types'
import { MIN_PERIODS } from '../../../shared/forecast.ts'
import { forecastApplies, MAX_REF_LINES, refLinesApply, sanitizeRefLines, trendApplies } from '../../../shared/overlays.ts'

interface Props {
  spec: ChartSpec
  /** The column on the X shelf, which decides whether a line chart can have a trend line. */
  xCol: ColumnInfo | undefined
  /** Only the setting that changed, so a setting hidden by the chart type (a trend on a bar chart) is not wiped by another. */
  onChange: (patch: Partial<Pick<ChartSpec, 'trend' | 'forecast' | 'refLines'>>) => void
}

/** True when the chart has anything to offer here: a trend line, a forecast, or reference lines. */
export const hasOverlayControls = (spec: ChartSpec, xCol: ColumnInfo | undefined): boolean => refLinesApply(spec.chart) || trendApplies(spec.chart, spec.x, xCol)

/**
 * The "Lines" controls of Explore (issue #57): a trend line with its R², average and median lines, and a constant line at a
 * level the user types. They are saved with the chart, so they follow it into workspaces and onto the dashboard.
 */
export function OverlayControls({ spec, xCol, onChange }: Props): React.JSX.Element {
  const lines = sanitizeRefLines(spec.refLines)
  const has = (kind: RefLine['kind']): boolean => lines.some((l) => l.kind === kind)
  const constant = lines.find((l) => l.kind === 'constant')
  const set = (next: RefLine[]): void => onChange({ refLines: next.length > 0 ? next : undefined })
  const toggle = (kind: 'average' | 'median'): void => set(has(kind) ? lines.filter((l) => l.kind !== kind) : [...lines, { kind }])

  // The level is typed as text, so "-", "1." or an empty box can exist while the saved value stays a number.
  const saved = constant?.value
  const [draft, setDraft] = useState(saved === undefined ? '' : String(saved))
  useEffect(() => {
    setDraft((d) => (saved !== undefined && Number(d) === saved ? d : saved === undefined ? d : String(saved)))
  }, [saved])
  const level = (text: string): void => {
    setDraft(text)
    const value = Number(text)
    if (text.trim() === '' || !Number.isFinite(value)) return
    set([...lines.filter((l) => l.kind !== 'constant'), { kind: 'constant', value }])
  }
  const full = lines.length >= MAX_REF_LINES

  return (
    <fieldset className="overlay-controls">
      <legend>Lines</legend>
      {trendApplies(spec.chart, spec.x, xCol) && (
        <label className="check">
          <input type="checkbox" checked={spec.trend === true} onChange={(e) => onChange({ trend: e.target.checked || undefined })} /> Trend line
        </label>
      )}
      {forecastApplies(spec.chart, spec.x, xCol) && (
        <label className="check" title={`An estimate of the next periods from the history, with a 95% interval. Needs at least ${MIN_PERIODS} periods.`}>
          <input type="checkbox" checked={spec.forecast === true} onChange={(e) => onChange({ forecast: e.target.checked || undefined })} /> Forecast
        </label>
      )}
      {refLinesApply(spec.chart) && (
        <>
          <label className="check">
            <input type="checkbox" checked={has('average')} onChange={() => toggle('average')} /> Average
          </label>
          <label className="check">
            <input type="checkbox" checked={has('median')} onChange={() => toggle('median')} /> Median
          </label>
          <span className="check constant">
            <label>
              <input
                type="checkbox"
                checked={!!constant}
                disabled={!constant && full}
                onChange={(e) => (e.target.checked ? level(draft.trim() === '' || !Number.isFinite(Number(draft)) ? '0' : draft) : set(lines.filter((l) => l.kind !== 'constant')))}
              />{' '}
              Constant
            </label>
            <input
              type="text"
              inputMode="decimal"
              className="constant-value"
              aria-label="Constant line value"
              placeholder="value"
              value={draft}
              onChange={(e) => level(e.target.value)}
            />
          </span>
        </>
      )}
    </fieldset>
  )
}
