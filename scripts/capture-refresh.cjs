// Dev tool: screenshots and DOM checks of Refresh from disk (#50), light or dark. The data file is a copy of the sample in the
// output folder (the tracked sample is never touched); the script edits that copy between refreshes.
// Usage: electron scripts/capture-refresh.cjs <data-file> <out-dir> [light|dark]    (build first: npm run build)
//   SIGHTLINE_CAPTURE_ROWS=n         rows of the large file used for the in-progress / Cancel shots (default 4,000,000)
//   SIGHTLINE_CAPTURE_EXIT_WAIT=ms   how long to wait before quitting (default 9000, DuckDB may still be stopping a cancelled import)
// Phases: restore a saved session (calculated fields, pins, a dashboard layout, a dashboard filter) -> save the workspace ->
// refresh after rows were added (nothing else changes) -> refresh after columns were removed, added and retyped ->
// refresh of a large file, with Cancel -> refresh of a deleted file. Exits 1 when a check fails.
const { app, BrowserWindow, dialog, nativeTheme } = require('electron')
const { copyFileSync, mkdirSync, rmSync, writeFileSync } = require('node:fs')
const { join, resolve } = require('node:path')
const { jsLiteral } = require('./js-literal.cjs')

const [dataFile, outDir, theme = 'light'] = process.argv.slice(2)
mkdirSync(outDir, { recursive: true })
app.setPath('userData', join(outDir, `profile-${theme}`))
process.env.SIGHTLINE_SESSION_DIR = join(outDir, `session-${theme}`)
mkdirSync(process.env.SIGHTLINE_SESSION_DIR, { recursive: true })
nativeTheme.themeSource = theme

const work = join(outDir, `work-${theme}`)
rmSync(work, { recursive: true, force: true })
mkdirSync(work, { recursive: true })
const file = join(work, 'retail-orders.csv')
const wsPath = join(work, 'refresh-demo.sightline')
copyFileSync(resolve(dataFile), file)
const sql = (p) => p.replace(/\\/g, '/')

dialog.showSaveDialog = async () => ({ canceled: false, filePath: wsPath })
dialog.showOpenDialog = async () => ({ canceled: true, filePaths: [] })

// The autosaved session the app restores on start: a chart, calculated fields, five pins with a layout, a heading.
const pin = (id, title, spec, layout) => ({ id, title, dataset: 'd1', spec: { timeBin: 'month', agg: 'sum', filters: [], limit: 30, ...spec }, ...(layout ? { layout } : {}) })
const session = {
  format: 'sightline-workspace',
  version: 1,
  activeTab: 'dashboard',
  activeDataset: 'd1',
  datasets: [
    {
      id: 'd1',
      source: { kind: 'file', path: file },
      spec: { chart: 'bar', x: 'category', y: 'profit', color: 'region', timeBin: 'month', agg: 'sum', limit: 30, filters: [{ field: 'segment', op: 'in', values: ['Consumer'] }] },
      calculatedFields: [
        { name: 'margin', expression: 'profit / sales' },
        { name: 'doubled', expression: 'sales * 2' }
      ]
    }
  ],
  pins: [
    { id: 'h1', kind: 'text', style: 'heading', text: 'Retail orders' },
    pin('p1', 'Sales by region', { chart: 'bar', x: 'region', y: 'sales' }, { w: 'full' }),
    pin('p2', 'Profit by segment', { chart: 'bar', x: 'segment', y: 'profit' }),
    pin('p3', 'Margin by category', { chart: 'bar', x: 'category', y: 'margin', agg: 'avg' }),
    pin('p4', 'Quantity by month', { chart: 'line', x: 'order_date', y: 'quantity' }, { w: 'full', h: 'tall' }),
    pin('p5', 'Doubled sales by region', { chart: 'bar', x: 'region', y: 'doubled' })
  ],
  session: { file: null }
}
writeFileSync(join(process.env.SIGHTLINE_SESSION_DIR, 'last-session.sightline'), JSON.stringify(session))

process.argv.splice(2, process.argv.length)
require('../out/main/index.js')

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const failures = []
const check = (ok, what) => {
  console.log(ok ? 'ok  ' : 'FAIL', what)
  if (!ok) failures.push(what)
}

