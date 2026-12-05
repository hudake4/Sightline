// KPI renderer. Result: stats.value, stats.prior, and rows { x: date | 'All', y } (see src/main/charts/kpi.ts).
//
// The tile is drawn with ECharts graphic text (label, big number, change against the prior period) and a line series
// for the sparkline. Text cannot scale with its container, so the option carries `media` entries: one layout per
// width x height bucket of the chart, each with font sizes and positions worked out to fit that bucket (see `layout`).
import type { EChartsOption } from 'echarts'
import { effectiveBin, kpiTitle, previousBin } from '../../../../shared/charts/kpi.ts'
import type { ChartResult, ChartSpec, TimeBin } from '../../../../shared/types.ts'
import { colorsOf, base, escapeHtml, type ChartContext } from '../chartKit.ts'
import { compact, full } from '../format.ts'
import { CHROME } from '../theme.ts'
import type { ChartRenderer, ResultTableData } from './types.ts'

const FONT = 'system-ui, -apple-system, "Segoe UI", sans-serif'
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

/** Text colors for a change: darker / lighter than the series hues, which are too pale to read as small text. */
const DELTA = {
  light: { up: '#0b7a55', down: '#c0332f', flat: '#6b6a65' },
  dark: { up: '#4fd1a1', down: '#f28c8a', flat: '#a8a7a0' }
}

/** A bin start such as '2024-03-01' as people say it for that bin size. */
export function periodText(start: string | number | null, bin: TimeBin): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(start))
  if (!m) return String(start ?? '')
  const [y, mo, d] = [m[1], Number(m[2]), Number(m[3])]
  switch (effectiveBin(bin)) {
    case 'year':
      return y
    case 'quarter':
      return `Q${Math.floor((mo - 1) / 3) + 1} ${y}`
    case 'month':
      return `${MONTHS[mo - 1]} ${y}`
    case 'week':
      return `Week of ${MONTHS[mo - 1]} ${d}, ${y}`
    default:
      return `${MONTHS[mo - 1]} ${d}, ${y}`
  }
}

/** The headline number: whole numbers with separators while they fit, abbreviated (2.3M) from 100,000. */
export function headline(v: number | null): string {
  if (v === null) return '–'
  const a = Math.abs(v)
  if (a >= 100_000) return compact(v)
  if (a >= 1000) return new Intl.NumberFormat('en-US', { maximumFractionDigits: 0 }).format(v)
  return full(v)
}

export interface Change {
  dir: 'up' | 'down' | 'flat'
  /** Signed percent text ('+12.3%'), null when the prior value is zero (a percentage of zero is undefined). */
  percent: string | null
  /** Signed difference in the measure's own units. */
  absolute: string
}

/** The change from `prior` to `value`; null without both numbers. Never divides by zero. */
export function change(value: number | null, prior: number | null): Change | null {
  if (value === null || prior === null) return null
  const diff = value - prior
  const sign = (n: number): string => (n > 0 ? '+' : n < 0 ? '−' : '')
  const absolute = `${sign(diff)}${headline(Math.abs(diff))}`
  if (diff === 0) return { dir: 'flat', percent: '0%', absolute: '0' }
  if (prior === 0) return { dir: diff > 0 ? 'up' : 'down', percent: null, absolute }
  const pct = (diff / Math.abs(prior)) * 100
  const a = Math.abs(pct)
  // A change that rounds to zero is "flat" (arrow and color included), not a green 0.0%.
  if (a < 0.05) return { dir: 'flat', percent: '0%', absolute }
  const body = a >= 1000 ? compact(a) : a >= 10 ? a.toFixed(0) : a.toFixed(1)
  return { dir: diff > 0 ? 'up' : 'down', percent: `${sign(diff)}${body}%`, absolute }
}

const ARROW = { up: '▲', down: '▼', flat: '▬' }

/** Everything the layout needs to know about the tile's content. */
interface Model {
  label: string
  value: string
  /** Change text pieces; null when there is nothing to compare. */
  delta: { arrow: string; text: string; dir: Change['dir'] } | null
  vsShort: string
  vsLong: string
  spark: { x: string[]; y: (number | null)[]; labels: string[] } | null
  dark: boolean
  /** First palette color: the sparkline's line and fill. */
  accent: string
}

function model(spec: ChartSpec, res: ChartResult, ctx: ChartContext): Model {
  const dated = !!spec.x && res.rows.length > 0 && res.rows.every((r) => r.x !== 'All')
  const value = res.stats?.value ?? null
  const prior = dated ? (res.stats?.prior ?? null) : null
  const ch = change(value, prior)
  const unit = effectiveBin(spec.timeBin)
  const latest = dated ? res.rows[res.rows.length - 1].x : null
  const vsShort = `vs previous ${unit}`
  return {
    label: `${kpiTitle(spec)}${latest !== null ? ` · ${periodText(latest, spec.timeBin)}` : ''}`,
    value: headline(value),
    delta: ch ? { arrow: ARROW[ch.dir], text: ch.percent ?? ch.absolute, dir: ch.dir } : null,
    vsShort,
    vsLong: prior !== null ? `vs ${headline(prior)} previous ${unit}` : vsShort,
    spark: dated && res.rows.length > 1 ? { x: res.rows.map((r) => String(r.x)), y: res.rows.map((r) => r.y), labels: res.rows.map((r) => periodText(r.x, spec.timeBin)) } : null,
    dark: ctx.dark,
    accent: colorsOf(ctx).categorical[0]
  }
}

