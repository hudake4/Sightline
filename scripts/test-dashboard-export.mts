// Dashboard export (issue #53): the snapshot page and the main-process flow around it. No Electron here: the dialog, the
// dashboard page and the PNG renderer are replaced by stubs; the real ones are exercised by scripts/capture-dashboard.cjs.
import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { buildSnapshotHtml, escapeHtml, parseSnapshot, snapshotName, type DashboardSnapshot, type SnapshotItem } from '../src/shared/dashboardSnapshot.ts'
import { exportDashboard, suggestedName, withPaper, writeAtomic, type Deps } from '../src/main/exportDashboard.ts'

const test = async (name: string, fn: () => Promise<void> | void): Promise<void> => {
  await fn()
  console.log('ok', name)
}

const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=='
const HOSTILE = `<script>alert("x")</script> & 'quote' "dq" </title><img src=x onerror=alert(1)>`

const chart = (over: Record<string, unknown> = {}): Record<string, unknown> => ({
  kind: 'chart', title: 'Sales by region', width: 'half', height: 'normal', notes: [], image: PNG, message: null, alt: 'A bar chart', ...over
})
const text = (over: Record<string, unknown> = {}): Record<string, unknown> => ({ kind: 'text', style: 'text', text: 'Hello', width: 'full', ...over })
const snap = (items: unknown[], filters: unknown = null): unknown => ({ filters, items })