app.whenReady().then(async () => {
  await sleep(500)
  const win = BrowserWindow.getAllWindows()[0]
  win.setSize(1440, 900)
  win.show()
  win.focus()
  const js = (code) => win.webContents.executeJavaScript(code)
  const shot = async (name, wait = 400) => {
    await sleep(wait)
    win.webContents.invalidate()
    await sleep(300)
    writeFileSync(join(outDir, `${theme}-${name}.png`), (await win.webContents.capturePage()).toPNG())
    console.log('saved', `${theme}-${name}`)
  }
  const until = async (fn, ms, what) => {
    const t = Date.now()
    while (Date.now() - t < ms) {
      if (await fn()) return true
      await sleep(100)
    }
    console.log('timed out waiting for', what)
    return false
  }
  // Exact label, or (for tabs) the label followed by a count badge such as "Dashboard 5".
  const clickText = (text) =>
    js(`(() => { const t = ${jsLiteral(text)}; const all = [...document.querySelectorAll('button')]; const b = all.find((b) => b.textContent.trim() === t) ?? all.find((b) => b.getAttribute('role') === 'tab' && b.textContent.trim().startsWith(t)); if (!b) return 'missing'; b.click(); return 'ok' })()`)
  // A real key press: Chromium turns Enter on a focused button into a click only when the char event follows the keyDown.
  const key = async (keyCode) => {
    win.webContents.sendInputEvent({ type: 'keyDown', keyCode })
    if (keyCode === 'Enter') win.webContents.sendInputEvent({ type: 'char', keyCode: '\r' })
    win.webContents.sendInputEvent({ type: 'keyUp', keyCode })
    await sleep(80)
  }
  const dom = () =>
    js(`(() => {
      const txt = (el) => (el ? el.textContent.trim().replace(/\\s+/g, ' ') : null)
      const active = document.activeElement
      const cards = [...document.querySelectorAll('.dash-item')].map((c) => ({
        id: c.getAttribute('data-item'),
        cls: c.className.replace(/\\s+/g, ' '),
        title: c.querySelector('.title-input')?.value ?? c.querySelector('.text-input')?.value ?? null,
        note: txt(c.querySelector('.removed-note')),
        canvas: !!c.querySelector('canvas'),
        msg: txt(c.querySelector('.chart-msg'))
      }))
      return JSON.stringify({
        tab: txt(document.querySelector('.tabs [aria-selected=true]')),
        title: document.title,
        dirty: !!document.querySelector('.ws-dirty'),
        ws: txt(document.querySelector('.ws-name span')),
        datasets: [...document.querySelectorAll('.dataset-list li')].map((li) => ({ name: txt(li.querySelector('.ds-name')), meta: txt(li.querySelector('.ds-main .muted')), refresh: li.querySelector('.ds-refresh')?.getAttribute('aria-label') ?? null, working: !!li.querySelector('.ds-refresh.working'), done: !!li.querySelector('.ds-refresh.done'), glyph: txt(li.querySelector('.ds-refresh')) })),
        notes: [...document.querySelectorAll('.notice.warn div')].map(txt),
        errors: [...document.querySelectorAll('.notice.error div')].map(txt),
        cards,
        exploreNote: txt(document.querySelector('.explore .removed-note')),
        exploreCanvas: !!document.querySelector('.explore canvas'),
        exploreMsg: txt(document.querySelector('.explore .chart-msg')),
        fields: [...document.querySelectorAll('.explore .fields .field-chip, .explore .fields li, .explore .fields [draggable]')].map(txt),
        panel: !!document.querySelector('.import-progress'),
        panelTitle: txt(document.querySelector('.import-title')),
        focus: active === document.body ? 'body' : active ? (active.getAttribute('aria-label') || active.id || txt(active) || active.tagName) : null,
        refreshFocused: !!active?.classList?.contains('ds-refresh'),
        live: [...document.querySelectorAll('[role=status]')].map(txt).filter(Boolean)
      })
    })()`).then(JSON.parse)
  const openTab = async (label) => {
    await clickText(label)
    await sleep(900)
  }
  const edit = async (variant, rows) => {
    const { DuckDBInstance } = require('@duckdb/node-api')
    const c = await (await DuckDBInstance.create(':memory:')).connect()
    const src = join(work, 'original.csv')
    const out = sql(file)
    const original = sql(src)
    if (variant === 'rows') {
      await c.run(`COPY ((SELECT * FROM read_csv('${original}', sample_size=-1)) UNION ALL (SELECT * FROM read_csv('${original}', sample_size=-1) LIMIT 200)) TO '${out}' (HEADER)`)
    } else if (variant === 'columns') {
      // segment and profit removed, channel added, discount now holds text, 300 more rows.
      await c.run(
        `COPY (SELECT order_id, order_date, region, category, product, quantity, CASE WHEN i % 40 = 0 THEN 'n/a' ELSE CAST(discount AS VARCHAR) END AS discount, sales, ship_days, CASE WHEN i % 2 = 0 THEN 'Web' ELSE 'Store' END AS channel
           FROM (SELECT *, row_number() OVER () AS i FROM ((SELECT * FROM read_csv('${original}', sample_size=-1)) UNION ALL (SELECT * FROM read_csv('${original}', sample_size=-1) LIMIT 300)))) TO '${out}' (HEADER)`
      )
    } else if (variant === 'big') {
      await c.run(
        `COPY (SELECT 'ORD-' || i AS order_id, DATE '2020-01-01' + (i % 1500)::INTEGER AS order_date, ['West','East','South','Central'][1 + i % 4] AS region, ['Furniture','Technology','Office Supplies'][1 + i % 3] AS category, 'p' || (i % 900) AS product, (i % 9 + 1) AS quantity, 'x' AS discount, random() * 500 AS sales, (i % 7) AS ship_days, 'Web' AS channel FROM range(${rows}) t(i)) TO '${out}' (HEADER)`
      )
    }
  }
  const refreshButton = `document.querySelector('.dataset-list li .ds-refresh')`
  const refreshByKeyboard = async () => {
    await js(`${refreshButton}.focus()`)
    await key('Enter')
  }
  const idle = () => until(async () => !(await dom()).datasets[0]?.working, 30000, 'refresh to finish')

  // ---- 0. the session comes back --------------------------------------------------------------------------------------------
  copyFileSync(file, join(work, 'original.csv'))
  check(await until(async () => (await dom()).datasets.length === 1 && (await dom()).cards.length >= 6, 15000, 'session restore'), 'the saved session restored: one dataset, a heading and five pins')
  // A dashboard filter on a column that will disappear (and one that stays): shared filters live in localStorage.
  await js(`localStorage.setItem('sightline.sharedFilters', JSON.stringify({ [${jsLiteral(file)}]: [{ field: 'segment', op: 'in', values: ['Consumer'] }, { field: 'region', op: 'in', values: ['West', 'East'] }] }))`)
  win.webContents.reload()
  await sleep(1500)
  check(await until(async () => (await dom()).cards.length >= 6, 15000, 'session restore after reload'), 'the session restored again after a reload with the dashboard filters in place')
  await openTab('Dashboard')
  const before = await dom()
  console.log(JSON.stringify(before.datasets), JSON.stringify(before.cards.map((c) => [c.title, c.note, c.canvas])))
  await shot('01-dashboard-before', 1200)
  check(before.cards.every((c) => !c.note), 'before the refresh no card has a removed-columns note')
  check(before.datasets[0].refresh === 'Refresh retail-orders.csv from disk', `the sidebar offers a labelled Refresh button: ${before.datasets[0].refresh}`)
  const rowsBefore = before.datasets[0].meta
  await openTab('Explore')
  await shot('02-explore-before', 1200)
  check((await dom()).exploreCanvas, 'the Explore chart draws before the refresh')
  await openTab('Dashboard')

  // ---- 1. save the workspace: the title has no unsaved mark ----------------------------------------------------------------
  await clickText('Save')
  await sleep(700)
  const saved = await dom()
  check(!saved.dirty && saved.ws === 'refresh-demo.sightline', `the workspace is saved and clean: ${saved.ws}, dirty ${saved.dirty}`)

  // ---- 2. rows added, nothing else: one line, nothing else changes ----------------------------------------------------------
  await edit('rows')
  await refreshByKeyboard()
  check(await until(async () => (await dom()).notes.some((n) => /^Refreshed retail-orders\.csv from disk/.test(n)), 20000, 'refresh notice'), 'Refresh by keyboard (Enter on the focused button) finished and reported')
  await idle()
  const rowsOnly = await dom()
  console.log(JSON.stringify(rowsOnly.notes), JSON.stringify(rowsOnly.datasets))
  check(rowsOnly.notes.length === 1 && /6,020 → 6,220 rows/.test(rowsOnly.notes[0]), `rows added: a single-line notice with the row counts: ${rowsOnly.notes[0]}`)
  check(rowsOnly.datasets[0].meta !== rowsBefore && /6,220 rows/.test(rowsOnly.datasets[0].meta), `the sidebar shows the new row count: ${rowsOnly.datasets[0].meta}`)
  check(rowsOnly.tab === before.tab, `the tab did not change: ${rowsOnly.tab}`)
  check(!rowsOnly.dirty, 'the workspace is still clean (nothing in it changed)')
  check(JSON.stringify(rowsOnly.cards.map((c) => [c.id, c.cls, c.title])) === JSON.stringify(before.cards.map((c) => [c.id, c.cls, c.title])), 'the dashboard has the same cards, titles, order and sizes')
  check(rowsOnly.cards.filter((c) => c.id !== 'h1').every((c) => c.canvas && !c.note), 'every chart redraws without a note')
  await shot('03-refresh-rows-only', 600)

  // ---- 3. columns removed, added and retyped --------------------------------------------------------------------------------
  await edit('columns')
  await js(`${refreshButton}.focus()`)
  const rect = JSON.parse(await js(`JSON.stringify(${refreshButton}.getBoundingClientRect())`))
  win.webContents.sendInputEvent({ type: 'mouseMove', x: Math.round(rect.x + rect.width / 2), y: Math.round(rect.y + rect.height / 2) })
  await sleep(300)
  await shot('04-refresh-hover-focus', 100)
  check((await dom()).refreshFocused, 'the Refresh button is keyboard focusable and shows focus')
  win.webContents.sendInputEvent({ type: 'mouseMove', x: 700, y: 400 })
  await key('Enter')
  check(await until(async () => (await dom()).notes.some((n) => /Columns changed/.test(n)), 20000, 'second refresh notice'), 'the column refresh finished and reported')
  await sleep(300)
  const done = await dom()
  console.log(JSON.stringify(done.notes))
  console.log(JSON.stringify(done.cards.map((c) => [c.title, c.note, c.canvas, c.msg])))
  await shot('05-done-notice-dashboard', 300)
  const text = done.notes.join('\n')
  check(done.notes.length >= 4 && done.notes.length <= 6, `one notice with ${done.notes.length} lines`)
  check(/added "channel"/.test(text) && /removed "segment", "profit"/.test(text), 'the notice lists the added and removed columns')
  check(/changed type of "discount" \(DOUBLE → VARCHAR\)/.test(text), 'the notice lists the retyped column')
  check(/Calculated field "margin" no longer works and was removed: .*profit/.test(text), 'a calculated field whose input vanished is reported with the reason')
  check(/Charts that used removed columns: The Explore chart \("profit", "segment"\)|The Explore chart \("segment", "profit"\)/.test(text) && /Dashboard chart "Profit by segment"/.test(text) && /Dashboard chart "Margin by category" \("margin"\)/.test(text), 'the notice names the charts and the removed columns each one used')
  check(/Dashboard filters on removed columns are ignored: "segment"/.test(text), 'the notice says a dashboard filter on a removed column is ignored')
  check(done.datasets[0].done && done.datasets[0].glyph === '✓', 'the Refresh button shows it is done')
  check(done.tab === before.tab, `the tab did not change: ${done.tab}`)
  check(JSON.stringify(done.cards.map((c) => [c.id, c.cls, c.title])) === JSON.stringify(before.cards.map((c) => [c.id, c.cls, c.title])), 'pins keep their order, titles and sizes (layout)')
  const card = (id) => done.cards.find((c) => c.id === id)
  check(card('p1').canvas && !card('p1').note, '"Sales by region" is untouched and draws')
  check(card('p4').canvas && !card('p4').note, '"Quantity by month" is untouched and draws')
  check(card('p5').canvas && !card('p5').note, '"Doubled sales by region" (a calculated field that still works) draws')
  check(/"segment"/.test(card('p2').note ?? '') && /"profit"/.test(card('p2').note ?? ''), `"Profit by segment" names both removed columns: ${card('p2').note}`)
  check(/"margin"/.test(card('p3').note ?? '') && card('p3').canvas, `"Margin by category" names the removed calculated field and still draws: ${card('p3').note}`)
  check(done.dirty, 'the workspace is marked changed: the Explore chart and calculated fields it saves are different now')
  await openTab('Dashboard')
  await js(`document.querySelector('.content').scrollTop = 0`)
  await shot('06-dashboard-after', 600)
  await js(`document.querySelector('.removed-note')?.scrollIntoView({ block: 'center' })`)
  await shot('07-dashboard-card-removed-columns', 500)
  await openTab('Explore')
  const explore = await dom()
  console.log(JSON.stringify({ note: explore.exploreNote, canvas: explore.exploreCanvas, msg: explore.exploreMsg }))
  await shot('08-explore-after', 1200)
  check(/"profit"/.test(explore.exploreNote ?? '') && /"segment"/.test(explore.exploreNote ?? ''), `the Explore chart names the columns it lost: ${explore.exploreNote}`)
  check(explore.exploreCanvas && !explore.exploreMsg, 'the Explore chart still draws from what is left (category by region, as a count)')
  await openTab('Dashboard')

  // ---- 4. a large file: progress, then Cancel keeps the old data -----------------------------------------------------------------
  await edit('big', Number(process.env.SIGHTLINE_CAPTURE_ROWS) > 0 ? Number(process.env.SIGHTLINE_CAPTURE_ROWS) : 4_000_000)
  const metaBefore = (await dom()).datasets[0].meta
  await js(`${refreshButton}.focus()`)
  await key('Enter')
  check(await until(async () => (await dom()).panel, 8000, 'progress panel'), 'a large refresh shows the same progress panel as an import')
  await sleep(600)
  const busy = await dom()
  console.log(JSON.stringify({ ds: busy.datasets[0], panelTitle: busy.panelTitle }))
  await shot('09-refresh-in-progress', 100)
  check(busy.datasets[0].working && /Refreshing retail-orders\.csv/.test(busy.datasets[0].refresh ?? ''), `the Refresh button says it is working: ${busy.datasets[0].refresh}`)
  check(/retail-orders\.csv/.test(busy.panelTitle ?? ''), `the panel names the file: ${busy.panelTitle}`)
  check((await js(`${'document.querySelector(\'.dataset-list li .ds-refresh\')'}.getAttribute('aria-disabled')`)) === 'true', 'the button is aria-disabled (not disabled) while it works, so keyboard focus stays on it')
  await js(`document.querySelector('.import-progress button').click()`)
  check(await until(async () => !(await dom()).datasets[0].working, 8000, 'cancel'), 'Cancel ends the refresh')
  await sleep(500)
  const canceled = await dom()
  console.log(JSON.stringify(canceled.notes), JSON.stringify(canceled.datasets))
  await shot('10-refresh-canceled', 300)
  check(canceled.datasets[0].meta === metaBefore, `the old data is still there after Cancel: ${canceled.datasets[0].meta}`)
  check(canceled.notes.some((n) => /Refresh of retail-orders\.csv was canceled\. The data on screen is unchanged\./.test(n)), `a notice says it was canceled: ${JSON.stringify(canceled.notes)}`)
  check(canceled.errors.length === 0, 'a cancel is not shown as an error')
  check(canceled.cards.filter((c) => c.id !== 'h1').every((c) => c.canvas), 'every chart still draws')

  // ---- 5. the file is gone: one readable error, old data intact ----------------------------------------------------------------------
  rmSync(file)
  await js(`${refreshButton}.focus()`)
  await key('Enter')
  check(await until(async () => (await dom()).errors.length > 0, 8000, 'error'), 'a missing file is reported')
  await sleep(300)
  const gone = await dom()
  console.log(JSON.stringify(gone.errors))
  await shot('11-refresh-file-missing', 300)
  check(gone.errors.length === 1 && /^Could not refresh retail-orders\.csv: the file is no longer at .*retail-orders\.csv\. The data on screen is unchanged\.$/.test(gone.errors[0]), `a single readable error: ${gone.errors[0]}`)
  check(gone.datasets[0].meta === metaBefore && gone.cards.filter((c) => c.id !== 'h1').every((c) => c.canvas), 'the old data and every chart are still there')
  check(!gone.datasets[0].working, 'the Refresh button is usable again')

  // Quitting while DuckDB is still scanning the cancelled file ends the process with a native crash code, so give it time to stop.
  await sleep(Number(process.env.SIGHTLINE_CAPTURE_EXIT_WAIT) || 9000)
  console.log(failures.length ? `${failures.length} check(s) failed` : 'all checks passed')
  app.exit(failures.length ? 1 : 0)
}).catch((e) => {
  console.log('FAIL the capture script stopped:', e)
  app.exit(1)
})