interface Layout {
  value: number
  label: number
  delta: number
  showLabel: boolean
  showDelta: boolean
  showVs: boolean
  longVs: boolean
  sparkHeight: number
  /** Top of the text stack in px when there is a sparkline. */
  top: number
}

/** Text width in px of `n` characters at `size` (digits and separators in a UI font average ~0.6 em). */
const textWidth = (n: number, size: number): number => n * size * 0.6

/**
 * Font sizes and the sparkline height for a chart of at least `w` x `h` px: the largest number that fits the width, and
 * whose stack of label, number and change (plus the sparkline) fits the height. Tiny tiles drop the label and change.
 */
function layout(m: Model, w: number, h: number): Layout {
  const pad = h < 100 ? 6 : 12
  const sparkHeight = m.spark && h >= 150 ? Math.min(Math.max(Math.round(h * 0.3), 36), 200) : 0
  const room = h - pad * 2 - (sparkHeight ? sparkHeight + 6 : 0)
  const showLabel = h >= 100
  const showDelta = m.delta !== null && h >= 70
  const widest = Math.max(1, m.value.length)
  const stackOf = (value: number, label: number, delta: number, withLabel: boolean, withDelta: boolean): number =>
    (withLabel ? label * 1.4 + 4 : 0) + value * 1.15 + (withDelta ? delta * 1.4 + 4 : 0)
  // Tall tiles may have a bigger number, label and change than the dashboard-sized ones.
  for (let value = h >= 460 ? 104 : 76; value >= 16; value -= 2) {
    const label = Math.min(16, Math.max(11, Math.round(value * 0.26)))
    const delta = Math.min(20, Math.max(12, Math.round(value * 0.3)))
    const stack = stackOf(value, label, delta, showLabel, showDelta)
    if (stack <= room && textWidth(widest, value) <= w * 0.88) {
      // The "vs ..." wording is dropped (or shortened) when the line would not fit beside the change itself.
      const fits = (vs: string): boolean => textWidth((m.delta?.text.length ?? 0) + 2, delta) + textWidth(vs.length + 2, Math.max(11, delta - 2)) * 0.9 <= w * 0.9
      const showVs = showDelta && fits(m.vsShort)
      // With a sparkline the stack is centred in the space above it; without one it is centred in the tile.
      return { value, label, delta, showLabel, showDelta, showVs, longVs: showVs && fits(m.vsLong), sparkHeight, top: pad + (room - stack) / 2 }
    }
  }
  // Nothing fits with the label and change: the number alone, as large as the tile allows.
  const value = Math.max(12, Math.min(Math.floor(room / 1.15), Math.floor((w * 0.88) / (0.6 * widest))))
  return { value, label: 11, delta: 12, showLabel: false, showDelta: false, showVs: false, longVs: false, sparkHeight, top: pad + Math.max(0, room - value * 1.15) / 2 }
}

/** The part of the option that depends on the size: the graphic text stack and the sparkline's grid and styling. */
function tile(m: Model, l: Layout, w: number): EChartsOption {
  const c = CHROME[m.dark ? 'dark' : 'light']
  const colors = DELTA[m.dark ? 'dark' : 'light']
  const accent = m.accent
  const maxText = Math.max(60, Math.floor(w * 0.92))
  let y = 0
  const labelY = y
  if (l.showLabel) y += l.label * 1.4 + 4
  const valueY = y
  y += l.value * 1.15
  const deltaY = y + (l.showDelta ? 4 : 0)
  const vs = l.longVs ? m.vsLong : m.vsShort
  const deltaText = m.delta
    ? `{d|${m.delta.arrow} ${m.delta.text}}${l.showVs ? `{m|  ${vs}}` : ''}`
    : ''
  const withSpark = l.sparkHeight > 0
  const text = (id: string, style: Record<string, unknown>, shown: boolean, at: number): Record<string, unknown> => ({
    id,
    type: 'text',
    silent: true,
    ignore: !shown,
    x: 0,
    y: at,
    style: { fontFamily: FONT, textAlign: 'center', textVerticalAlign: 'top', overflow: 'truncate', width: maxText, ...style }
  })
  const stack = {
    id: 'kpi',
    type: 'group',
    left: 'center',
    top: withSpark ? Math.round(l.top) : 'middle',
    children: [
      text('kpi-label', { text: m.label, fill: c.ink2, fontSize: l.label, fontWeight: 500 }, l.showLabel, labelY),
      text('kpi-value', { text: m.value, fill: c.ink, fontSize: l.value, fontWeight: 600 }, true, valueY),
      text(
        'kpi-delta',
        {
          text: deltaText,
          rich: {
            d: { fontSize: l.delta, fontWeight: 600, fill: m.delta ? colors[m.delta.dir] : c.muted },
            m: { fontSize: Math.max(11, l.delta - 2), fill: c.muted }
          }
        },
        l.showDelta,
        deltaY
      )
    ]
  }
  return {
    graphic: [stack] as never,
    grid: { left: 14, right: 14, bottom: 10, height: Math.max(l.sparkHeight, 1), show: false, containLabel: false },
    tooltip: { show: withSpark },
    series: [
      {
        id: 'kpi-spark',
        type: 'line',
        silent: !withSpark,
        showSymbol: withSpark,
        lineStyle: { color: accent, width: withSpark ? 2 : 0 },
        areaStyle: { color: `${accent}${m.dark ? '40' : '30'}`, opacity: withSpark ? 1 : 0 }
      }
    ]
  }
}

