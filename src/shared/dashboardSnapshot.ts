// A dashboard as a static snapshot: the data behind the PNG and HTML exports (issue #53).
//
// The renderer reads what the dashboard shows while it is laid out for paper (light theme, page width, no editing
// controls: the same state the PDF is printed from) and returns it as a plain `DashboardSnapshot`. The main process
// then calls `parseSnapshot`, which accepts only what is listed here (text is cleaned, a picture must be a base64 PNG or
// JPEG data URL), and `buildSnapshotHtml`, which writes one HTML page with its CSS inline, every chart as a `data:` image,
// no script and no link to anything outside the file. Because the page is built from the checked model and every string is
// escaped, nothing a page script sends can add markup, a script or an external reference to the file.
//
// The PNG export is a screenshot of this same HTML, so the two files always show the same thing.
//
// Pure functions only (no DOM, no Electron), so the Node test scripts can import this file.

export type SnapshotWidth = 'half' | 'full'
export type SnapshotHeight = 'normal' | 'tall'

/** The dashboard grid has this many columns; a card spans `MIN_COLS` to `GRID_COLS` of them (half is 6, full is 12). */
export const GRID_COLS = 12
export const MIN_COLS = 3

/** A line under a card's title: which filters apply to it. `marker` is the small label in front ("Dashboard"). */
export interface SnapshotNote {
  marker?: string
  text: string
}

export interface SnapshotChart {
  kind: 'chart'
  title: string
  width: SnapshotWidth
  /** How many of the grid's 12 columns the card spans; absent for the old half or full width (`width`). */
  cols?: number
  height: SnapshotHeight
  /** The height in px the user dragged the chart to; it replaces `height`'s preset. Whole pixels within `CHART_PX`. */
  px?: number
  notes: SnapshotNote[]
  /** The drawn chart as a `data:image/png;base64,...` URL, or null when nothing was drawn (see `message`). */
  image: string | null
  /** What the card says instead of a chart ("No rows match the current filters."). */
  message: string | null
  /** What a screen reader gets for the picture. */
  alt: string
}

export interface SnapshotText {
  kind: 'text'
  style: 'heading' | 'text'
  text: string
  width: SnapshotWidth
  cols?: number
}

export type SnapshotItem = SnapshotChart | SnapshotText

export interface DashboardSnapshot {
  /** "Dashboard filters: region is West" (the line the PDF prints), or null when no dashboard filter is active. */
  filters: string | null
  items: SnapshotItem[]
}

/** Width of the dashboard on paper: 273 mm (A4 landscape less the margins) at 96 dpi, as in styles.css (`.dashboard.paper`). */
export const PAPER_WIDTH_PX = Math.round((273 / 25.4) * 96)
/** The range a dragged chart height can have (the dashboard's own limits, `CARD_PX` in the renderer's dashLayout.ts). */
export const CHART_PX = { min: 200, max: 900 }
/** Space around the dashboard in the file and in the PNG. */
export const FRAME_PX = 16

const MAX_ITEMS = 500
const MAX_IMAGE_CHARS = 40_000_000
const MAX_TOTAL_IMAGE_CHARS = 240_000_000
const IMAGE_URL = /^data:image\/(?:png|jpeg);base64,[A-Za-z0-9+/]+={0,2}$/

// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g

/** Plain text of at most `max` characters: no control characters, line ends as \n. */
function clean(value: unknown, max: number): string {
  return typeof value === 'string' ? value.replace(/\r\n?/g, '\n').replace(CONTROL, '').slice(0, max) : ''
}

const record = (v: unknown): Record<string, unknown> => (v !== null && typeof v === 'object' ? (v as Record<string, unknown>) : {})

/**
 * Checks and tidies a snapshot that came out of the page. Anything unexpected is dropped or replaced, never passed on;
 * `notes` says what the user should know (a chart whose picture could not be used).
 */
