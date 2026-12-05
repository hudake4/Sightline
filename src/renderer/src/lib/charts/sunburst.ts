// Sunburst renderer. Rows are leaves `{ path: [ring1, ring2, ...], y }` (see src/main/charts/sunburst.ts); this builds the
// tree, sums the parents and draws ECharts' 'sunburst' series.
import type { EChartsOption } from 'echarts'
import type { ChartRow } from '../../../../shared/types.ts'
import { colorsOf, countLeftOut, escapeHtml, leftOutNote, messageOption, rampColor } from '../chartKit.ts'
import { full, measureLabel, percent } from '../format.ts'
import { CHROME } from '../theme.ts'
import type { ChartRenderer } from './types.ts'

export interface SunNode {
  name: string
  value: number
  children?: SunNode[]
}

/** A path value as shown: an empty string would otherwise be a nameless slice. */
export const ringName = (v: string): string => (v === '' ? '(blank)' : v)

/**
 * Leaf rows into a forest, parents summing their children. Rows without a positive finite value (a slice cannot be
 * negative or empty) are left out. Each level is largest first, with a folded 'Other' last.
 */
export function buildTree(rows: ChartRow[]): SunNode[] {
  interface Raw {
    name: string
    own: number
    kids: Map<string, Raw>
  }
  const root: Raw = { name: '', own: 0, kids: new Map() }
  for (const r of rows) {
    if (!r.path || r.path.length === 0 || r.y === null || !Number.isFinite(r.y) || r.y <= 0) continue
    let node = root
    for (const part of r.path) {
      const name = ringName(part)
      let next = node.kids.get(name)
      if (!next) node.kids.set(name, (next = { name, own: 0, kids: new Map() }))
      node = next
    }
    node.own += r.y
  }
  const order = (a: SunNode, b: SunNode): number => Number(a.name === 'Other') - Number(b.name === 'Other') || b.value - a.value || a.name.localeCompare(b.name)
  const finish = (n: Raw): SunNode => {
    const kids = [...n.kids.values()].map(finish).sort(order)
    const out: SunNode = { name: n.name, value: n.own + kids.reduce((s, k) => s + k.value, 0) }
    if (kids.length > 0) out.children = kids
    return out
  }
  return [...root.kids.values()].map(finish).sort(order)
}

/** Black or white, whichever reads better on a hex fill. */
export function textOn(fill: string): string {
  const [r, g, b] = [1, 3, 5].map((k) => parseInt(fill.slice(k, k + 2), 16) / 255).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4))
  return 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.32 ? '#0b0b0b' : '#ffffff'
}

interface Styled {
  name: string
  value: number
  itemStyle: { color: string }
  label: { color: string }
  children?: Styled[]
}

export const renderer: ChartRenderer = {
  option(spec, res, ctx) {
    const tree = buildTree(res.rows)
    if (tree.length === 0) return messageOption(ctx, 'No positive values to draw. A sunburst needs sizes above zero.')
    const mode = ctx.dark ? 'dark' : 'light'
    const chrome = CHROME[mode]
    const palette = colorsOf(ctx).categorical
    const total = tree.reduce((s, n) => s + n.value, 0)
    const rings = Math.max(...res.rows.map((r) => r.path?.length ?? 0), 1)

    // The first ring takes the palette; deeper rings fade the same hue toward the surface so a slice reads as part of its parent.
    const style = (n: SunNode, depth: number, hue: string): Styled => {
      const muted = n.name === 'Other' && res.truncated
      const base = muted ? chrome.other : hue
      const color = depth === 0 ? base : rampColor([base, chrome.surface], Math.min(0.14 * depth, 0.5))
      return {
        name: n.name,
        value: n.value,
        itemStyle: { color },
        label: { color: textOn(color) },
        children: n.children?.map((k) => style(k, depth + 1, hue))
      }
    }
    const data = tree.map((n, i) => style(n, 0, palette[i % palette.length]))

    const unit = measureLabel(spec)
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
          const { value, treePathInfo } = p as { value: number; treePathInfo?: { name: string }[] }
          const path = (treePathInfo ?? []).map((n) => n.name).filter((n) => n !== '')
          const trail = path.map((n) => escapeHtml(n)).join(' › ')
          return `${trail}<br/><b>${full(value)}</b> ${escapeHtml(unit)} · ${percent(value / total, 1)} of total`
        }
      },
      series: [
        {
          type: 'sunburst',
          data,
          radius: [0, '90%'],
          center: ['50%', '52%'],
          sort: undefined,
          nodeClick: 'rootToNode',
          itemStyle: { borderColor: chrome.surface, borderWidth: 1.5, borderRadius: 3 },
          label: { rotate: 'radial', minAngle: 8, fontSize: 11, overflow: 'truncate' },
          emphasis: { focus: 'ancestor' },
          // The innermost ring is a wide disc, so its names read better upright; outer rings are narrow bands.
          levels: [{}, { label: { rotate: rings > 2 ? 'radial' : 0, minAngle: 6 } }]
        }
      ]
    } as EChartsOption
  }
}
