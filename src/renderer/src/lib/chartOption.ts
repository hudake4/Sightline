import type { EChartsOption } from 'echarts'
import type { ChartResult, ChartRow, ChartSpec, ColumnKind } from '../../../shared/types'
import { codeText } from '../../../shared/codes'
import { calendarSlots, dayYear, formatDay } from '../../../shared/calendar'
import { funnelStages, waterfallOrder, waterfallSteps, type StepKind } from './flow'
import { compact, density, full, measureLabel, percent } from './format'
import { CATEGORICAL, CHROME, SEQUENTIAL } from './theme'

export interface ChartContext {
  dark: boolean
  xKind?: ColumnKind
  /** X is a numeric code the server already turned into its labels, in code order: a category axis, not a number line. */
  xCoded?: boolean
  /** Dictionary of the color field when it is a code; its labels name the series and set their order. */
  colorLabels?: string[]
  /** Dictionaries for axes that show code numbers (scatter X, and Y when it is a code): ticks and tooltips name the value. */
  xAxisLabels?: string[]
  yAxisLabels?: string[]
}

interface Group {
  name: string
  rows: ChartRow[]
  color: string
}

const ADDITIVE = new Set(['sum', 'count', 'countd'])

/** A value as shown on an axis or tooltip: the dictionary's label for a code, else the number. */
export const shown = (v: unknown, labels?: string[]): string => {
  if (typeof v !== 'number') return String(v)
  return (labels && codeText(v, labels)) || full(v)
}