export function parseSnapshot(input: unknown): { snapshot: DashboardSnapshot; notes: string[] } {
  const src = record(input)
  if (!Array.isArray(src.items)) throw new Error('There is nothing on the dashboard to export')
  if (src.items.length === 0) throw new Error('The dashboard is empty')
  if (src.items.length > MAX_ITEMS) throw new Error(`The dashboard has more than ${MAX_ITEMS} cards`)
  const notes: string[] = []
  let imageChars = 0
  let lost = 0
  const items: SnapshotItem[] = []
  for (const raw of src.items) {
    const it = record(raw)
    // A column count (3 to 12) is the width when there is one; `width` is what older callers send.
    const cols = typeof it.cols === 'number' && Number.isInteger(it.cols) && it.cols >= MIN_COLS && it.cols <= GRID_COLS ? it.cols : undefined
    const width: SnapshotWidth = cols !== undefined ? (cols >= GRID_COLS ? 'full' : 'half') : it.width === 'full' ? 'full' : 'half'
    if (it.kind === 'text') {
      const text = clean(it.text, 20_000)
      if (text.trim() === '') continue
      items.push({ kind: 'text', style: it.style === 'heading' ? 'heading' : 'text', text, width, ...(cols !== undefined ? { cols } : {}) })
      continue
    }
    if (it.kind !== 'chart') continue
    let image: string | null = null
    let unusable = false
    if (typeof it.image === 'string' && it.image !== '') {
      if (it.image.length <= MAX_IMAGE_CHARS && imageChars + it.image.length <= MAX_TOTAL_IMAGE_CHARS && IMAGE_URL.test(it.image)) {
        image = it.image
        imageChars += it.image.length
      } else {
        unusable = true
        lost++
      }
    }
    const message = clean(it.message, 400).trim() || null
    const noteList = (Array.isArray(it.notes) ? it.notes : []).slice(0, 20).map((n) => {
      const o = record(n)
      const marker = clean(o.marker, 60).trim()
      return { ...(marker ? { marker } : {}), text: clean(o.text, 2_000).trim() }
    })
    const px = typeof it.px === 'number' && Number.isFinite(it.px) ? Math.min(CHART_PX.max, Math.max(CHART_PX.min, Math.round(it.px))) : undefined
    items.push({
      kind: 'chart',
      title: clean(it.title, 500),
      width,
      ...(cols !== undefined ? { cols } : {}),
      height: it.height === 'tall' ? 'tall' : 'normal',
      ...(px !== undefined ? { px } : {}),
      notes: noteList.filter((n) => n.text !== '' || n.marker),
      image,
      message: image ? null : (message ?? (unusable ? 'This chart could not be included.' : null)),
      alt: clean(it.alt, 600).trim()
    })
  }
  if (lost > 0) notes.push(`${lost} chart${lost === 1 ? '' : 's'} could not be included as a picture.`)
  const filters = clean(src.filters, 5_000).trim()
  return { snapshot: { filters: filters || null, items }, notes }
}

const ESCAPES: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }

