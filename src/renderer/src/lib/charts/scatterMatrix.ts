// Scatter-matrix renderer. Rows: { v: [m1, ...], c? } sampled (see src/main/charts/scatterMatrix.ts). An N x N grid:
// the diagonal holds each measure's distribution, the lower triangle a scatter plot per pair and the upper triangle
// the pair's correlation, so every pair appears once as a plot and once as a number, and N(N-1)/2 plots stay legible.
// ECharts draws it as N(N+1)/2 grids with one pair of axes each, placed by percentage so it scales with the card.
import type { EChartsOption } from 'echarts'
import type { ChartResult, ChartRow, ChartSpec } from '../../../../shared/types.ts'
import { wellFields } from '../../../../shared/charts/wells.ts'
import { base, escapeHtml, groups } from '../chartKit.ts'
import { compact, full } from '../format.ts'
import { CATEGORICAL, CHROME } from '../theme.ts'
import type { ChartRenderer } from './types.ts'

/** Pearson correlation of two columns over the rows where both are finite; null when fewer than 3 rows or no spread. */
export function pearson(rows: ChartRow[], a: number, b: number): number | null {
  let n = 0
  let sx = 0
  let sy = 0
  for (const r of rows) {
    const x = r.v?.[a]
    const y = r.v?.[b]
    if (typeof x !== 'number' || typeof y !== 'number' || !Number.isFinite(x) || !Number.isFinite(y)) continue
    n++
    sx += x
    sy += y
  }
  if (n < 3) return null
  const mx = sx / n
  const my = sy / n
  let sxy = 0
  let sxx = 0
  let syy = 0
  for (const r of rows) {
    const x = r.v?.[a]
    const y = r.v?.[b]
    if (typeof x !== 'number' || typeof y !== 'number' || !Number.isFinite(x) || !Number.isFinite(y)) continue
    sxy += (x - mx) * (y - my)
    sxx += (x - mx) ** 2
    syy += (y - my) ** 2
  }
  if (sxx === 0 || syy === 0) return null
  return Math.max(-1, Math.min(1, sxy / Math.sqrt(sxx * syy)))
}

/** Axis extent of one measure with a little room at each end; a constant column still gets a range. */
export function extent(rows: ChartRow[], k: number): { min: number; max: number } {
  let min = Infinity
  let max = -Infinity
  for (const r of rows) {
    const v = r.v?.[k]
    if (typeof v !== 'number' || !Number.isFinite(v)) continue
    if (v < min) min = v
    if (v > max) max = v
  }
  if (min > max) return { min: 0, max: 1 }
  if (min === max) {
    const pad = Math.abs(min) * 0.1 || 1
    return { min: min - pad, max: max + pad }
  }
  const pad = (max - min) * 0.05
  return { min: min - pad, max: max + pad }
}

/** Outline of a histogram as [x, count] points (a closed step polyline), plus its tallest bar. */
export function histogram(rows: ChartRow[], k: number, lo: number, hi: number, bins: number): { points: [number, number][]; top: number } {
  const counts = new Array<number>(bins).fill(0)
  for (const r of rows) {
    const v = r.v?.[k]
    if (typeof v !== 'number' || !Number.isFinite(v)) continue
    counts[Math.min(bins - 1, Math.max(0, Math.floor(((v - lo) / (hi - lo)) * bins)))]++
  }
  const w = (hi - lo) / bins
  const points: [number, number][] = [[lo, 0]]
  counts.forEach((c, i) => points.push([lo + i * w, c], [lo + (i + 1) * w, c]))
  points.push([hi, 0])
  return { points, top: Math.max(0, ...counts) }
}

const short = (s: string, max: number): string => (s.length > max ? `${s.slice(0, Math.max(1, max - 1))}…` : s)

