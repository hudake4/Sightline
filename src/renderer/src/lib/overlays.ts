// Draws the trend lines, reference lines (issue #57) and forecast (issue #67) of a chart on top of its ECharts option. They are part of the option, so
// they appear wherever the chart is drawn: Explore, the dashboard, the PNG save, and the dashboard's PNG / HTML / PDF exports.
import type { EChartsOption } from 'echarts'
import type { ChartResult, ChartSpec } from '../../../shared/types'
import { periodLabel } from '../../../shared/forecast.ts'
import { activeOverlays, forecastName, forecastNote, REF_NAME, trendName } from '../../../shared/overlays.ts'
import { base, escapeHtml, type ChartContext } from './chartKit'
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
  const bands = active.forecast ? (res.forecast?.bands ?? []) : []
  const note = active.forecast ? forecastNote(res.forecast) : ''
  const levels: { name: string; value: number }[] = [
    ...(active.average && isLevel(res.reference?.average) ? [{ name: REF_NAME.average, value: res.reference.average }] : []),
    ...(active.median && isLevel(res.reference?.median) ? [{ name: REF_NAME.median, value: res.reference.median }] : []),
    ...active.constants.map((value) => ({ name: REF_NAME.constant, value }))
  ]
  if (fits.length === 0 && levels.length === 0 && bands.length === 0 && note === '') return option

  const chrome = CHROME[ctx.dark ? 'dark' : 'light']
  const opt = { ...option } as Obj
  const series = [...((opt.series as Obj[] | undefined) ?? [])]
  const colorOf = (name: string | undefined): string => {
    const found = series.find((s) => s.name === name)
    return ((found?.itemStyle as Obj | undefined)?.color as string | undefined) ?? chrome.ink
  }
  // The color of the chart's own line, which a forecast of an unsplit chart continues.
  const ownColor = ((series[0]?.itemStyle as Obj | undefined)?.color as string | undefined) ?? chrome.ink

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

  // Forecasts (#67): a dashed line of estimates from the last real point, in the series' color, inside a shaded interval band.
  // The band is two stacked line series: an invisible one at the lower edge and one as wide as the interval, which carries the
  // fill. Neither has a name (so neither is in the legend) and both stay out of tooltips; the dashed line carries the numbers.
  const forecastNames: string[] = []
  bands.forEach((band, i) => {
    const name = forecastName(band.c)
    forecastNames.push(name)
    const color = band.c !== undefined ? colorOf(band.c) : ownColor
    const { anchor, points } = band
    const stack = `forecast-band-${i}`
    const edge = { type: 'line', name: '', stack, stackStrategy: 'all', silent: true, symbol: 'none', tooltip: { trigger: 'item' }, z: 2 }
    series.push({ ...edge, data: [[anchor.x, anchor.y], ...points.map((p) => [p.x, p.lo])], lineStyle: { opacity: 0 } })
    series.push({
      ...edge,
      data: [[anchor.x, 0], ...points.map((p) => [p.x, p.hi - p.lo])],
      lineStyle: { opacity: 0 },
      areaStyle: { color, opacity: ctx.dark ? 0.24 : 0.16 }
    })
    series.push({
      type: 'line',
      name,
      // The anchor is the last real point; the rest carry their interval for the tooltip.
      data: [[anchor.x, anchor.y], ...points.map((p) => [p.x, p.y, p.lo, p.hi])],
      symbol: 'circle',
      symbolSize: 5,
      z: 5,
      lineStyle: { width: 2, type: 'dashed', color },
      itemStyle: { color, borderColor: chrome.surface, borderWidth: 1 },
      emphasis: { focus: 'none' },
      tooltip: {
        trigger: 'item',
        formatter: (p: unknown) => {
          const d = (p as { data: number[] }).data
          if (d.length < 4) return `${periodLabel(d[0])}: ${full(d[1])} (last actual)`
          return `<b>${escapeHtml(name)}</b><br/>${periodLabel(d[0])}: ${full(d[1])}<br/>${Math.round(band.level * 100)}% interval: ${full(d[2])} to ${full(d[3])}`
        }
      }
    })
  })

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
  if (trendNames.length > 0 || forecastNames.length > 0) {
    // The trend and forecast lines (and the trend's R²) are named in the legend, which a chart with one series does not
    // otherwise show.
    const old = opt.legend as Obj | undefined
    const names = series.map((s) => s.name).filter((n): n is string => typeof n === 'string' && n !== '')
    opt.legend = old && old.show !== false ? { ...old, data: names } : { ...(base(spec, ctx, 2).legend as Obj), left: 'auto', right: 16, data: names }
    const grid = (opt.grid ?? {}) as Obj
    opt.grid = { ...grid, top: Math.max(typeof grid.top === 'number' ? grid.top : 0, 36) }
  }
  if (note !== '') {
    // Printed in the chart itself so it travels with the picture: the PNG save and the dashboard's PNG / HTML / PDF exports.
    const lines = note.split('\n').length
    const grid = (opt.grid ?? {}) as Obj
    opt.grid = { ...grid, bottom: Math.max(typeof grid.bottom === 'number' ? grid.bottom : 0, 8 + 15 * lines) }
    opt.graphic = [
      ...(Array.isArray(opt.graphic) ? (opt.graphic as Obj[]) : []),
      { type: 'text', right: 12, bottom: 4, silent: true, z: 100, style: { text: note, fill: chrome.muted, fontSize: 11, lineHeight: 15, textAlign: 'right', textVerticalAlign: 'bottom' } }
    ]
  }
  return opt as EChartsOption
}
