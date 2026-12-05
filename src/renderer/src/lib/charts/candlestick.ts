// Candlestick renderer. Rows: { x: 'YYYY-MM-DD' bin start, v: [open, high, low, close] } in date order (see
// src/main/charts/candlestick.ts). ECharts 'candlestick' series; ECharts expects [open, close, low, high] per item.
import type { EChartsOption } from 'echarts'
import type { ChartResult, ChartSpec, TimeBin } from '../../../../shared/types.ts'
import { wellFields } from '../../../../shared/charts/wells.ts'
import { base, categoryAxis, escapeHtml, valueAxis } from '../chartKit.ts'
import { full } from '../format.ts'
import { CATEGORICAL, CHROME } from '../theme.ts'
import type { ChartRenderer, ResultTableData } from './types.ts'

/** The first day of a bin as people name it: '2024', '2024 Q2', '2024-05', or the date itself for weeks and days. */
export function binLabel(x: string, bin: TimeBin): string {
  const [y, m] = x.split('-')
  switch (bin) {
    case 'year':
      return y
    case 'quarter':
      return `${y} Q${Math.floor((Number(m) - 1) / 3) + 1}`
    case 'month':
      return `${y}-${m}`
    default:
      return x
  }
}

type Candle = { o: number; h: number; l: number; c: number }

/** A row's four values when all are present (a candle needs a body and wicks), else null. */
function candle(v: (number | null)[] | undefined): Candle | null {
  if (!v || v.length < 4) return null
  const [o, h, l, c] = v
  return o === null || h === null || l === null || c === null ? null : { o, h, l, c }
}

const signed = (n: number): string => `${n > 0 ? '+' : ''}${full(n)}`

function option(spec: ChartSpec, res: ChartResult, ctx: Parameters<ChartRenderer['option']>[2]): EChartsOption {
  const opt = base(spec, ctx, 1)
  const chrome = CHROME[ctx.dark ? 'dark' : 'light']
  const palette = CATEGORICAL[ctx.dark ? 'dark' : 'light']
  const [up, down] = [palette[0], palette[1]]
  const bin = spec.timeBin
  const rows = res.rows
  const dates = rows.map((r) => String(r.x))
  const zoom = rows.length > 80
  // Past 250 candles they get too thin to read, so open on the latest 200; the slider reaches the rest.
  const start = rows.length > 250 ? 100 - (200 / rows.length) * 100 : 0
  const names = ['open', 'high', 'low', 'close'].map((id) => wellFields(spec, id)[0] ?? id)

  return {
    ...opt,
    animation: rows.length <= 200,
    grid: { ...(opt.grid as object), top: 16, bottom: zoom ? 44 : 8 },
    tooltip: {
      ...opt.tooltip,
      trigger: 'axis',
      axisPointer: { type: 'cross', lineStyle: { color: chrome.axis }, crossStyle: { color: chrome.axis } },
      formatter: (params: unknown) => {
        const p = (Array.isArray(params) ? params[0] : params) as { dataIndex: number } | undefined
        const row = p ? rows[p.dataIndex] : undefined
        if (!row) return ''
        const when = bin === 'week' ? `Week of ${row.x}` : binLabel(String(row.x), bin)
        const k = candle(row.v)
        if (!k) return `<b>${escapeHtml(when)}</b><br/>Incomplete: some of ${names.map(escapeHtml).join(', ')} are missing`
        const change = k.c - k.o
        const pct = k.o !== 0 ? ` (${signed((change / Math.abs(k.o)) * 100)}%)` : ''
        const line = (label: string, v: number): string => `${escapeHtml(label)}: ${full(v)}`
        return [`<b>${escapeHtml(when)}</b>`, line(names[0], k.o), line(names[1], k.h), line(names[2], k.l), line(names[3], k.c), `Change: ${signed(change)}${pct}`].join('<br/>')
      }
    },
    xAxis: { ...categoryAxis(ctx, dates), boundaryGap: true, axisLabel: { color: chrome.muted, hideOverlap: true, formatter: (v: string) => binLabel(v, bin) } },
    yAxis: { ...valueAxis(ctx), scale: true },
    dataZoom: zoom
      ? [
          { type: 'inside', start, end: 100 },
          {
            type: 'slider',
            height: 18,
            bottom: 8,
            start,
            end: 100,
            borderColor: chrome.grid,
            fillerColor: ctx.dark ? 'rgba(57,135,229,0.18)' : 'rgba(42,120,214,0.14)',
            handleStyle: { color: chrome.axis, borderColor: chrome.axis },
            moveHandleStyle: { color: chrome.axis },
            textStyle: { color: chrome.muted },
            dataBackground: { lineStyle: { color: chrome.axis }, areaStyle: { color: chrome.grid } },
            selectedDataBackground: { lineStyle: { color: chrome.muted }, areaStyle: { color: chrome.axis } }
          }
        ]
      : undefined,
    series: [
      {
        type: 'candlestick',
        name: 'OHLC',
        // ECharts order is [open, close, low, high]; a candle with a missing value is left as a gap.
        data: rows.map((r) => {
          const k = candle(r.v)
          return k ? [k.o, k.c, k.l, k.h] : '-'
        }),
        // Blue closed above its open, orange below: distinguishable without relying on red versus green.
        itemStyle: { color: up, color0: down, borderColor: up, borderColor0: down, borderWidth: 1 }
      }
    ]
  } as EChartsOption
}

function table(spec: ChartSpec, res: ChartResult): ResultTableData {
  const names = ['open', 'high', 'low', 'close'].map((id, i) => wellFields(spec, id)[0] ?? ['Open', 'High', 'Low', 'Close'][i])
  return {
    columns: [{ label: spec.x ?? 'Date' }, ...names.map((label) => ({ label, numeric: true })), { label: 'Change', numeric: true }],
    rows: res.rows.map((r) => {
      const [o, h, l, c] = r.v ?? []
      return [r.x === null ? null : binLabel(String(r.x), spec.timeBin), o ?? null, h ?? null, l ?? null, c ?? null, o === null || o === undefined || c === null || c === undefined ? null : c - o]
    })
  }
}

export const renderer: ChartRenderer = { option, table }