function groups(rows: ChartRow[], dark: boolean, order?: string[]): Group[] {
  const palette = CATEGORICAL[dark ? 'dark' : 'light']
  const chrome = CHROME[dark ? 'dark' : 'light']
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

const BUBBLE_MIN = 5
const BUBBLE_MAX = 26
export const BUBBLE_OPACITY = { min: 0.1, max: 1, step: 0.05, initial: 0.5 }

/** Bubble diameter in px: area grows with the size value's position between the smallest and largest. */
function bubbleDiameter(lo: number, hi: number): (s: number | undefined) => number {
  return (s) => (hi > lo && s !== undefined ? BUBBLE_MIN + (BUBBLE_MAX - BUBBLE_MIN) * Math.sqrt((s - lo) / (hi - lo)) : (BUBBLE_MIN + BUBBLE_MAX) / 2)
}

function base(spec: ChartSpec, ctx: ChartContext, seriesCount: number): EChartsOption {
  const c = CHROME[ctx.dark ? 'dark' : 'light']
  return {
    animationDuration: 250,
    textStyle: { fontFamily: 'system-ui, -apple-system, "Segoe UI", sans-serif', color: c.ink2 },
    color: CATEGORICAL[ctx.dark ? 'dark' : 'light'],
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
const tick = (labels?: string[]) => (v: number): string => (labels && Number.isInteger(v) && labels[v - 1]) || compact(v)

function valueAxis(ctx: ChartContext, name?: string, labels?: string[]): Record<string, unknown> {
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

function categoryAxis(ctx: ChartContext, data: string[], inverse = false): Record<string, unknown> {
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

function crossAxis(ctx: ChartContext, kind: ColumnKind | undefined, name?: string, labels?: string[]): Record<string, unknown> {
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
function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c] ?? c)
}

/** Color at a fractional position along a ramp of hex colors, mixing the two neighbours. */
function rampColor(ramp: string[], pos: number): string {
  const i = Math.min(Math.max(Math.floor(pos), 0), ramp.length - 2)
  const t = Math.min(Math.max(pos - i, 0), 1)
  const rgb = (h: string): number[] => [1, 3, 5].map((k) => parseInt(h.slice(k, k + 2), 16))
  const [a, b] = [rgb(ramp[i]), rgb(ramp[i + 1])]
  return `#${a.map((v, k) => Math.round(v + (b[k] - v) * t).toString(16).padStart(2, '0')).join('')}`
}

export function buildOption(spec: ChartSpec, res: ChartResult, ctx: ChartContext): EChartsOption {
  const chrome = CHROME[ctx.dark ? 'dark' : 'light']
  const gs = groups(res.rows, ctx.dark, ctx.colorLabels)
  const yName = measureLabel(spec)
  const opt = base(spec, ctx, gs.length)
  const ordered = ctx.xKind === 'numeric' || ctx.xKind === 'temporal' || !spec.x || !!ctx.xCoded
  const key = (v: unknown): string => String(v ?? '(null)')

  switch (spec.chart) {
    case 'bar': {
      const totals = new Map<string, number>()
      for (const r of res.rows) totals.set(key(r.x), (totals.get(key(r.x)) ?? 0) + (r.y ?? 0))
      let cats = [...totals.keys()]
      if (!ordered) cats.sort((a, b) => (totals.get(b) ?? 0) - (totals.get(a) ?? 0))
      else cats = [...new Set(res.rows.map((r) => key(r.x)))]
      const horizontal = !ordered && cats.length > 7
      const stack = gs.length > 1 && ADDITIVE.has(spec.y ? spec.agg : 'count')
      const radius = stack ? 0 : horizontal ? [0, 4, 4, 0] : [4, 4, 0, 0]
      return {
        ...opt,
        tooltip: { ...opt.tooltip, trigger: 'axis', axisPointer: { type: 'shadow', shadowStyle: { color: `${chrome.grid}88` } } },
        [horizontal ? 'yAxis' : 'xAxis']: categoryAxis(ctx, cats, horizontal),
        [horizontal ? 'xAxis' : 'yAxis']: valueAxis(ctx, undefined, ctx.yAxisLabels),
        series: gs.map((g) => {
          const byX = new Map(g.rows.map((r) => [key(r.x), r.y]))
          return {
            type: 'bar' as const,
            name: g.name || yName,
            stack: stack ? 's' : undefined,
            barMaxWidth: 28,
            data: cats.map((c) => byX.get(c) ?? null),
            itemStyle: { color: g.color, borderRadius: radius, borderColor: chrome.surface, borderWidth: stack ? 2 : 0 },
            emphasis: { focus: 'series' as const }
          }
        })
      }
    }

    case 'line':
    case 'area': {
      const numericAxis = (ctx.xKind === 'numeric' || ctx.xKind === 'temporal') && !ctx.xCoded
      const cats = [...new Set(res.rows.map((r) => key(r.x)))]
      const points = res.rows.length / Math.max(gs.length, 1)
      return {
        ...opt,
        tooltip: { ...opt.tooltip, trigger: 'axis', axisPointer: { type: 'line', lineStyle: { color: chrome.axis } } },
        xAxis: numericAxis ? crossAxis(ctx, ctx.xKind) : categoryAxis(ctx, cats),
        yAxis: valueAxis(ctx, undefined, ctx.yAxisLabels),
        series: gs.map((g) => ({
          type: 'line' as const,
          name: g.name || yName,
          data: numericAxis ? g.rows.map((r) => [r.x, r.y]) : (() => {
            const byX = new Map(g.rows.map((r) => [key(r.x), r.y]))
            return cats.map((c) => byX.get(c) ?? null)
          })(),
          showSymbol: points <= 40,
          symbolSize: 6,
          lineStyle: { width: 2, color: g.color },
          itemStyle: { color: g.color, borderColor: chrome.surface, borderWidth: 2 },
          areaStyle: spec.chart === 'area' ? { color: g.color, opacity: 0.14 } : undefined,
          emphasis: { focus: 'series' as const }
        }))
      }
    }

    case 'scatter':
      return {
        ...opt,
        // The last tick of a labelled axis is centered on the plot's edge, so it needs room to the right.
        grid: { ...(opt.grid as object), bottom: 28, ...(ctx.xAxisLabels ? { right: 48 } : {}) },
        tooltip: {
          ...opt.tooltip,
          trigger: 'item',
          formatter: (p: unknown) => {
            const { value, seriesName } = p as { value: number[]; seriesName: string }
            const head = gs.length > 1 ? `<b>${seriesName}</b><br/>` : ''
            return `${head}${spec.x}: ${shown(value[0], ctx.xAxisLabels)}<br/>${spec.y}: ${shown(value[1], ctx.yAxisLabels)}`
          }
        },
        xAxis: { ...crossAxis(ctx, 'numeric', spec.x, ctx.xAxisLabels), splitLine: { lineStyle: { color: chrome.grid } } },
        yAxis: { ...valueAxis(ctx, spec.y, ctx.yAxisLabels), scale: true },
        series: gs.map((g) => ({
          type: 'scatter' as const,
          name: g.name || spec.y || '',
          data: g.rows.map((r) => [r.x, r.y]),
          symbolSize: 7,
          itemStyle: { color: g.color, opacity: 0.65, borderColor: chrome.surface, borderWidth: 0.5 },
          large: true
        }))
      }

    case 'bubble': {
      let lo = Infinity
      let hi = -Infinity
      for (const r of res.rows) {
        lo = Math.min(lo, r.s ?? lo)
        hi = Math.max(hi, r.s ?? hi)
      }
      const diameter = bubbleDiameter(lo, hi)
      return {
        ...opt,
        // Room above the plot for the Y axis name, which a lone series (no legend) would otherwise clip.
        legend: gs.length >= 2 ? { ...(opt.legend as object), left: 'auto', right: 16 } : opt.legend,
        grid: { ...(opt.grid as object), top: gs.length >= 2 ? 36 : 28, bottom: 28 },
        tooltip: {
          ...opt.tooltip,
          trigger: 'item',
          formatter: (p: unknown) => {
            const { value, seriesName } = p as { value: number[]; seriesName: string }
            const head = gs.length > 1 ? `<b>${seriesName}</b><br/>` : ''
            return `${head}${spec.x}: ${full(value[0])}<br/>${spec.y}: ${full(value[1])}<br/>${spec.size}: ${full(value[2])}`
          }
        },
        xAxis: { ...crossAxis(ctx, 'numeric', spec.x), splitLine: { lineStyle: { color: chrome.grid } } },
        yAxis: { ...valueAxis(ctx, spec.y), scale: true },
        graphic: Number.isFinite(lo)
          ? { type: 'text', right: 16, bottom: 4, silent: true, style: { text: `Size: ${spec.size} (${compact(lo)} – ${compact(hi)})`, fill: chrome.muted, fontSize: 11 } }
          : undefined,
        series: gs.map((g) => ({
          type: 'scatter' as const,
          name: g.name || spec.y || '',
          // Largest first, so small bubbles are drawn on top of big ones instead of hidden under them.
          data: [...g.rows].sort((a, b) => (b.s ?? 0) - (a.s ?? 0)).map((r) => [r.x, r.y, r.s]),
          symbolSize: (v: number[]) => diameter(v[2]),
          itemStyle: { color: g.color, opacity: spec.opacity ?? BUBBLE_OPACITY.initial, borderColor: g.color, borderWidth: 1 },
          emphasis: { focus: 'series' as const, itemStyle: { opacity: Math.min(1, (spec.opacity ?? BUBBLE_OPACITY.initial) + 0.4) } }
        }))
      }
    }

    case 'density':
      return {
        ...opt,
        // The Y axis name sits at the top left, so the legend moves to the right instead of centring over it.
        legend: gs.length >= 2 ? { ...(opt.legend as object), left: 'auto', right: 16 } : opt.legend,
        grid: { ...(opt.grid as object), top: gs.length >= 2 ? 36 : 28, bottom: 28 },
        tooltip: {
          ...opt.tooltip,
          trigger: 'axis',
          axisPointer: { type: 'line', snap: true, lineStyle: { color: chrome.axis } },
          formatter: (ps: unknown) => {
            const list = ps as { value: number[]; seriesName: string; marker: string }[]
            const lines = list.map((p) => `${p.marker}${gs.length > 1 ? `${p.seriesName}: ` : ''}${density(p.value[1])}`)
            return `${spec.x}: ${full(list[0].value[0])}<br/>${lines.join('<br/>')}`
          }
        },
        xAxis: crossAxis(ctx, 'numeric', spec.x),
        yAxis: valueAxis(ctx, 'Density'),
        series: gs.map((g) => ({
          type: 'line' as const,
          name: g.name || spec.x || '',
          data: g.rows.map((r) => [r.x, r.y]),
          showSymbol: false,
          smooth: true,
          lineStyle: { width: 2, color: g.color },
          itemStyle: { color: g.color },
          areaStyle: { color: g.color, opacity: gs.length > 1 ? 0.12 : 0.18 },
          emphasis: { focus: 'series' as const }
        }))
      }

    case 'histogram': {
      const edges = [...new Map(res.rows.map((r) => [r.x as number, r.x2 as number])).entries()].sort((a, b) => a[0] - b[0])
      const labels = edges.map(([x]) => compact(x))
      const stack = gs.length > 1
      return {
        ...opt,
        grid: { ...(opt.grid as object), bottom: 28 },
        tooltip: {
          ...opt.tooltip,
          trigger: 'axis',
          axisPointer: { type: 'shadow', shadowStyle: { color: `${chrome.grid}88` } },
          formatter: (ps: unknown) => {
            const list = ps as { dataIndex: number; seriesName: string; value: number | null; marker: string }[]
            const [lo, hi] = edges[list[0].dataIndex]
            const lines = list.filter((p) => p.value !== null).map((p) => `${p.marker}${gs.length > 1 ? `${p.seriesName}: ` : ''}${full(p.value)}`)
            return `${full(lo)} – ${full(hi)}<br/>${lines.join('<br/>')}`
          }
        },
        xAxis: { ...categoryAxis(ctx, labels), name: spec.x, nameLocation: 'middle', nameGap: 28, nameTextStyle: { color: chrome.muted } },
        yAxis: valueAxis(ctx, 'Rows'),
        series: gs.map((g) => {
          const byX = new Map(g.rows.map((r) => [r.x as number, r.y]))
          return {
            type: 'bar' as const,
            name: g.name || 'Rows',
            stack: stack ? 's' : undefined,
            barCategoryGap: '12%',
            data: edges.map(([x]) => byX.get(x) ?? null),
            itemStyle: { color: g.color, borderRadius: stack ? 0 : [3, 3, 0, 0], borderColor: chrome.surface, borderWidth: stack ? 2 : 0 }
          }
        })
      }
    }

    case 'pie': {
      const sorted = [...res.rows].filter((r) => (r.y ?? 0) > 0).sort((a, b) => (b.y ?? 0) - (a.y ?? 0))
      const palette = CATEGORICAL[ctx.dark ? 'dark' : 'light']
      const top = sorted.slice(0, 7)
      const rest = sorted.slice(7).reduce((s, r) => s + (r.y ?? 0), 0)
      const data = top.map((r, i) => ({ name: key(r.x), value: r.y ?? 0, itemStyle: { color: palette[i] } }))
      if (rest > 0) data.push({ name: 'Other', value: rest, itemStyle: { color: chrome.other } })
      return {
        ...opt,
        legend: { top: 0, type: 'scroll', icon: 'roundRect', itemWidth: 10, itemHeight: 10, textStyle: { color: chrome.ink2 } },
        tooltip: { ...opt.tooltip, trigger: 'item', formatter: (p: unknown) => {
          const { name, value, percent } = p as { name: string; value: number; percent: number }
          return `${name}<br/><b>${full(value)}</b> (${percent.toFixed(1)}%)`
        } },
        series: [{
          type: 'pie',
          name: yName,
          radius: ['48%', '72%'],
          center: ['50%', '56%'],
          data,
          label: { show: false },
          itemStyle: { borderColor: chrome.surface, borderWidth: 2, borderRadius: 3 }
        }]
      }
    }

    case 'waterfall': {
      const palette = CATEGORICAL[ctx.dark ? 'dark' : 'light']
      // Blue / orange stay apart for color-blind readers; the total is neutral. Signed labels back the colors up.
      const style: Record<StepKind, { label: string; color: string }> = {
        increase: { label: 'Increase', color: palette[0] },
        decrease: { label: 'Decrease', color: palette[1] },
        total: { label: 'Total', color: chrome.ink2 }
      }
      const steps = waterfallSteps(waterfallOrder(res.rows, ordered))
      const signed = (n: number): string => (n > 0 ? `+${compact(n)}` : compact(n))
      const part = (kind: StepKind, side: 'pos' | 'neg') => ({
        type: 'bar' as const,
        name: style[kind].label,
        stack: 'w',
        barMaxWidth: 36,
        data: steps.map((s) => (s.kind === kind && s[side] !== 0 ? s[side] : null)),
        itemStyle: { color: style[kind].color }
      })
      return {
        ...opt,
        legend: { top: 0, data: (['increase', 'decrease', 'total'] as StepKind[]).map((k) => style[k].label), icon: 'roundRect', itemWidth: 10, itemHeight: 10, textStyle: { color: chrome.ink2 } },
        grid: { ...(opt.grid as object), top: 36 },
        tooltip: {
          ...opt.tooltip,
          trigger: 'axis',
          axisPointer: { type: 'shadow', shadowStyle: { color: `${chrome.grid}88` } },
          formatter: (ps: unknown) => {
            const s = steps[(ps as { dataIndex: number }[])[0].dataIndex]
            const head = `<b>${escapeHtml(s.name)}</b><br/>`
            if (s.kind === 'total') return `${head}${yName}: <b>${full(s.end)}</b>`
            return `${head}Change: <b>${s.delta > 0 ? '+' : ''}${full(s.delta)}</b><br/>Running total: ${full(s.start)} → ${full(s.end)}`
          }
        },
        // Pinned to the bottom so category names clear bars that run below zero; the zero line is drawn separately.
        xAxis: (() => {
          const axis = categoryAxis(ctx, steps.map((s) => s.name))
          // Every step name should be readable; tilt them rather than let hideOverlap drop every other one.
          const labelStyle = { ...(axis.axisLabel as object), interval: 0, rotate: steps.length > 6 ? 35 : 0, width: 100 }
          return { ...axis, axisLabel: labelStyle, axisLine: { onZero: false, lineStyle: { color: chrome.axis } } }
        })(),
        yAxis: valueAxis(ctx),
        series: [
          { type: 'bar' as const, name: 'base', stack: 'w', silent: true, data: steps.map((s) => s.base), itemStyle: { color: 'transparent' }, emphasis: { disabled: true } },
          part('increase', 'pos'),
          part('increase', 'neg'),
          part('decrease', 'pos'),
          part('decrease', 'neg'),
          part('total', 'pos'),
          part('total', 'neg'),
          // Invisible line that carries the value labels above each bar, and the zero line.
          {
            type: 'line' as const,
            name: 'labels',
            silent: true,
            // Labels hang off the symbols, so keep a zero-size one (symbol: 'none' drops them, and hiding it by opacity hides the label too).
            symbol: 'circle',
            symbolSize: 0,
            lineStyle: { width: 0 },
            data: steps.map((s) => Math.max(s.start, s.end)),
            label: { show: true, position: 'top' as const, color: chrome.ink2, fontSize: 11, formatter: (p: unknown) => {
              const s = steps[(p as { dataIndex: number }).dataIndex]
              return s.kind === 'total' ? compact(s.end) : signed(s.delta)
            } },
            labelLayout: { hideOverlap: true },
            markLine: { silent: true, symbol: 'none', label: { show: false }, lineStyle: { color: chrome.axis, type: 'solid' as const }, data: [{ yAxis: 0 }] }
          }
        ]
      }
    }

    case 'funnel': {
      const stages = funnelStages(res.rows)
      const ramp = SEQUENTIAL[ctx.dark ? 'dark' : 'light']
      // The biggest stage takes the strongest end of the sequential ramp (darkest on light, lightest on dark).
      const shade = (i: number): string => rampColor(ramp, 4 - (2 * i) / Math.max(stages.length - 1, 1))
      const clip = (s: string): string => (s.length > 26 ? `${s.slice(0, 25)}…` : s)
      return {
        ...opt,
        legend: { show: false },
        tooltip: { ...opt.tooltip, trigger: 'item', formatter: (p: unknown) => {
          const i = (p as { dataIndex: number }).dataIndex
          const s = stages[i]
          const step = s.step === null ? '' : `<br/>${percent(s.step, 1)} of ${escapeHtml(stages[i - 1].name)}`
          return `<b>${escapeHtml(s.name)}</b><br/>${yName}: <b>${full(s.value)}</b><br/>${percent(s.ofFirst, 1)} of ${escapeHtml(stages[0].name)}${step}`
        } },
        series: [{
          type: 'funnel',
          name: yName,
          sort: 'descending',
          left: '4%',
          width: '58%',
          top: 8,
          bottom: 8,
          minSize: '6%',
          gap: 2,
          data: stages.map((s, i) => ({ name: s.name, value: s.value, itemStyle: { color: s.name === 'Other' ? chrome.other : shade(i) } })),
          label: {
            show: true,
            position: 'right',
            color: chrome.ink2,
            fontSize: 11,
            formatter: (p: unknown) => {
              const s = stages[(p as { dataIndex: number }).dataIndex]
              return `${clip(s.name)}  ${compact(s.value)} · ${percent(s.ofFirst, s.ofFirst < 0.1 ? 1 : 0)}${s.step === null ? '' : ` (${percent(s.step, 0)} of prev)`}`
            }
          },
          labelLine: { show: true, length: 14, lineStyle: { color: chrome.axis } },
          itemStyle: { borderColor: chrome.surface, borderWidth: 1 }
        }]
      }
    }

    case 'heatmap': {
      const xTotals = new Map<string, number>()
      const yTotals = new Map<string, number>()
      for (const r of res.rows) {
        xTotals.set(key(r.x), (xTotals.get(key(r.x)) ?? 0) + (r.y ?? 0))
        yTotals.set(key(r.c), (yTotals.get(key(r.c)) ?? 0) + (r.y ?? 0))
      }
      const xs = ordered ? [...new Set(res.rows.map((r) => key(r.x)))] : [...xTotals.keys()].sort((a, b) => (xTotals.get(b) ?? 0) - (xTotals.get(a) ?? 0))
      const ys = [...yTotals.keys()].sort((a, b) => (yTotals.get(b) ?? 0) - (yTotals.get(a) ?? 0))
      const values = res.rows.map((r) => r.y ?? 0)
      return {
        ...opt,
        legend: { show: false },
        grid: { left: 8, right: 16, top: 8, bottom: 56, containLabel: true },
        tooltip: { ...opt.tooltip, trigger: 'item', formatter: (p: unknown) => {
          const { value } = p as { value: [number, number, number] }
          return `${xs[value[0]]} × ${ys[value[1]]}<br/><b>${full(value[2])}</b>`
        } },
        xAxis: { ...categoryAxis(ctx, xs), splitArea: { show: false } },
        yAxis: categoryAxis(ctx, ys, true),
        visualMap: {
          min: Math.min(0, ...values),
          max: Math.max(1, ...values),
          orient: 'horizontal',
          left: 'center',
          bottom: 4,
          calculable: false,
          itemWidth: 12,
          itemHeight: 160,
          text: [compact(Math.max(...values, 0)), compact(Math.min(0, ...values))],
          textStyle: { color: chrome.muted },
          inRange: { color: SEQUENTIAL[ctx.dark ? 'dark' : 'light'] }
        },
        series: [{
          type: 'heatmap',
          name: yName,
          data: res.rows.map((r) => [xs.indexOf(key(r.x)), ys.indexOf(key(r.c)), r.y ?? 0]),
          itemStyle: { borderColor: chrome.surface, borderWidth: 2, borderRadius: 3 }
        }]
      }
    }

    case 'calendar': {
      // One calendar per year, stacked, all shaded on the same scale so years can be compared.
      const days = res.rows.filter((r) => r.y !== null && dayYear(r.x) !== null)
      const years = [...new Set(days.map((r) => dayYear(r.x) as number))].sort((a, b) => a - b)
      const slots = calendarSlots(years.length)
      const values = days.map((r) => r.y as number)
      return {
        ...opt,
        legend: { show: false },
        tooltip: { ...opt.tooltip, trigger: 'item', formatter: (p: unknown) => {
          const { value } = p as { value: [string, number] }
          return `${formatDay(value[0])}<br/><b>${full(value[1])}</b>`
        } },
        visualMap: {
          min: Math.min(0, ...values),
          max: Math.max(1, ...values),
          orient: 'horizontal',
          left: 'center',
          bottom: 4,
          calculable: false,
          itemWidth: 12,
          itemHeight: 160,
          text: [compact(Math.max(...values, 0)), compact(Math.min(0, ...values))],
          textStyle: { color: chrome.muted },
          inRange: { color: SEQUENTIAL[ctx.dark ? 'dark' : 'light'] }
        },
        calendar: years.map((year, i) => ({
          range: String(year),
          left: 62,
          right: 16,
          top: `${slots[i].top}%`,
          height: `${slots[i].height}%`,
          cellSize: ['auto', 'auto'],
          orient: 'horizontal',
          itemStyle: { color: chrome.grid, borderColor: chrome.surface, borderWidth: 2 },
          splitLine: { lineStyle: { color: chrome.axis, width: 1 } },
          yearLabel: { show: true, position: 'left', margin: 38, fontSize: 13, color: chrome.ink2, fontWeight: 600 },
          monthLabel: { color: chrome.muted, nameMap: 'en', margin: 6 },
          dayLabel: { color: chrome.muted, firstDay: 0, nameMap: ['', 'Mon', '', 'Wed', '', 'Fri', ''], margin: 8, fontSize: 10 }
        })),
        series: years.map((year, i) => ({
          type: 'heatmap' as const,
          name: yName,
          coordinateSystem: 'calendar',
          calendarIndex: i,
          data: days.filter((r) => dayYear(r.x) === year).map((r) => [r.x, r.y]),
          itemStyle: { borderRadius: 2 }
        }))
      }
    }
  }
}
