import type { EChartsOption } from 'echarts'
import type { ChartResult, ChartRow, ChartSpec, ColumnKind } from '../../../shared/types'
import { compact, full, measureLabel } from './format'
import { CHROME, type ChartColors } from './theme'

export interface ChartContext {
  dark: boolean
  /** The palette in use, already resolved for the light or dark surface. */
  colors: ChartColors
  xKind?: ColumnKind
}

interface Group {
  name: string
  rows: ChartRow[]
  color: string
}

const ADDITIVE = new Set(['sum', 'count', 'countd'])

function groups(rows: ChartRow[], ctx: ChartContext): Group[] {
  const palette = ctx.colors.categorical
  const chrome = CHROME[ctx.dark ? 'dark' : 'light']
  const map = new Map<string, ChartRow[]>()
  for (const r of rows) {
    const k = r.c ?? ''
    const list = map.get(k)
    if (list) list.push(r)
    else map.set(k, [r])
  }
  // Alphabetical so a series keeps its color when filters change; "Other" is always muted and last.
  const names = [...map.keys()].filter((n) => n !== 'Other').sort((a, b) => a.localeCompare(b))
  if (map.has('Other')) names.push('Other')
  return names.map((name, i) => ({
    name,
    rows: map.get(name) ?? [],
    color: name === 'Other' ? chrome.other : palette[i % palette.length]
  }))
}

function base(spec: ChartSpec, ctx: ChartContext, seriesCount: number): EChartsOption {
  const c = CHROME[ctx.dark ? 'dark' : 'light']
  return {
    animationDuration: 250,
    textStyle: { fontFamily: 'system-ui, -apple-system, "Segoe UI", sans-serif', color: c.ink2 },
    color: ctx.colors.categorical,
    legend: seriesCount >= 2 ? { top: 0, type: 'scroll', icon: 'roundRect', itemWidth: 10, itemHeight: 10, textStyle: { color: c.ink2 } } : { show: false },
    grid: { left: 8, right: 16, top: seriesCount >= 2 ? 36 : 16, bottom: 8, containLabel: true },
    tooltip: {
      confine: true,
      backgroundColor: c.surface,
      borderColor: c.axis,
      textStyle: { color: c.ink, fontSize: 12 },
      valueFormatter: (v) => (typeof v === 'number' ? full(v) : String(v))
    }
  }
}

function valueAxis(ctx: ChartContext, name?: string): Record<string, unknown> {
  const c = CHROME[ctx.dark ? 'dark' : 'light']
  return {
    type: 'value',
    name,
    nameTextStyle: { color: c.muted, align: 'left' },
    axisLabel: { color: c.muted, formatter: (v: number) => compact(v) },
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

function crossAxis(ctx: ChartContext, kind: ColumnKind | undefined, name?: string): Record<string, unknown> {
  const c = CHROME[ctx.dark ? 'dark' : 'light']
  const type = kind === 'temporal' ? 'time' : 'value'
  return {
    type,
    name,
    nameLocation: 'middle',
    nameGap: 28,
    nameTextStyle: { color: c.muted },
    scale: true,
    axisLabel: { color: c.muted, hideOverlap: true, ...(type === 'value' ? { formatter: (v: number) => compact(v) } : {}) },
    axisLine: { lineStyle: { color: c.axis } },
    axisTick: { show: false },
    splitLine: { show: false }
  }
}

export function buildOption(spec: ChartSpec, res: ChartResult, ctx: ChartContext): EChartsOption {
  const chrome = CHROME[ctx.dark ? 'dark' : 'light']
  const gs = groups(res.rows, ctx)
  const yName = measureLabel(spec)
  const opt = base(spec, ctx, gs.length)
  const ordered = ctx.xKind === 'numeric' || ctx.xKind === 'temporal' || !spec.x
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
        [horizontal ? 'xAxis' : 'yAxis']: valueAxis(ctx),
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
      const numericAxis = ctx.xKind === 'numeric' || ctx.xKind === 'temporal'
      const cats = [...new Set(res.rows.map((r) => key(r.x)))]
      const points = res.rows.length / Math.max(gs.length, 1)
      return {
        ...opt,
        tooltip: { ...opt.tooltip, trigger: 'axis', axisPointer: { type: 'line', lineStyle: { color: chrome.axis } } },
        xAxis: numericAxis ? crossAxis(ctx, ctx.xKind) : categoryAxis(ctx, cats),
        yAxis: valueAxis(ctx),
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
        grid: { ...(opt.grid as object), bottom: 28 },
        tooltip: {
          ...opt.tooltip,
          trigger: 'item',
          formatter: (p: unknown) => {
            const { value, seriesName } = p as { value: number[]; seriesName: string }
            const head = gs.length > 1 ? `<b>${seriesName}</b><br/>` : ''
            return `${head}${spec.x}: ${full(value[0])}<br/>${spec.y}: ${full(value[1])}`
          }
        },
        xAxis: { ...crossAxis(ctx, 'numeric', spec.x), splitLine: { lineStyle: { color: chrome.grid } } },
        yAxis: { ...valueAxis(ctx, spec.y), scale: true },
        series: gs.map((g) => ({
          type: 'scatter' as const,
          name: g.name || spec.y || '',
          data: g.rows.map((r) => [r.x, r.y]),
          symbolSize: 7,
          itemStyle: { color: g.color, opacity: 0.65, borderColor: chrome.surface, borderWidth: 0.5 },
          large: true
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
      const palette = ctx.colors.categorical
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
          inRange: { color: ctx.colors.sequential }
        },
        series: [{
          type: 'heatmap',
          name: yName,
          data: res.rows.map((r) => [xs.indexOf(key(r.x)), ys.indexOf(key(r.c)), r.y ?? 0]),
          itemStyle: { borderColor: chrome.surface, borderWidth: 2, borderRadius: 3 }
        }]
      }
    }
  }
}