/** The tags of an HTML file with their attributes: enough of a parser to check what the file can load. */
function tags(html: string): { name: string; attrs: Record<string, string> }[] {
  const out: { name: string; attrs: Record<string, string> }[] = []
  for (const m of html.matchAll(/<([a-zA-Z][\w-]*)((?:\s+[^\s=>/]+(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s"'>][^\s>]*))?)*)\s*\/?>/g)) {
    const attrs: Record<string, string> = {}
    for (const a of m[2].matchAll(/([^\s=>/]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?/g)) attrs[a[1].toLowerCase()] = a[2] ?? a[3] ?? a[4] ?? ''
    out.push({ name: m[1].toLowerCase(), attrs })
  }
  return out
}

const build = (items: unknown[], filters: unknown = null): string => buildSnapshotHtml(parseSnapshot(snap(items, filters)).snapshot, 'Sightline dashboard 2026-01-02')

await test('escapeHtml covers the five characters that matter', () => {
  assert.equal(escapeHtml(`<a href="x">&'</a>`), '&lt;a href=&quot;x&quot;&gt;&amp;&#39;&lt;/a&gt;')
})

await test('hostile titles, text blocks, notes, filters and messages are escaped (AC-53.4)', () => {
  const html = build(
    [
      chart({ title: HOSTILE, alt: HOSTILE, notes: [{ marker: HOSTILE, text: HOSTILE }] }),
      chart({ title: 'Empty', image: null, message: HOSTILE }),
      text({ style: 'heading', text: HOSTILE }),
      text({ text: `line one\n${HOSTILE}` })
    ],
    `Dashboard filters: region is ${HOSTILE}`
  )
  const esc = escapeHtml(HOSTILE)
  assert.ok(html.includes(esc), 'the escaped form is present')
  // None of the hostile text survives as markup.
  assert.equal(html.includes('<script'), false)
  assert.equal(html.includes('onerror=alert(1)>'), false)
  assert.equal(html.includes(HOSTILE), false)
  assert.equal(html.includes('</title><img'), false)
  const found = tags(html)
  assert.equal(found.filter((t) => t.name === 'script').length, 0)
  assert.equal(found.filter((t) => t.name === 'img').length, 1, 'only the chart picture is an img')
  assert.ok(found.every((t) => !Object.keys(t.attrs).some((a) => a.startsWith('on'))), 'no event handler attributes')
  // The title lands in a single <title> element, the filters line in one paragraph.
  assert.equal(found.filter((t) => t.name === 'title').length, 1)
  assert.match(html, /<p class="filters">Dashboard filters: region is &lt;script&gt;/)
  // Newlines of a text block are kept for white-space: pre-wrap.
  assert.ok(html.includes('line one\n&lt;script&gt;'))
})

await test('the page is self-contained: inline CSS, data: pictures, no script, no external reference (AC-53.2)', () => {
  const html = build([chart(), chart({ title: 'Second', width: 'full', height: 'tall' }), text({ style: 'heading', text: 'Overview' })], 'Dashboard filters: region is West')
  const found = tags(html)
  assert.equal(found.filter((t) => t.name === 'script').length, 0)
  assert.equal(found.filter((t) => t.name === 'link').length, 0)
  assert.equal(found.filter((t) => t.name === 'style').length, 1)
  for (const t of found) {
    for (const [a, v] of Object.entries(t.attrs)) {
      if (['src', 'href', 'srcset', 'action', 'poster', 'data', 'xlink:href', 'background'].includes(a)) {
        assert.ok(t.name === 'img' && a === 'src' && v.startsWith('data:image/'), `${t.name} ${a}="${v.slice(0, 40)}" must be an embedded picture`)
      }
    }
  }
  assert.equal(found.filter((t) => t.name === 'img').length, 2)
  assert.equal(/https?:|file:|\/\/[a-z]/i.test(html.replace(/data:image\/png;base64,[A-Za-z0-9+/=]+/g, '')), false, 'no URL anywhere outside the embedded pictures')
  assert.equal(/@import|url\(/i.test(html), false, 'the CSS loads nothing')
  assert.match(html, /Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'"/)
  assert.ok(html.startsWith('<!doctype html>'))
})

await test('layout classes, order and heights follow the dashboard', () => {
  const html = build([chart({ title: 'A' }), chart({ title: 'B', width: 'full', height: 'tall' }), text({ style: 'heading', text: 'Head', width: 'half' }), text({ text: 'Body' })])
  const cards = [...html.matchAll(/<section class="([^"]+)"(?: style="--cols:\d+")?>/g)].map((m) => m[1])
  assert.deepEqual(cards, ['item card w-half h-normal', 'item card w-full h-tall', 'item text heading w-half', 'item text w-full'])
  const spans = [...html.matchAll(/<section class="[^"]+" style="--cols:(\d+)">/g)].map((m) => Number(m[1]))
  assert.deepEqual(spans, [6, 12, 6, 12], 'half is 6 of 12 columns and full is 12')
  const order = [...html.matchAll(/<h[23][^>]*>([^<]*)<\/h[23]>|<p>([^<]*)<\/p>/g)].map((m) => m[1] ?? m[2])
  assert.deepEqual(order, ['A', 'B', 'Head', 'Body'])
})

await test('a chart dragged to a height keeps it in the file, as a clamped whole number', () => {
  const html = build([chart({ title: 'A' }), chart({ title: 'B', px: 433.4 }), chart({ title: 'C', px: 5000 }), chart({ title: 'D', px: 3 })])
  const sizes = [...html.matchAll(/<div class="chart"([^>]*)>/g)].map((m) => m[1])
  assert.deepEqual(sizes, ['', ' style="height:433px;min-height:433px;flex:none"', ' style="height:900px;min-height:900px;flex:none"', ' style="height:200px;min-height:200px;flex:none"'])
  // Nothing but a finite number gets into the style attribute.
  for (const px of ['400', '400px;background:url(//x)', '"><script>', Number.NaN, Number.POSITIVE_INFINITY, null, {}]) {
    const bad = build([chart({ px })])
    assert.ok(bad.includes('<div class="chart">'), `px ${String(px)} is ignored`)
    assert.equal(/style=/.test(bad.replace(/<style>[^]*<\/style>/, '').replace(/ style="--cols:\d+"/g, '')), false)
  }
})

await test('a card spanning other than half or full keeps its column count in the file, as a whole number from 3 to 12', () => {
  const html = build([chart({ title: 'A', cols: 4 }), chart({ title: 'B', cols: 8, width: 'full' }), text({ text: 'Note', cols: 3 }), chart({ title: 'C', cols: 12 })])
  const spans = [...html.matchAll(/<section class="([^"]+)" style="--cols:(\d+)">/g)].map((m) => [m[1], Number(m[2])])
  assert.deepEqual(spans, [['item card w-half h-normal', 4], ['item card w-half h-normal', 8], ['item text w-half', 3], ['item card w-full h-normal', 12]])
  // The grid has 12 columns, and a narrow window gives every card the whole row.
  assert.match(html, /grid-template-columns:repeat\(12,minmax\(0,1fr\)\)/)
  assert.match(html, /\.item\{[^}]*grid-column:span var\(--cols,6\)/)
  assert.match(html, /@media screen and \(max-width:700px\)\{[^}]*\}\.item\{grid-column:1\/-1\}\}/)
  // Anything else falls back to the half or full width it was sent with, and never reaches the style attribute.
  for (const cols of [2, 13, 4.5, '4', '4;background:url(//x)', Number.NaN, null, {}]) {
    const bad = build([chart({ cols, width: 'full' })])
    assert.ok(bad.includes('class="item card w-full h-normal" style="--cols:12"'), `cols ${String(cols)} is ignored`)
  }
})

await test('the filters line is present when filters are active and absent when not (AC-53.3)', () => {
  const on = build([chart()], 'Dashboard filters: region is West · year ≥ 2020')
  assert.match(on, /<p class="filters">Dashboard filters: region is West · year ≥ 2020<\/p>/)
  for (const none of [null, '', '   ', undefined, 5]) assert.equal(build([chart()], none).includes('class="filters"'), false)
})

await test('card notes keep their marker and text', () => {
  const html = build([chart({ notes: [{ text: 'Filtered: city is Paris' }, { marker: 'Dashboard', text: 'region is West' }, { text: '' }] })])
  assert.ok(html.includes('<p class="note">Filtered: city is Paris</p>'))
  assert.ok(html.includes('<p class="note"><span class="marker">Dashboard</span> region is West</p>'))
  assert.equal([...html.matchAll(/class="note"/g)].length, 2, 'empty notes are dropped')
})

await test('parseSnapshot drops what it does not know and refuses unsafe pictures', () => {
  const bad = ['javascript:alert(1)', 'http://example.com/a.png', 'file:///c:/a.png', 'data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=', 'data:text/html;base64,PHNjcmlwdD4=', `${PNG}"onerror="x`, 'data:image/png;base64,AAAA<script>']
  for (const image of bad) {
    const { snapshot, notes } = parseSnapshot(snap([chart({ image })]))
    const c = snapshot.items[0] as Extract<SnapshotItem, { kind: 'chart' }>
    assert.equal(c.image, null, image)
    assert.equal(c.message, 'This chart could not be included.')
    assert.match(notes[0], /1 chart could not be included/)
    assert.equal(buildSnapshotHtml(snapshot, 't').includes('<img'), false)
  }
  const { snapshot } = parseSnapshot(snap([{ kind: 'iframe', src: 'http://x' }, 42, null, text({ text: '   ' }), chart({ width: 'huge', height: 'huge' }), text({ style: 'script', text: 'a\u0000b\r\nc' })]))
  assert.equal(snapshot.items.length, 2)
  const [c, t] = snapshot.items as [Extract<SnapshotItem, { kind: 'chart' }>, Extract<SnapshotItem, { kind: 'text' }>]
  assert.equal(c.width, 'half')
  assert.equal(c.height, 'normal')
  assert.equal(t.style, 'text')
  assert.equal(t.text, 'ab\nc', 'control characters removed, line ends normalised')
  assert.throws(() => parseSnapshot(null), /nothing on the dashboard/)
  assert.throws(() => parseSnapshot({ items: 'x' }), /nothing on the dashboard/)
  assert.throws(() => parseSnapshot({ items: [] }), /empty/)
})

await test('snapshotName and suggestedName', () => {
  assert.equal(snapshotName(new Date(2026, 0, 2)), 'Sightline dashboard 2026-01-02')
  const now = new Date(2026, 0, 2)
  assert.equal(suggestedName('', 'png', now), 'Sightline dashboard 2026-01-02.png')
  assert.equal(suggestedName(undefined, 'html', now), 'Sightline dashboard 2026-01-02.html')
  assert.equal(suggestedName('..\\..\\evil: <name>?', 'html', now), '.. .. evil name.html')
  assert.equal(suggestedName('x'.repeat(300), 'png', now), `${'x'.repeat(100)}.png`)
})

await test('withPaper restores the layout on success, on error in the work and on error in switching on (AC-53.5)', async () => {
  const calls: boolean[] = []
  const prepare = async (on: boolean): Promise<void> => {
    calls.push(on)
  }
  assert.equal(await withPaper(prepare, async () => 7), 7)
  assert.deepEqual(calls.splice(0), [true, false])
  await assert.rejects(withPaper(prepare, async () => Promise.reject(new Error('work failed'))), /work failed/)
  assert.deepEqual(calls.splice(0), [true, false])
  const flaky = async (on: boolean): Promise<void> => {
    calls.push(on)
    if (on) throw new Error('page did not answer')
  }
  await assert.rejects(withPaper(flaky, async () => 1), /page did not answer/)
  assert.deepEqual(calls.splice(0), [true, false], 'restored although switching on failed')
  const stuck = async (on: boolean): Promise<void> => {
    if (!on) throw new Error('restore failed')
  }
  await assert.rejects(withPaper(stuck, async () => 1), /restore failed/)
  await assert.rejects(withPaper(stuck, async () => Promise.reject(new Error('first error'))), /first error/, 'the first error is the one reported')
})

// ---- the flow around the dialog -------------------------------------------------------------------------------------------
const dir = mkdtempSync(join(tmpdir(), 'sightline-dash-test-'))
const good = snap([chart(), text({ style: 'heading', text: 'Overview' })], 'Dashboard filters: region is West')
interface Log {
  picked: unknown[]
  collected: number
  rendered: string[]
}
function deps(over: Partial<Deps> & { path?: string | null; snapshot?: unknown } = {}): { deps: Deps; log: Log } {
  const log: Log = { picked: [], collected: 0, rendered: [] }
  return {
    log,
    deps: {
      pickPath: async (o) => {
        log.picked.push(o)
        return over.path === undefined ? join(dir, 'out') : over.path
      },
      collect: async () => {
        log.collected++
        return over.snapshot === undefined ? good : over.snapshot
      },
      renderPng: async (html) => {
        log.rendered.push(html)
        return { png: Buffer.from('\x89PNG fake', 'latin1'), notes: ['scaled'] }
      },
      now: () => new Date(2026, 0, 2),
      ...(over.pickPath ? { pickPath: over.pickPath } : {}),
      ...(over.collect ? { collect: over.collect } : {}),
      ...(over.renderPng ? { renderPng: over.renderPng } : {})
    }
  }
}
const files = (): string[] => readdirSync(dir).sort()

await test('only the enum formats are accepted; anything else fails before the dialog (AC-53.5)', async () => {
  for (const format of ['pdf', 'PNG', 'png ', 'html\u0000', '../x', '', 'csv', undefined, null, 5, {}, ['png']]) {
    const { deps: d, log } = deps()
    const r = await exportDashboard(format, 'x', d)
    assert.deepEqual(r, { status: 'failed', error: 'Unknown export format' }, String(format))
    assert.equal(log.picked.length + log.collected + log.rendered.length, 0, 'no dialog, no collection, no rendering')
  }
  assert.deepEqual(files(), [])
})

await test('cancelling the dialog writes nothing and reads nothing (AC-53.5)', async () => {
  for (const path of [null, '']) {
    const { deps: d, log } = deps({ path })
    assert.deepEqual(await exportDashboard('html', 'x', d), { status: 'canceled' })
    assert.equal(log.collected, 0)
  }
  assert.deepEqual(files(), [])
})

await test('the dialog is asked for the format, a safe default name and a matching filter', async () => {
  const { deps: d, log } = deps()
  await exportDashboard('png', 'My: dash/board', d)
  assert.deepEqual(log.picked[0], { title: 'Export dashboard as PNG', defaultPath: 'My dash board.png', filters: [{ name: 'PNG image', extensions: ['png'] }] })
  rmSync(join(dir, 'out.png'))
})

await test('HTML export writes one file at the path the dialog gave, adding the extension when missing', async () => {
  const { deps: d, log } = deps({ path: join(dir, 'report') })
  const r = await exportDashboard('html', 'x', d)
  assert.equal(r.status, 'saved')
  if (r.status !== 'saved') return
  assert.equal(r.file, join(dir, 'report.html'))
  assert.deepEqual(files(), ['report.html'], 'no temporary file left behind')
  const html = readFileSync(r.file, 'utf8')
  assert.equal(r.bytes, Buffer.byteLength(html))
  assert.match(html, /<title>Sightline dashboard 2026-01-02<\/title>/)
  assert.match(html, /Dashboard filters: region is West/)
  assert.equal(log.rendered.length, 0, 'HTML needs no renderer')
  rmSync(r.file)
})

await test('an extension the user typed is kept when it already matches (any case)', async () => {
  const { deps: d } = deps({ path: join(dir, 'Report.HTML') })
  const r = await exportDashboard('html', 'x', d)
  assert.equal(r.status === 'saved' && r.file, join(dir, 'Report.HTML'))
  rmSync(join(dir, 'Report.HTML'))
})

await test('PNG export writes what the renderer produced from the same HTML and passes its notes on', async () => {
  const { deps: d, log } = deps({ path: join(dir, 'shot.png') })
  const r = await exportDashboard('png', 'x', d)
  assert.equal(r.status, 'saved')
  if (r.status !== 'saved') return
  assert.deepEqual(r.notes, ['scaled'])
  assert.equal(readFileSync(r.file).toString('latin1'), '\x89PNG fake')
  assert.equal(log.rendered.length, 1)
  assert.match(log.rendered[0], /Dashboard filters: region is West/, 'the picture is rendered from the page that includes the filters')
  assert.deepEqual(files(), ['shot.png'])
  rmSync(r.file)
})

await test('failures leave nothing behind and do not damage an existing file', async () => {
  const target = join(dir, 'keep.html')
  writeFileSync(target, 'OLD')
  const cases: [string, Partial<Deps>, RegExp][] = [
    ['page throws', { collect: async () => Promise.reject(new Error('page did not answer')) }, /page did not answer/],
    ['page returns nothing', { collect: async () => null }, /nothing on the dashboard/],
    ['page returns an empty dashboard', { collect: async () => ({ items: [] }) }, /empty/],
    ['dialog fails', { pickPath: async () => Promise.reject(new Error('no dialog')) }, /no dialog/]
  ]
  for (const [label, over, re] of cases) {
    const { deps: d } = deps({ path: target, ...over })
    const r = await exportDashboard('html', 'x', d)
    assert.equal(r.status, 'failed', label)
    assert.match(r.status === 'failed' ? r.error : '', re, label)
  }
  const { deps: d } = deps({ path: target, renderPng: async () => Promise.reject(new Error('render failed')) })
  const png = await exportDashboard('png', 'x', { ...d, pickPath: async () => join(dir, 'keep.png') })
  assert.deepEqual(png, { status: 'failed', error: 'render failed' })
  assert.deepEqual(files(), ['keep.html'])
  assert.equal(readFileSync(target, 'utf8'), 'OLD')
})

await test('writeAtomic replaces a file, refuses relative paths and reports a missing folder in plain words', async () => {
  const target = join(dir, 'w.html')
  writeFileSync(target, 'OLD')
  await writeAtomic(target, 'NEW')
  assert.equal(readFileSync(target, 'utf8'), 'NEW')
  await assert.rejects(writeAtomic('relative.html', 'x'), /full file path/)
  await assert.rejects(writeAtomic(join(dir, 'no', 'such', 'w.html'), 'x'), /the folder doesn't exist/)
  assert.deepEqual(files().filter((f) => f.endsWith('.part')), [])
  rmSync(target)
})

await test('the renderer-supplied snapshot cannot add script or external references to the saved file (AC-53.2, AC-53.5)', async () => {
  const hostile = snap(
    [chart({ title: HOSTILE, image: 'http://evil.example/x.png', alt: HOSTILE }), text({ text: HOSTILE }), { kind: 'script', src: 'http://evil.example/a.js' }, { ...chart(), onload: 'alert(1)', href: 'http://evil.example' }],
    HOSTILE
  )
  const { deps: d } = deps({ path: join(dir, 'h.html'), snapshot: hostile })
  const r = await exportDashboard('html', 'x', d)
  assert.equal(r.status, 'saved')
  const html = readFileSync(join(dir, 'h.html'), 'utf8')
  const found = tags(html)
  assert.equal(found.filter((t) => t.name === 'script').length, 0)
  assert.equal(/evil\.example/.test(html), false)
  assert.equal(found.some((t) => 'href' in t.attrs || ('src' in t.attrs && !t.attrs.src.startsWith('data:image/'))), false)
  rmSync(join(dir, 'h.html'))
})

assert.equal(existsSync(dir), true)
rmSync(dir, { recursive: true, force: true })
// Type use: keeps the import honest when the model changes.
const _model: DashboardSnapshot = { filters: null, items: [] }
void _model