function option(spec: ChartSpec, res: ChartResult, ctx: Parameters<ChartRenderer['option']>[2]): EChartsOption {
  const chrome = CHROME[ctx.dark ? 'dark' : 'light']
  const palette = CATEGORICAL[ctx.dark ? 'dark' : 'light']
  const names = wellFields(spec, 'measures')
  const n = names.length
  const rows = res.rows.filter((r) => r.v && r.v.length === n)
  const gs = groups(rows, ctx.dark, ctx.colorLabels)
  const opt = base(spec, ctx, gs.length)
  if (n < 2 || rows.length === 0) return { ...opt, animation: false }

  // Cells are laid out in percent so the matrix scales with its card; the outer margins leave room for tick labels.
  const L = 9
  const R = 2
  const T = gs.length >= 2 ? 9 : 3
  const B = 8
  const gap = 1
  const cw = (100 - L - R) / n
  const ch = (100 - T - B) / n
  const cell = (i: number, j: number): { left: number; top: number; width: number; height: number } => ({
    left: L + j * cw + gap / 2,
    top: T + i * ch + gap / 2,
    width: cw - gap,
    height: ch - gap
  })
  const pct = (v: number): string => `${v.toFixed(2)}%`
  const ext = names.map((_, k) => extent(rows, k))
  const bins = n <= 3 ? 14 : 10
  const nameChars = n <= 3 ? 26 : n <= 4 ? 18 : 12
  const dot = n <= 3 ? 4 : n <= 4 ? 3.5 : n <= 5 ? 3 : 2.5

  const grid: Record<string, unknown>[] = []
  const xAxis: Record<string, unknown>[] = []
  const yAxis: Record<string, unknown>[] = []
  const series: Record<string, unknown>[] = []
  const graphic: Record<string, unknown>[] = []

  // ECharts rounds each axis to tidy ticks from the data (the same way for a measure wherever it appears). A constant
  // measure has no extent to round, so it is given one.
  const constant = names.map((_, k) => ext[k].min < ext[k].max && rows.every((r) => r.v?.[k] === rows[0].v?.[k]))
  const axisFor = (k: number, show: boolean, gridIndex: number): Record<string, unknown> => ({
    type: 'value',
    gridIndex,
    scale: true,
    ...(constant[k] ? { min: ext[k].min, max: ext[k].max } : {}),
    splitNumber: 3,
    axisLine: { show: false },
    axisTick: { show: false },
    axisLabel: { show, color: chrome.muted, fontSize: n >= 5 ? 9 : 10, hideOverlap: true, showMinLabel: false, showMaxLabel: false, formatter: (v: number) => compact(v) },
    splitLine: { lineStyle: { color: chrome.grid } }
  })

  for (let i = 0; i < n; i++) {
    for (let j = 0; j <= i; j++) {
      const c = cell(i, j)
      const g = grid.length
      grid.push({ left: pct(c.left), top: pct(c.top), width: pct(c.width), height: pct(c.height), show: true, borderColor: chrome.grid, backgroundColor: 'transparent' })
      if (i === j) {
        // Distribution of the measure over the sample.
        const h = histogram(rows, i, ext[i].min, ext[i].max, bins)
        xAxis.push(axisFor(i, i === n - 1, g))
        yAxis.push({ type: 'value', gridIndex: g, min: 0, max: Math.max(1, h.top * 1.7), show: false })
        series.push({
          type: 'line',
          xAxisIndex: g,
          yAxisIndex: g,
          silent: true,
          symbol: 'none',
          data: h.points,
          lineStyle: { width: 1, color: chrome.muted },
          areaStyle: { color: chrome.muted, opacity: 0.3 }
        })
        graphic.push({
          type: 'text',
          silent: true,
          left: pct(c.left + 0.8),
          top: pct(c.top + 0.8),
          style: { text: short(names[i], nameChars), fill: chrome.ink, fontSize: 12, fontWeight: 600, verticalAlign: 'top' }
        })
      } else {
        // Lower triangle: row i's measure on Y against column j's on X.
        xAxis.push(axisFor(j, i === n - 1, g))
        yAxis.push(axisFor(i, j === 0, g))
        const xn = names[j]
        const yn = names[i]
        for (const grp of gs) {
          series.push({
            type: 'scatter',
            name: grp.name || 'Rows',
            xAxisIndex: g,
            yAxisIndex: g,
            data: grp.rows.map((r) => [r.v?.[j] ?? null, r.v?.[i] ?? null]),
            symbolSize: dot,
            itemStyle: { color: grp.color, opacity: 0.55 },
            emphasis: { itemStyle: { opacity: 1, borderColor: chrome.ink, borderWidth: 1 } },
            tooltip: {
              trigger: 'item',
              formatter: (p: unknown) => {
                const { value } = p as { value: number[] }
                const head = gs.length > 1 ? `<b>${escapeHtml(grp.name)}</b><br/>` : ''
                return `${head}${escapeHtml(xn)}: ${full(value[0])}<br/>${escapeHtml(yn)}: ${full(value[1])}`
              }
            }
          })
        }
      }
    }
    // Upper triangle: no plot, the correlation of the pair instead (the mirror image of the plot below the diagonal).
    // It is the label of a single invisible point in the middle of an empty cell, which ECharts centres for us.
    for (let j = i + 1; j < n; j++) {
      const c = cell(i, j)
      const r = pearson(rows, i, j)
      const g = grid.length
      grid.push({ left: pct(c.left), top: pct(c.top), width: pct(c.width), height: pct(c.height), show: false })
      xAxis.push({ type: 'value', gridIndex: g, min: -1, max: 1, show: false })
      yAxis.push({ type: 'value', gridIndex: g, min: -1, max: 1, show: false })
      // Cells of a big matrix are too small to also name the pair; its row and column are named on the diagonal.
      const labelled = n <= 4
      const size = r === null ? 13 : Math.round((n >= 5 ? 11 : 12) + Math.abs(r) * (n >= 5 ? 6 : 10)) // stronger correlations read larger
      series.push({
        type: 'scatter',
        xAxisIndex: g,
        yAxisIndex: g,
        silent: true,
        symbolSize: 0,
        data: [[0, 0]],
        tooltip: { show: false },
        label: {
          show: true,
          position: 'inside',
          lineHeight: size + 3,
          formatter: `{r|${r === null ? '–' : r.toFixed(2)}}${labelled ? `\n{n|${short(names[i], nameChars)} · ${short(names[j], nameChars)}}` : ''}`,
          rich: {
            r: { color: r === null ? chrome.muted : r >= 0 ? palette[0] : palette[1], fontSize: size, fontWeight: 600, align: 'center' },
            n: { color: chrome.muted, fontSize: 10, align: 'center', lineHeight: 14 }
          }
        }
      })
    }
  }

  return {
    ...opt,
    animation: false,
    legend: gs.length >= 2 ? { ...(opt.legend as object), data: gs.map((g) => g.name || 'Rows'), itemStyle: { opacity: 1 } } : opt.legend,
    grid,
    xAxis,
    yAxis,
    series,
    graphic,
    tooltip: { ...opt.tooltip, trigger: 'item' }
  } as EChartsOption
}

export const renderer: ChartRenderer = { option }
