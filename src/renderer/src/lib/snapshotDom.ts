// Reads the dashboard page into a `DashboardSnapshot` (shared/dashboardSnapshot.ts) for the PNG and HTML exports. The main
// process calls it through `window.__sightlineSnapshot` while the dashboard is laid out for paper, so what is read is the
// light-theme, page-width layout the PDF is printed from. The result is untrusted on the other side; this only gathers.
import * as echarts from 'echarts'
import type { DashboardSnapshot, SnapshotChart, SnapshotItem, SnapshotNote } from '../../../shared/dashboardSnapshot.ts'
import { CHROME } from './theme'

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))

/** Waits until every chart on the dashboard has finished loading and drawn (or shows why it did not). */
export async function settleCharts(root: HTMLElement, timeoutMs = 20_000): Promise<void> {
  const until = Date.now() + timeoutMs
  const pending = (): boolean =>
    root.querySelector('.chart-loading') !== null ||
    [...root.querySelectorAll('.dash-card')].some((card) => !card.querySelector('.chart-msg') && !card.querySelector('.chart-canvas canvas') && card.querySelector('.chart-canvas'))
  while (pending() && Date.now() < until) await sleep(100)
  // One more frame, so the last draw is on the canvas.
  await sleep(150)
}

const squash = (s: string | null | undefined): string => (s ?? '').replace(/\s+/g, ' ').trim()

function noteOf(p: Element): SnapshotNote {
  const marker = p.querySelector('.marker')
  const markerText = squash(marker?.textContent)
  const copy = p.cloneNode(true) as Element
  copy.querySelector('.marker')?.remove()
  return { ...(markerText ? { marker: markerText } : {}), text: squash(copy.textContent) }
}

/** A card's width as the dashboard shows it: the half / full class, and the number of grid columns it spans (`data-cols`). */
function widthOf(card: HTMLElement): { width: 'half' | 'full'; cols?: number } {
  const cols = Number(card.dataset.cols)
  return { width: card.classList.contains('w-full') ? 'full' : 'half', ...(Number.isInteger(cols) && cols > 0 ? { cols } : {}) }
}

function chartOf(card: HTMLElement): SnapshotChart {
  const wrap = card.querySelector('.chart-wrap')
  const canvas = wrap?.querySelector<HTMLElement>('.chart-canvas') ?? null
  const msg = wrap?.querySelector('.chart-msg')
  let message: string | null = null
  if (msg) {
    const copy = msg.cloneNode(true) as Element
    copy.querySelectorAll('button').forEach((b) => b.remove())
    message = squash(copy.textContent) || null
  }
  let image: string | null = null
  const inst = canvas && !msg ? echarts.getInstanceByDom(canvas) : undefined
  if (inst) image = inst.getDataURL({ type: 'png', pixelRatio: 2, backgroundColor: CHROME.light.surface })
  // A chart dragged to a height has it as its inline height (see ChartView's `height`).
  const dragged = parseInt((wrap as HTMLElement | null)?.style.height ?? '', 10)
  return {
    kind: 'chart',
    title: card.querySelector<HTMLInputElement>('.title-input')?.value ?? '',
    ...widthOf(card),
    height: card.classList.contains('h-tall') ? 'tall' : 'normal',
    ...(Number.isFinite(dragged) ? { px: dragged } : {}),
    notes: [...card.querySelectorAll(':scope > p')].map(noteOf).filter((n) => n.text !== '' || n.marker),
    image,
    message: image ? null : (message ?? (canvas ? 'This chart could not be drawn.' : null)),
    alt: canvas?.getAttribute('aria-label') ?? ''
  }
}

/** The cards in the order they are shown; blank text blocks are hidden on paper and so left out. */
export function collectSnapshot(root: HTMLElement): DashboardSnapshot {
  const items: SnapshotItem[] = []
  for (const el of root.querySelectorAll<HTMLElement>('.dash-grid > .dash-item')) {
    if (getComputedStyle(el).display === 'none') continue
    if (el.classList.contains('text-card')) {
      items.push({
        kind: 'text',
        style: el.classList.contains('heading') ? 'heading' : 'text',
        text: el.querySelector<HTMLInputElement | HTMLTextAreaElement>('.text-input')?.value ?? '',
        ...widthOf(el)
      })
    } else items.push(chartOf(el))
  }
  const filters = squash(root.querySelector('.shared-print')?.textContent)
  return { filters: filters || null, items }
}
