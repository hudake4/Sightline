// Building blocks for ECharts options: the shared look (fonts, tooltip, legend, axes), series grouping and small
// helpers. Used by chartOption.ts for the legacy chart types and by the per-chart modules in lib/charts/.
import type { EChartsOption } from 'echarts'
import type { ChartRow, ChartSpec, ColumnKind } from '../../../shared/types.ts'
import { codeText } from '../../../shared/codes.ts'
import { compact, full } from './format.ts'
import { CHROME, DEFAULT_APPEARANCE, resolveColors, type ChartColors } from './theme.ts'

export interface ChartContext {
  dark: boolean
  /** The user's chart palette, already resolved for the light or dark surface. Absent means the default palette. */
  colors?: ChartColors
  xKind?: ColumnKind
  /** X is a numeric code the server already turned into its labels, in code order: a category axis, not a number line. */
  xCoded?: boolean
  /** Dictionary of the color field when it is a code; its labels name the series and set their order. */
  colorLabels?: string[]
  /** Dictionaries for axes that show code numbers (scatter X, and Y when it is a code): ticks and tooltips name the value. */
  xAxisLabels?: string[]
  yAxisLabels?: string[]
}

export interface Group {
  name: string
  rows: ChartRow[]
  color: string
}

/** The series and heatmap colors to draw with: the user's palette, or the default one when the context carries none. */
export const colorsOf = (ctx: ChartContext): ChartColors => ctx.colors ?? resolveColors(DEFAULT_APPEARANCE, ctx.dark ? 'dark' : 'light')

/** A value as shown on an axis or tooltip: the dictionary's label for a code, else the number. */
export const shown = (v: unknown, labels?: string[]): string => {
  if (typeof v !== 'number') return String(v)
  return (labels && codeText(v, labels)) || full(v)
}

/** Rows split into series by their `c` value, each with a stable palette color. */
export function groups(rows: ChartRow[], ctx: ChartContext, order?: string[]): Group[] {
  const palette = colorsOf(ctx).categorical
  const chrome = CHROME[ctx.dark ? 'dark' : 'light']
  const map = new Map<string, ChartRow[]>()
  for (const r of rows) {
    const k = r.c ?? ''
    const list = map.get(k)
    if (list) list.push(r)
    else map.set(k, [r])
  }
  // Alphabetical (or dictionary order for a code) so a series keeps its color when filters change; "Other" is always muted and last.
  const rank = (n: string): number => {
    const i = order ? order.indexOf(n) : -1
    return i < 0 ? (order?.length ?? 0) : i
  }
  const names = [...map.keys()].filter((n) => n !== 'Other').sort((a, b) => rank(a) - rank(b) || a.localeCompare(b))
  if (map.has('Other')) names.push('Other')
  return names.map((name, i) => ({
    name,
    rows: map.get(name) ?? [],
    color: name === 'Other' ? chrome.other : palette[i % palette.length]
  }))
}

/** Options every chart starts from: animation, font, palette, legend (for 2+ series), grid and tooltip styling. */
export function base(_spec: ChartSpec, ctx: ChartContext, seriesCount: number): EChartsOption {
  const c = CHROME[ctx.dark ? 'dark' : 'light']
  return {
    animationDuration: 250,
    textStyle: { fontFamily: 'system-ui, -apple-system, "Segoe UI", sans-serif', color: c.ink2 },
    color: colorsOf(ctx).categorical,
    legend: seriesCount >= 2 ? { top: 0, type: 'scroll', icon: 'roundRect', itemWidth: 10, itemHeight: 10, textStyle: { color: c.ink2 } } : { show: false },
    grid: { left: 8, right: 16, top: seriesCount >= 2 ? 36 : 16, bottom: 8, containLabel: true },
    tooltip: {
      confine: true,
      backgroundColor: c.surface,
      borderColor: c.axis,
      textStyle: { color: c.ink, fontSize: 12 },
      valueFormatter: (v) => shown(v, ctx.yAxisLabels)
    }
  }
}

