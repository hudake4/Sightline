// Parallel-coordinates renderer. Rows: { v: [axis1, ...], c? } sampled (see src/main/charts/parallel.ts). ECharts
// 'parallel' component + one 'parallel' series per color group. Drag along an axis to brush a range of lines.
import type { EChartsOption } from 'echarts'
import type { ChartResult, ChartSpec } from '../../../../shared/types.ts'
import { wellFields } from '../../../../shared/charts/wells.ts'
import { base, escapeHtml, groups } from '../chartKit.ts'
import { compact, full } from '../format.ts'
import { CHROME } from '../theme.ts'
import type { ChartRenderer } from './types.ts'

/** The value range of one axis, widened when every row has the same value so the axis still has a scale. */
export function axisRange(values: (number | null | undefined)[]): { min: number; max: number } | null {
  let min = Infinity
  let max = -Infinity
  for (const v of values) {
    if (typeof v !== 'number' || !Number.isFinite(v)) continue
    if (v < min) min = v
    if (v > max) max = v
  }
  if (min > max) return null
  if (min === max) {
    const pad = Math.abs(min) * 0.1 || 1
    return { min: min - pad, max: max + pad }
  }
  return { min, max }
}

function option(spec: ChartSpec, res: ChartResult, ctx: Parameters<ChartRenderer['option']>[2]): EChartsOption {
  const chrome = CHROME[ctx.dark ? 'dark' : 'light']
  const names = wellFields(spec, 'measures')
  const rows = res.rows.filter((r) => r.v && r.v.length === names.length)
  const gs = groups(rows, ctx.dark, ctx.colorLabels)
  const opt = base(spec, ctx, gs.length)
  const many = rows.length > 800
  const nameWidth = Math.min(140, Math.max(56, Math.floor(760 / Math.max(1, names.length))))

  return {
    ...opt,
    animation: false,
    tooltip: {
      ...opt.tooltip,
      trigger: 'item',
      formatter: (p: unknown) => {
        const { value, seriesName } = p as { value: (number | null)[]; seriesName: string }
        const head = gs.length > 1 ? `<b>${escapeHtml(seriesName)}</b><br/>` : ''
        return head + names.map((n, i) => `${escapeHtml(n)}: ${full(value[i])}`).join('<br/>')
      }
    },
    // Brushing is on by default (drag along an axis); the selection keeps its lines and fades the rest. Room at the
    // sides is for the outermost axes' tick labels.
    parallel: {
      left: 56,
      right: 64,
      top: gs.length >= 2 ? 84 : 56,
      bottom: 28,
      parallelAxisDefault: {
        type: 'value',
        nameLocation: 'end',
        nameGap: 14,
        nameTruncate: { maxWidth: nameWidth, ellipsis: '…' },
        nameTextStyle: { color: chrome.ink, fontWeight: 600 },
        realtime: false,
        axisLine: { lineStyle: { color: chrome.axis, width: 1.5 } },
        axisTick: { show: false },
        axisLabel: { color: chrome.muted, formatter: (v: number) => compact(v) },
        areaSelectStyle: { width: 14, borderWidth: 1, borderColor: chrome.muted, color: ctx.dark ? 'rgba(255,255,255,0.18)' : 'rgba(0,0,0,0.12)' }
      }
    },
    // Let ECharts round each axis to a tidy extent; only a constant axis needs an explicit one.
    parallelAxis: names.map((name, dim) => {
      const range = axisRange(rows.map((r) => r.v?.[dim]))
      const constant = rows.length > 0 && range !== null && rows.every((r) => r.v?.[dim] === rows[0].v?.[dim])
      return { dim, name, ...(constant ? range : {}) }
    }),
    series: gs.map((g) => ({
      type: 'parallel' as const,
      name: g.name || 'Rows',
      data: g.rows.map((r) => r.v as number[]),
      smooth: false,
      lineStyle: { width: 1, color: g.color, opacity: many ? 0.16 : gs.length > 1 ? 0.3 : 0.35 },
      inactiveOpacity: 0.03,
      activeOpacity: 0.9,
      emphasis: { lineStyle: { width: 2.5, opacity: 1 } }
    }))
  } as EChartsOption
}

export const renderer: ChartRenderer = { option }
