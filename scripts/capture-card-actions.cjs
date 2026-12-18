// Dev tool: drives the built app through the dashboard's per-card click actions (#59): filter other charts, highlight
// related marks, do nothing, and "Open in Explore". It seeds pins for the opened file, clicks real chart marks with real
// mouse events, checks what happened in the page, saves screenshots, and exits with code 1 when a check fails.
// Usage: electron scripts/capture-card-actions.cjs <data-file> <out-dir>
// The data file needs the columns of sample-data/retail-orders.csv (region, category, sales, profit).
const { app, BrowserWindow } = require('electron')
const { writeFileSync, mkdirSync } = require('node:fs')
const { join } = require('node:path')

const outDir = process.argv[3]
mkdirSync(outDir, { recursive: true })
process.argv.splice(3)
// Own profile directory: parallel captures sharing the default one block each other (and share localStorage).
app.setPath('userData', join(outDir, 'profile'))
process.env.SIGHTLINE_SESSION_DIR = join(outDir, 'session')
mkdirSync(process.env.SIGHTLINE_SESSION_DIR, { recursive: true })
require('../out/main/index.js')

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
let failed = 0

app.whenReady().then(async () => {
  await sleep(500)
  const win = BrowserWindow.getAllWindows()[0]
  win.setSize(1440, 1000)
  const wc = win.webContents
  const js = (code) => wc.executeJavaScript(code)
  const check = (name, ok, detail = '') => {
    if (!ok) failed++
    console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  (${detail})` : ''}`)
  }
  const shot = async (name, wait = 1200) => {
    await sleep(wait)
    for (let attempt = 1; ; attempt++) {
      try {
        writeFileSync(join(outDir, `${name}.png`), (await wc.capturePage()).toPNG())
        break
      } catch (e) {
        if (attempt >= 4) throw e
        await sleep(800)
      }
    }
    console.log('saved', name)
  }
  const click = (sel) => js(`(() => { const b = document.querySelector(${JSON.stringify(sel)}); if (!b) return 'missing:' + ${JSON.stringify(sel)}; b.click(); return 'ok' })()`)
  const setSelect = (sel, value) => js(`(() => { const s = document.querySelector(${JSON.stringify(sel)}); if (!s) return 'missing'; Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(s, ${JSON.stringify(value)}); s.dispatchEvent(new Event('change', { bubbles: true })); return 'ok' })()`)
  const tab = (name) => js(`[...document.querySelectorAll('.tabs button')].find(b => b.textContent.startsWith(${JSON.stringify(name)})).click()`)
  const state = () =>
    js(`(() => {
      const note = document.querySelector('.highlight-note')
      return JSON.stringify({
        highlight: note ? note.textContent.replace(/\\s+/g, ' ').trim() : null,
        filters: [...document.querySelectorAll('.shared-row .chip')].map((c) => c.textContent.replace(/\\s+/g, ' ').trim()),
        live: document.querySelector('.dashboard .sr-only[role=status]')?.textContent ?? ''
      })
    })()`).then(JSON.parse)
  const openOptions = async (id) => {
    const open = await js(`!!document.querySelector('[data-item="${id}"] .card-options')`)
    if (!open) await click(`[data-item="${id}"] [data-control="more"]`)
    await sleep(150)
  }
  const closeOptions = async (id) => {
    if (await js(`!!document.querySelector('[data-item="${id}"] .card-options')`)) await click(`[data-item="${id}"] [data-control="more"]`)
    await sleep(150)
  }
  /** Real mouse clicks over a chart until `done()` says a mark was hit (or the whole plot has been tried). */
  const clickMarks = async (id, done) => {
    const r = JSON.parse(await js(`(() => { const c = document.querySelector('[data-item="${id}"] .chart-canvas'); c.scrollIntoView({ block: 'center' }); const r = c.getBoundingClientRect(); return JSON.stringify({ x: r.x, y: r.y, w: r.width, h: r.height }) })()`))
    for (const fy of [0.8, 0.7, 0.6, 0.5, 0.4]) {
      for (let fx = 0.1; fx < 0.95; fx += 0.05) {
        const x = Math.round(r.x + r.w * fx)
        const y = Math.round(r.y + r.h * fy)
        wc.sendInputEvent({ type: 'mouseMove', x, y })
        wc.sendInputEvent({ type: 'mouseDown', x, y, button: 'left', clickCount: 1 })
        wc.sendInputEvent({ type: 'mouseUp', x, y, button: 'left', clickCount: 1 })
        await sleep(110)
        if (await done()) return { x, y }
      }
    }
    return null
  }
  const hit = (pred) => async () => pred(await state())

  await sleep(2500)
  const path = await js(`document.querySelector('.ds-main').title`)
  const spec = (chart, x, y, extra = {}) => ({ chart, x, y, timeBin: 'month', agg: 'sum', filters: [], limit: 30, ...extra })
  const pins = [
    { id: 'p1', title: 'Sales by region', path, spec: spec('bar', 'region', 'sales'), click: 'highlight' },
    { id: 'p2', title: 'Profit by region', path, spec: spec('bar', 'region', 'profit') },
    { id: 'p3', title: 'Sales by category', path, spec: spec('bar', 'category', 'sales') },
    { id: 'p4', title: 'Share of sales by region', path, spec: spec('pie', 'region', 'sales') }
  ]
  await js(`localStorage.setItem('sightline.pins', ${JSON.stringify(JSON.stringify(pins))})`)
  wc.reload()
  await sleep(3500)
  await tab('Dashboard')
  await sleep(1500)

  // 1. Each chart card has the setting in its options, and a saved one is shown.
  await openOptions('p1')
  check('p1 options offer "Click a mark" with its saved action', (await js(`document.querySelector('[data-item="p1"] [data-control="click"]')?.value`)) === 'highlight')
  await openOptions('p2')
  check('p2 follows the dashboard switch by default', (await js(`document.querySelector('[data-item="p2"] [data-control="click"]')?.value`)) === '')
  check('the select is labelled', (await js(`document.querySelector('[data-item="p2"] [data-control="click"]')?.getAttribute('aria-label')`)) === 'What clicking a mark on Profit by region does')
  check('its default option says what the dashboard switch does', /Nothing \(dashboard switch\)/.test(await js(`document.querySelector('[data-item="p2"] [data-control="click"]').selectedOptions[0].textContent`)))
  await shot('1-card-options')
  await closeOptions('p2')
  await closeOptions('p1')

  // 2. Existing behaviour is unchanged: with the dashboard switch off and no setting, clicking a mark does nothing.
  let found = await clickMarks('p3', hit((s) => s.highlight !== null || s.filters.length > 0))
  check('a card with no setting ignores a click while the dashboard switch is off', found === null)

  // 3. A "highlight" card: the click highlights, filters nothing, and names the marks.
  found = await clickMarks('p1', hit((s) => s.highlight !== null))
  check('clicking a mark on a "highlight" card sets a highlight', found !== null)
  let s = await state()
  console.log('  state:', JSON.stringify(s))
  check('the highlight names the field and value', /Highlight.*region.*from Sales by region/i.test(s.highlight ?? ''), s.highlight ?? '')
  check('no dashboard filter was added', s.filters.length === 0)
  check('the highlight is announced', /^Highlighting/.test(s.live), s.live)
  await shot('2-highlight')

  // 4. Clicking the same mark again takes the highlight off.
  if (found) {
    wc.sendInputEvent({ type: 'mouseDown', x: found.x, y: found.y, button: 'left', clickCount: 1 })
    wc.sendInputEvent({ type: 'mouseUp', x: found.x, y: found.y, button: 'left', clickCount: 1 })
    await sleep(500)
  }
  s = await state()
  check('clicking the same mark again clears the highlight', s.highlight === null && s.live === 'Highlight cleared', JSON.stringify(s))

  // 5. The Clear highlight button.
  await clickMarks('p1', hit((x) => x.highlight !== null))
  check('Clear highlight removes it', (await click('.highlight-note button')) === 'ok' && (await state()).highlight === null)

  // 6. A "filter" card sets a dashboard filter and no highlight.
  await openOptions('p2')
  await setSelect('[data-item="p2"] [data-control="click"]', 'filter')
  await closeOptions('p2')
  found = await clickMarks('p2', hit((x) => x.filters.length > 0))
  s = await state()
  check('clicking a mark on a "filter" card adds a dashboard filter', found !== null && s.filters.length === 1, JSON.stringify(s.filters))
  check('and sets no highlight', s.highlight === null)
  await shot('3-filter')

  // 7. The saved setting survives a reload (the session is autosaved).
  await sleep(2200)
  wc.reload()
  await sleep(6000)
  await tab('Dashboard')
  await sleep(1200)
  // One card's options are open at a time, so read them one by one.
  const savedActions = []
  for (const id of ['p1', 'p2', 'p3']) {
    await openOptions(id)
    savedActions.push(await js(`document.querySelector('[data-item="${id}"] [data-control="click"]')?.value ?? null`))
    await closeOptions(id)
  }
  check('each card keeps its click action after a reload', JSON.stringify(savedActions) === JSON.stringify(['highlight', 'filter', '']), JSON.stringify(savedActions))

  // 8. Open in Explore.
  await openOptions('p3')
  check('Open in Explore is offered', (await js(`document.querySelector('[data-item="p3"] [data-control="explore"]')?.disabled`)) === false)
  await click('[data-item="p3"] [data-control="explore"]')
  await sleep(1500)
  const explore = JSON.parse(await js(`JSON.stringify({ tab: document.querySelector('.tabs [aria-selected=true]')?.textContent.replace(/\\s*\\d+$/, ''), chart: document.querySelector('.chart-types button.active')?.textContent.trim(), shelves: [...document.querySelectorAll('.shelves label.shelf')].map((l) => l.querySelector('select')?.value ?? ''), filters: [...document.querySelectorAll('.explore .filter-bar .chip')].map((c) => c.textContent.replace(/\\s+/g, ' ').trim()) })`))
  console.log('  explore:', JSON.stringify(explore))
  check('it switches to Explore', explore.tab === 'Explore')
  check('Explore shows the card’s chart', explore.shelves.includes('category') && explore.shelves.includes('sales'))
  check('Explore carries the dashboard filter the card was drawn with', explore.filters.length === 1 && /region/i.test(explore.filters[0]), JSON.stringify(explore.filters))
  await shot('4-open-in-explore')

  console.log(failed === 0 ? 'ALL CHECKS PASSED' : `${failed} CHECK(S) FAILED`)
  app.exit(failed === 0 ? 0 : 1)
})