/** Text for use inside an element or a double- or single-quoted attribute. */
export const escapeHtml = (s: string): string => s.replace(/[&<>"']/g, (c) => ESCAPES[c])

/**
 * The page's styles. The values are those of the paper layout in styles.css (`.dashboard.paper`, `.chart-card`, `.text-card`,
 * `.dash-grid`); they are written out here because the file has to stand on its own.
 */
const CSS = `
*{box-sizing:border-box}
html{background:#f9f9f7}
body{margin:0;padding:${FRAME_PX}px;background:#f9f9f7;color:#0b0b0b;font:14px/1.45 system-ui,-apple-system,'Segoe UI',sans-serif}
h1,h2,h3,p{margin:0}
.sr-only{position:absolute;width:1px;height:1px;margin:-1px;padding:0;overflow:hidden;clip:rect(0,0,0,0);white-space:nowrap;border:0}
.dashboard{width:273mm;max-width:100%;margin:0 auto;display:flex;flex-direction:column;gap:14px}
.filters{font-size:12px}
.grid{display:grid;grid-template-columns:repeat(${GRID_COLS},minmax(0,1fr));gap:14px}
.item{position:relative;min-width:0;grid-column:span var(--cols,${GRID_COLS / 2})}
.card{background:#fcfcfb;border:1px solid #e1e0d9;border-radius:12px;padding:14px 16px 10px;display:flex;flex-direction:column;gap:10px}
.card header{display:flex;align-items:center;gap:8px;flex-wrap:wrap}
.card h3{flex:1;min-width:0;padding:3px 6px;font-size:15px;font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.note{font-size:12px;color:#898781}
.marker{display:inline-block;background:#e6f0fc;color:#52514e;border-radius:10px;padding:0 7px;font-size:11px;font-weight:600}
.chart{position:relative;flex:1;min-height:320px}
.h-tall .chart{min-height:520px}
.chart img{position:absolute;inset:0;width:100%;height:100%;display:block}
.chart .msg{position:absolute;inset:0;display:grid;place-items:center;text-align:center;padding:24px;color:#52514e}
.text{display:flex;flex-direction:column;gap:6px}
.text h2{font-size:22px;font-weight:650;letter-spacing:-0.01em;line-height:1.45;overflow-wrap:anywhere}
.text p{white-space:pre-wrap;line-height:1.5;min-height:3em;overflow-wrap:anywhere}
@media screen and (max-width:700px){.grid{grid-template-columns:minmax(0,1fr)}.item{grid-column:1/-1}}
@media print{body{padding:0}.item{break-inside:avoid}}
`.replace(/\n/g, '')

function noteHtml(n: SnapshotNote): string {
  return `<p class="note">${n.marker ? `<span class="marker">${escapeHtml(n.marker)}</span> ` : ''}${escapeHtml(n.text)}</p>`
}

function itemHtml(it: SnapshotItem): string {
  const w = `w-${it.width}`
  // The column span is a whole number from MIN_COLS to GRID_COLS (parseSnapshot), so it is safe in a style attribute.
  const cols = it.cols ?? (it.width === 'full' ? GRID_COLS : GRID_COLS / 2)
  const span = ` style="--cols:${cols}"`
  if (it.kind === 'text') {
    return it.style === 'heading'
      ? `<section class="item text heading ${w}"${span}><h2>${escapeHtml(it.text)}</h2></section>`
      : `<section class="item text ${w}"${span}><p>${escapeHtml(it.text)}</p></section>`
  }
  const body = it.image
    ? `<img src="${it.image}" alt="${escapeHtml(it.alt)}">`
    : it.message
      ? `<div class="msg">${escapeHtml(it.message)}</div>`
      : ''
  // A dragged height is a fixed size, as on screen; `px` is a clamped whole number, so it is safe in a style attribute.
  const size = it.px !== undefined ? ` style="height:${it.px}px;min-height:${it.px}px;flex:none"` : ''
  return `<section class="item card ${w} h-${it.height}"${span}><header><h3 title="${escapeHtml(it.title)}">${escapeHtml(it.title)}</h3></header>${it.notes.map(noteHtml).join('')}<div class="chart"${size}>${body}</div></section>`
}

/** The snapshot as one self-contained HTML page. `title` is the document title (the caller's, not the page's). */
export function buildSnapshotHtml(snapshot: DashboardSnapshot, title: string): string {
  const name = escapeHtml(title)
  return [
    '<!doctype html>',
    '<html lang="en">',
    '<head>',
    '<meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width, initial-scale=1">',
    // The page carries no script and loads nothing; the policy makes a browser enforce that too.
    `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'">`,
    '<meta name="generator" content="Sightline">',
    `<title>${name}</title>`,
    `<style>${CSS}</style>`,
    '</head>',
    '<body>',
    `<main class="dashboard"><h1 class="sr-only">${name}</h1>`,
    snapshot.filters ? `<p class="filters">${escapeHtml(snapshot.filters)}</p>` : '',
    `<div class="grid">${snapshot.items.map(itemHtml).join('\n')}</div>`,
    '</main>',
    '</body>',
    '</html>',
    ''
  ].join('\n')
}

/** `Sightline dashboard 2026-12-06`: the default file name (no extension) and document title. */
export function snapshotName(date: Date): string {
  const p = (n: number): string => String(n).padStart(2, '0')
  return `Sightline dashboard ${date.getFullYear()}-${p(date.getMonth() + 1)}-${p(date.getDate())}`
}
