// Draws the trend and reference lines of a chart (issue #57) on top of its ECharts option. They are part of the option, so
// they appear wherever the chart is drawn: Explore, the dashboard, the PNG save, and the dashboard's PNG / HTML / PDF exports.
import type { EChartsOption } from 'echarts'
import type { ChartResult, ChartSpec } from '../../../shared/types'
import { activeOverlays, REF_NAME, trendName } from '../../../shared/overlays.ts'
import { base, type ChartContext } from './chartKit'
import { full } from './format'
import { CHROME } from './theme'

type Obj = Record<string, unknown>

const isLevel = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v)

/** The series type that carries the reference lines: the chart's own, so they share its axes. */
const carrierType = (chart: ChartSpec['chart']): 'bar' | 'line' | 'scatter' => (chart === 'bar' ? 'bar' : chart === 'scatter' || chart === 'bubble' ? 'scatter' : 'line')

/** The axis of an option, whether it was written as one object or a list. */
const axisOf = (opt: Obj, key: 'xAxis' | 'yAxis'): Obj | undefined => {
  const a = opt[key]
  return (Array.isArray(a) ? a[0] : a) as Obj | undefined
}

/**
 * Adds the spec's trend lines (from `res.trend`) and reference lines (average and median from `res.reference`, constants
 * from the spec) to the option of a bar, line, area, scatter or bubble chart. Anything the spec asks for that does not apply
 * (a trend on a bar chart) or that the result lacks (nothing to average) is left out. The legend lists the trend lines,
 * and the value axis stretches to take in a reference line that lies beyond the data.
 */
export function withOverlays(option: EChartsOption, spec: ChartSpec, res: ChartResult, ctx: ChartContext): EChartsOption {
  const active = activeOverlays(spec, ctx.xKind ? { kind: ctx.xKind, coded: ctx.xCoded } : undefined)
  const fits = active.trend ? (res.trend ?? []) : []
  const levels: { name: string; value: number }[] = [
    ...(active.average && isLevel(res.reference?.average) ? [{ name: REF_NAME.average, value: res.reference.average }] : []),
    ...(active.median && isLevel(res.reference?.median) ? [{ name: REF_NAME.median, value: res.reference.median }] : []),
    ...active.constants.map((value) => ({ name: REF_NAME.constant, value }))
  ]
  if (fits.length === 0 && levels.length === 0) return option

  const chrome = CHROME[ctx.dark ? 'dark' : 'light']
  const opt = { ...option } as Obj
  const series = [...((opt.series as Obj[] | undefined) ?? [])]
  const colorOf = (name: string | undefined): string => {
    const found = series.find((s) => s.name === name)
    return ((found?.itemStyle as Obj | undefined)?.color as string | undefined) ?? chrome.ink
  }

  const trendNames: string[] = []
  for (const fit of fits) {
    const name = trendName(fit.c, fit.r2)
    trendNames.push(name)
    const color = fits.length > 1 || fit.c !== undefined ? colorOf(fit.c) : chrome.ink
    series.push({
      type: 'line',
      name,
      data: [[fit.x0, fit.y0], [fit.x1, fit.y1]],
      silent: true,
      symbol: 'none',
      // Left out of tooltips: the two end points are not data.
      tooltip: { trigger: 'item' },
      z: 4,
      lineStyle: { width: 2, type: 'dashed', color },
      itemStyle: { color }
    })
  }

  if (levels.length > 0) {
    // A line series cannot lie on its side, but a markLine can be vertical: with a horizontal bar chart the value axis is X.
    const horizontal = axisOf(opt, 'yAxis')?.type === 'category'
    const along = horizontal ? 'xAxis' : 'yAxis'
    // A vertical line's label sits above the plot, so the plot needs room there; neighbouring labels are staggered so that
    // lines close together (an average beside a median) do not print over each other.
    const rows = Math.min(levels.length, 2)
    if (horizontal) {
      const grid = (opt.grid ?? {}) as Obj
      opt.grid = { ...grid, top: Math.max(typeof grid.top === 'number' ? grid.top : 0, 18 + 14 * rows) }
    }
    series.push({
      type: carrierType(spec.chart),
      data: [],
      silent: true,
      tooltip: { trigger: 'item' },
      markLine: {
        silent: true,
        symbol: 'none',
        animation: false,
        lineStyle: { color: chrome.ink2, type: 'dashed', width: 1.5 },
        label: { show: true, color: chrome.ink2, fontSize: 11, position: horizontal ? 'start' : 'insideEndTop' },
        data: levels.map((l, i) => ({ [along]: l.value, label: { formatter: `${l.name} ${full(l.value)}`, ...(horizontal ? { offset: [0, -14 * (i % 2)] } : {}) } }))
      }
    })
    // Reference lines do not count when the axis picks its range, so a line beyond the data is given room to show.
    const axis = axisOf(opt, along)
    const lo = Math.min(...levels.map((l) => l.value))
    const hi = Math.max(...levels.map((l) => l.value))
    if (axis) {
      const widened = {
        ...axis,
        min: (e: { min: number; max: number }) => (lo < e.min ? lo - 0.06 * (Math.max(e.max, hi) - lo) : undefined),
        max: (e: { min: number; max: number }) => (hi > e.max ? hi + 0.06 * (hi - Math.min(e.min, lo)) : undefined)
      }
      opt[along] = Array.isArray(opt[along]) ? [widened, ...(opt[along] as Obj[]).slice(1)] : widened
    }
  }

  opt.series = series
  if (trendNames.length > 0) {
    // The trend lines (and their R²) are named in the legend, which a chart with one series does not otherwise show.
    const old = opt.legend as Obj | undefined
    const names = series.map((s) => s.name).filter((n): n is string => typeof n === 'string' && n !== '')
    opt.legend = old && old.show !== false ? { ...old, data: names } : { ...(base(spec, ctx, 2).legend as Obj), left: 'auto', right: 16, data: names }
    const grid = (opt.grid ?? {}) as Obj
    opt.grid = { ...grid, top: Math.max(typeof grid.top === 'number' ? grid.top : 0, 36) }
  }
  return opt as EChartsOption
}
