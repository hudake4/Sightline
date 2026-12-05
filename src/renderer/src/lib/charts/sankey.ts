// Sankey renderer. Rows are whole paths `{ path: [step1, step2, ...], y }` (see src/main/charts/sankey.ts); each adjacent
// pair of path values is a link, and links between the same two nodes add up. ECharts' 'sankey' series draws it.
import type { EChartsOption } from 'echarts'
import type { ChartRow } from '../../../../shared/types.ts'
import { colorsOf, countLeftOut, escapeHtml, leftOutNote, messageOption } from '../chartKit.ts'
import { full, measureLabel, percent } from '../format.ts'
import { CHROME } from '../theme.ts'
import type { ChartRenderer } from './types.ts'

export interface FlowNode {
  /** Unique across steps: the same value in two steps is two nodes. */
  id: string
  step: number
  text: string
  /** Flow through the node (the larger of what comes in and what goes out). */
  value: number
}

export interface FlowLink {
  source: string
  target: string
  value: number
}

const SEP = '\u0001'
/** A path value as shown: an empty string would otherwise be a nameless node. */
export const stepName = (v: string): string => (v === '' ? '(blank)' : v)

/**
 * Paths into nodes (one per step and value) and links (one per adjacent pair), summing widths. Rows without a positive
 * finite value are left out. `total` is the flow leaving the first step.
 */
export function buildFlow(rows: ChartRow[]): { nodes: FlowNode[]; links: FlowLink[]; total: number; steps: number } {
  const links = new Map<string, FlowLink>()
  const into = new Map<string, number>()
  const out = new Map<string, number>()
  const nodes = new Map<string, FlowNode>()
  let steps = 0
  for (const r of rows) {
    if (!r.path || r.path.length < 2 || r.y === null || !Number.isFinite(r.y) || r.y <= 0) continue
    steps = Math.max(steps, r.path.length)
    const ids = r.path.map((p, i) => `${i}${SEP}${stepName(p)}`)
    ids.forEach((id, i) => {
      if (!nodes.has(id)) nodes.set(id, { id, step: i, text: stepName(r.path![i]), value: 0 })
    })
    for (let i = 0; i + 1 < ids.length; i++) {
      const key = `${ids[i]}${SEP}${SEP}${ids[i + 1]}`
      const link = links.get(key)
      if (link) link.value += r.y
      else links.set(key, { source: ids[i], target: ids[i + 1], value: r.y })
      out.set(ids[i], (out.get(ids[i]) ?? 0) + r.y)
      into.set(ids[i + 1], (into.get(ids[i + 1]) ?? 0) + r.y)
    }
  }
  for (const n of nodes.values()) n.value = Math.max(out.get(n.id) ?? 0, into.get(n.id) ?? 0)
  const total = [...nodes.values()].filter((n) => n.step === 0).reduce((s, n) => s + n.value, 0)
  return { nodes: [...nodes.values()], links: [...links.values()], total, steps }
}

export const renderer: ChartRenderer = {
  option(spec, res, ctx) {
    const { nodes, links, total, steps } = buildFlow(res.rows)
    if (links.length === 0) return messageOption(ctx, 'No positive values to draw. A Sankey needs flows above zero.')
    const mode = ctx.dark ? 'dark' : 'light'
    const chrome = CHROME[mode]
    const palette = colorsOf(ctx).categorical
    const unit = measureLabel(spec)
    const text = new Map(nodes.map((n) => [n.id, n.text]))

    // Within each step the biggest node takes the first palette color; a folded 'Other' is muted.
    const color = new Map<string, string>()
    for (let s = 0; s < steps; s++) {
      nodes
        .filter((n) => n.step === s)
        .sort((a, b) => Number(a.text === 'Other') - Number(b.text === 'Other') || b.value - a.value)
        .forEach((n, i) => color.set(n.id, n.text === 'Other' && res.truncated ? chrome.other : palette[i % palette.length]))
    }

    return {
      graphic: leftOutNote(countLeftOut(res.rows), chrome.muted),
      animationDuration: 250,
      textStyle: { fontFamily: 'system-ui, -apple-system, "Segoe UI", sans-serif', color: chrome.ink2 },
      tooltip: {
        confine: true,
        trigger: 'item',
        backgroundColor: chrome.surface,
        borderColor: chrome.axis,
        textStyle: { color: chrome.ink, fontSize: 12 },
        formatter: (p: unknown) => {
          const { dataType, data, value } = p as { dataType: string; data: { id?: string; source?: string; target?: string }; value: number }
          const share = total > 0 ? ` · ${percent(value / total, 1)} of total` : ''
          if (dataType === 'edge') {
            const from = escapeHtml(text.get(data.source ?? '') ?? '')
            const to = escapeHtml(text.get(data.target ?? '') ?? '')
            return `${from} → ${to}<br/><b>${full(value)}</b> ${escapeHtml(unit)}${share}`
          }
          return `${escapeHtml(text.get(data.id ?? '') ?? '')}<br/><b>${full(value)}</b> ${escapeHtml(unit)}${share}`
        }
      },
      series: [
        {
          type: 'sankey',
          left: 8,
          right: 110,
          top: 12,
          bottom: 12,
          nodeWidth: 14,
          nodeGap: 8,
          draggable: false,
          layoutIterations: 32,
          emphasis: { focus: 'adjacency' },
          lineStyle: { color: 'gradient', opacity: ctx.dark ? 0.5 : 0.4, curveness: 0.5 },
          label: { color: chrome.ink2, fontSize: 11, width: 100, overflow: 'truncate', formatter: (p: unknown) => (p as { data: { text: string } }).data.text },
          data: nodes.map((n) => ({
            name: n.id,
            id: n.id,
            text: n.text,
            depth: n.step,
            itemStyle: { color: color.get(n.id), borderColor: chrome.surface, borderWidth: 1 }
          })),
          links
        }
      ]
    } as EChartsOption
  }
}