// Chart sizes the layouts are worked out for. Each bucket is laid out for its smallest size, so the content always fits.
const WIDTHS = [0, 120, 160, 200, 260, 340, 440, 600, 800]
const HEIGHTS = [0, 80, 110, 160, 220, 300, 380, 460, 560, 700, 860]

function option(spec: ChartSpec, res: ChartResult, ctx: ChartContext): EChartsOption {
  const m = model(spec, res, ctx)
  const c = CHROME[ctx.dark ? 'dark' : 'light']
  const accent = colorsOf(ctx).categorical[0]
  const s = m.spark
  const media: { query: Record<string, number>; option: EChartsOption }[] = []
  WIDTHS.forEach((w, wi) => {
    HEIGHTS.forEach((h, hi) => {
      const query: Record<string, number> = { minWidth: w, minHeight: h }
      if (wi < WIDTHS.length - 1) query.maxWidth = WIDTHS[wi + 1] - 1
      if (hi < HEIGHTS.length - 1) query.maxHeight = HEIGHTS[hi + 1] - 1
      const rw = Math.max(w, 90)
      const rh = Math.max(h, 60)
      media.push({ query, option: tile(m, layout(m, rw, rh), rw) })
    })
  })
  const mid = { w: 340, h: 220 }
  const shared = tile(m, layout(m, mid.w, mid.h), mid.w)
  const b = base(spec, ctx, 1)
  return {
    ...b,
    // A tile has nothing to animate, and paper exports must not catch it mid-draw.
    animation: false,
    backgroundColor: 'transparent',
    textStyle: { fontFamily: FONT, color: c.ink2 },
    xAxis: { type: 'category', data: s?.x ?? [], show: false, boundaryGap: false },
    yAxis: { type: 'value', show: false, scale: true },
    graphic: shared.graphic,
    grid: shared.grid,
    tooltip: {
      ...(b.tooltip as object),
      show: s !== null,
      trigger: 'axis',
      axisPointer: { type: 'line', lineStyle: { color: c.axis } },
      formatter: (p: unknown): string => {
        const item = (Array.isArray(p) ? p[0] : p) as { dataIndex: number; value: number | null }
        const when = s?.labels[item.dataIndex] ?? ''
        return `${escapeHtml(when)}<br/><b>${item.value === null || item.value === undefined ? '–' : full(item.value)}</b>`
      }
    },
    series: [
      {
        ...(shared.series as { id: string }[])[0],
        data: s ? s.y : [],
        symbol: 'circle',
        // Only the latest period gets a dot, and nothing changes on hover: the tooltip carries the detail.
        symbolSize: (_v: unknown, p: { dataIndex: number }): number => (s && p.dataIndex === s.y.length - 1 ? 7 : 0),
        itemStyle: { color: accent, borderColor: c.surface, borderWidth: 2 },
        emphasis: { disabled: true }
      }
    ],
    media
  } as EChartsOption
}

function table(spec: ChartSpec, res: ChartResult): ResultTableData {
  const measure = kpiTitle(spec)
  const dated = !!spec.x && res.rows.length > 0 && res.rows.every((r) => r.x !== 'All')
  if (!dated) return { columns: [{ label: 'Rows' }, { label: measure, numeric: true }], rows: res.rows.map((r) => ['All', r.y]) }
  const byStart = new Map(res.rows.map((r) => [String(r.x), r.y]))
  return {
    columns: [{ label: spec.x ?? 'Date' }, { label: measure, numeric: true }, { label: `Change vs previous ${effectiveBin(spec.timeBin)}`, numeric: true }],
    rows: res.rows.map((r) => {
      const before = previousBin(String(r.x), spec.timeBin)
      const ch = change(r.y, before !== null && byStart.has(before) ? (byStart.get(before) ?? null) : null)
      return [periodText(r.x, spec.timeBin), r.y, ch ? (ch.percent ?? ch.absolute) : null]
    })
  }
}

export const renderer: ChartRenderer = { option, table }