/** Tick text: whole numbers on a code axis are the dictionary's labels. */
export const tick = (labels?: string[]) => (v: number): string => (labels && Number.isInteger(v) && labels[v - 1]) || compact(v)

export function valueAxis(ctx: ChartContext, name?: string, labels?: string[]): Record<string, unknown> {
  const c = CHROME[ctx.dark ? 'dark' : 'light']
  return {
    type: 'value',
    name,
    ...(labels ? { minInterval: 1 } : {}),
    nameTextStyle: { color: c.muted, align: 'left' },
    axisLabel: { color: c.muted, formatter: tick(labels) },
    splitLine: { lineStyle: { color: c.grid } },
    axisLine: { show: false },
    axisTick: { show: false }
  }
}

export function categoryAxis(ctx: ChartContext, data: string[], inverse = false): Record<string, unknown> {
  const c = CHROME[ctx.dark ? 'dark' : 'light']
  return {
    type: 'category',
    data,
    inverse,
    axisLabel: { color: c.muted, width: 120, overflow: 'truncate', hideOverlap: true },
    axisLine: { lineStyle: { color: c.axis } },
    axisTick: { show: false }
  }
}

export function crossAxis(ctx: ChartContext, kind: ColumnKind | undefined, name?: string, labels?: string[]): Record<string, unknown> {
  const c = CHROME[ctx.dark ? 'dark' : 'light']
  const type = kind === 'temporal' ? 'time' : 'value'
  return {
    type,
    name,
    ...(labels ? { minInterval: 1 } : {}),
    nameLocation: 'middle',
    nameGap: 28,
    nameTextStyle: { color: c.muted },
    scale: true,
    axisLabel: { color: c.muted, hideOverlap: true, ...(type === 'value' ? { formatter: tick(labels) } : {}) },
    axisLine: { lineStyle: { color: c.axis } },
    axisTick: { show: false },
    splitLine: { show: false }
  }
}

/** Tooltips are HTML, so category names from the data are escaped before they go in. */
export function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c] ?? c)
}

/** Color at a fractional position along a ramp of hex colors, mixing the two neighbours. */
export function rampColor(ramp: string[], pos: number): string {
  const i = Math.min(Math.max(Math.floor(pos), 0), ramp.length - 2)
  const t = Math.min(Math.max(pos - i, 0), 1)
  const rgb = (h: string): number[] => [1, 3, 5].map((k) => parseInt(h.slice(k, k + 2), 16))
  const [a, b] = [rgb(ramp[i]), rgb(ramp[i + 1])]
  return `#${a.map((v, k) => Math.round(v + (b[k] - v) * t).toString(16).padStart(2, '0')).join('')}`
}

/** How many path rows a sized-by-value chart cannot draw (null, non-finite, zero or negative sizes). */
export function countLeftOut(rows: ChartRow[]): number {
  return rows.filter((r) => !!r.path && (r.y === null || !Number.isFinite(r.y) || r.y <= 0)).length
}

/** A small muted note at the bottom-left saying some rows could not be drawn; undefined when none were left out. */
export function leftOutNote(count: number, fill: string): Record<string, unknown> | undefined {
  if (count <= 0) return undefined
  const text = `${count.toLocaleString('en-US')} ${count === 1 ? 'path has' : 'paths have'} a zero or negative value and ${count === 1 ? 'is' : 'are'} not drawn, so totals here exclude ${count === 1 ? 'it' : 'them'}.`
  return { type: 'text', left: 8, bottom: 2, silent: true, style: { text, fill, fontSize: 11 } }
}

/** A centred line of muted text in place of a chart (e.g. a chart type that is not built yet). */
export function messageOption(ctx: ChartContext, text: string): EChartsOption {
  const c = CHROME[ctx.dark ? 'dark' : 'light']
  return { graphic: { type: 'text', left: 'center', top: 'middle', silent: true, style: { text, fill: c.muted, fontSize: 13 } } }
}
