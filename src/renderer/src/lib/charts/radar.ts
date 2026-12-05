// Radar renderer. Rows: { x: category | 'All', v: [spoke1, ...] } (see src/main/charts/radar.ts).
// Measures differ in scale (dollars next to days next to percentages), so each spoke gets its own axis range from zero
// to a rounded-up maximum over the polygons; the range is printed under the spoke's name.
import type { EChartsOption } from 'echarts'
import { wellFields } from '../../../../shared/charts/wells.ts'
import type { ChartResult, ChartSpec } from '../../../../shared/types.ts'
import { base, escapeHtml, messageOption, type ChartContext } from '../chartKit.ts'
import { AGG_LABEL, compact, full } from '../format.ts'
import { CATEGORICAL, CHROME } from '../theme.ts'
import type { ChartRenderer, ResultTableData } from './types.ts'

/** The smallest "round" number (1, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10 x 10^k) at or above `v`; 0 for anything not positive. */
export function niceCeil(v: number): number {
  if (!(v > 0) || !Number.isFinite(v)) return 0
  const exp = 10 ** Math.floor(Math.log10(v))
  const f = v / exp
  const step = [1, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10].find((s) => f <= s + 1e-9) ?? 10
  return step * exp
}

export interface Spoke {
  name: string
  min: number
  max: number
}

/**
 * One axis range per spoke: from zero (or the rounded-down minimum when values go negative) to the rounded-up maximum
 * over the polygons. An all-zero or all-null spoke gets 0 to 1 so it still draws.
 */
export function spokeRanges(names: string[], rows: { v?: (number | null)[] }[]): Spoke[] {
  return names.map((name, i) => {
    const vals = rows.map((r) => r.v?.[i]).filter((v): v is number => typeof v === 'number' && Number.isFinite(v))
    const hi = niceCeil(Math.max(0, ...vals))
    const lo = 0 - niceCeil(-Math.min(0, ...vals))
    return { name, min: lo, max: hi > lo ? hi : lo + 1 }
  })
}

/** Rich-text markup treats braces and bars as control characters, and long names push the plot around. */
const spokeName = (s: string): string => {
  const t = s.replace(/[{}|]/g, ' ')
  return t.length > 18 ? `${t.slice(0, 17)}…` : t
}

const range = (s: Spoke): string => `${s.min < 0 ? compact(s.min) : '0'} – ${compact(s.max)}`

function option(spec: ChartSpec, res: ChartResult, ctx: ChartContext): EChartsOption {
  const c = CHROME[ctx.dark ? 'dark' : 'light']
  const palette = CATEGORICAL[ctx.dark ? 'dark' : 'light']
  const rows = res.rows
  const names = wellFields(spec, 'measures')
  // ChartView can draw a new chart type with the previous type's result for one frame; a radar without spokes would throw.
  if (rows.length === 0 || names.length < 3 || rows.some((r) => !r.v)) return messageOption(ctx, rows.length === 0 ? 'No data' : '')
  const spokes = spokeRanges(names, rows)
  const byName = new Map(spokes.map((s) => [s.name, s]))
  const many = rows.length > 3
  const o = base(spec, ctx, rows.length)
  return {
    ...o,
    tooltip: {
      ...(o.tooltip as object),
      trigger: 'item',
      formatter: (p: unknown): string => {
        const item = p as { dataIndex: number; name: string; color: string }
        const row = rows[item.dataIndex]
        if (!row) return ''
        const lines = spokes.map((s, i) => {
          const v = row.v?.[i]
          return `<div style="display:flex;justify-content:space-between;gap:16px"><span>${escapeHtml(s.name)}</span><b>${typeof v === 'number' ? full(v) : '–'}</b></div>`
        })
        return `<div style="margin-bottom:4px"><span style="display:inline-block;width:8px;height:8px;border-radius:50%;background:${item.color};margin-right:6px"></span><b>${escapeHtml(item.name)}</b></div>${lines.join('')}`
      }
    },
    legend: rows.length >= 2 ? { ...(o.legend as object), data: rows.map((r) => String(r.x)) } : { show: false },
    radar: {
      shape: 'polygon',
      // Room above for the legend and the top spoke's name, which would collide in a small chart.
      center: ['50%', rows.length >= 2 ? '58%' : '54%'],
      radius: rows.length >= 2 ? '54%' : '60%',
      splitNumber: 4,
      indicator: spokes.map((s) => ({ name: s.name, min: s.min, max: s.max })),
      axisName: {
        formatter: (name?: string): string => {
          const s = byName.get(String(name))
          return s ? `{n|${spokeName(s.name)}}\n{r|${range(s)}}` : String(name ?? '')
        },
        rich: {
          n: { color: c.ink2, fontSize: 12, fontWeight: 500, lineHeight: 16, align: 'center' },
          r: { color: c.muted, fontSize: 10.5, lineHeight: 14, align: 'center' }
        }
      },
      axisLine: { lineStyle: { color: c.axis } },
      splitLine: { lineStyle: { color: c.grid } },
      splitArea: { show: false }
    },
    series: [
      {
        type: 'radar',
        symbol: 'circle',
        symbolSize: 5,
        emphasis: { lineStyle: { width: 3 } },
        data: rows.map((r, i) => {
          const color = palette[i % palette.length]
          return {
            name: String(r.x),
            // A polygon needs a number on every spoke; a missing value sits at the start of its axis (the tooltip and table say '–').
            value: spokes.map((s, k) => {
              const v = r.v?.[k]
              return typeof v === 'number' && Number.isFinite(v) ? v : s.min
            }),
            itemStyle: { color },
            lineStyle: { color, width: 2 },
            areaStyle: { color, opacity: many ? 0.06 : 0.16 }
          }
        })
      }
    ]
  } as EChartsOption
}

function table(spec: ChartSpec, res: ChartResult): ResultTableData {
  const measures = wellFields(spec, 'measures')
  const label = (m: string): string => (spec.agg === 'count' ? `Count of ${m}` : `${AGG_LABEL[spec.agg]} of ${m}`)
  return {
    columns: [{ label: spec.x ?? 'Rows' }, ...measures.map((m) => ({ label: label(m), numeric: true }))],
    rows: res.rows.map((r) => [r.x, ...measures.map((_, i) => r.v?.[i] ?? null)])
  }
}

export const renderer: ChartRenderer = {
  option,
  pick: (click, _res, spec) => (spec.x && click.componentType === 'series' && click.name ? { x: click.name } : null),
  table
}
