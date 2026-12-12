// Dev tool: drives Undo / Redo (#63) in the real built app and checks it against what is on screen and in the autosaved session.
// Usage: electron scripts/capture-undo.cjs <main|restart|cap> <data-file> <out-dir> [light|dark]    (build first: npm run build)
//   main     the acceptance checks; leaves an autosaved session behind and writes expected.json
//   restart  starts again on that session folder: the restored session must show the undone state and Undo must be greyed out
//   cap      101 edits, then counts how many undos are possible (the history cap is 100)
// The data file is the example dataset (the Chicago crimes CSV); a small second file (sample-data/retail-orders.csv) is opened
// for the "undo across datasets" step, and a few million generated rows keep the app busy for the "paused while loading" step.
// Exits 1 when a check fails. Own userData and session folders, so the real ones are never touched.
const { app, BrowserWindow, dialog, Menu, nativeTheme } = require('electron')
const { mkdirSync, readFileSync, rmSync, writeFileSync } = require('node:fs')
const { join, resolve } = require('node:path')

const [mode, dataFile, outArg, theme = 'light'] = process.argv.slice(2)
if (!['main', 'restart', 'cap'].includes(mode) || !outArg) {
  console.log('usage: electron scripts/capture-undo.cjs <main|restart|cap> <data-file> <out-dir> [light|dark]')
  app.exit(2)
}
const outDir = resolve(outArg)
mkdirSync(outDir, { recursive: true })
const profile = join(outDir, mode === 'cap' ? 'profile-cap' : 'profile')
const sessionDir = join(outDir, mode === 'cap' ? 'session-cap' : 'session')
if (mode !== 'restart') {
  rmSync(profile, { recursive: true, force: true })
  rmSync(sessionDir, { recursive: true, force: true })
}
app.setPath('userData', profile)
process.env.SIGHTLINE_SESSION_DIR = sessionDir
mkdirSync(sessionDir, { recursive: true })
nativeTheme.themeSource = theme

const retail = resolve(__dirname, '..', 'sample-data', 'retail-orders.csv')
const bigFile = join(outDir, 'big-undo-test.csv')
const wsPath = join(outDir, 'undo-demo.sightline')
const expectedFile = join(outDir, 'expected.json')
let nextOpen = null
dialog.showOpenDialog = async () => (nextOpen ? { canceled: false, filePaths: [nextOpen] } : { canceled: true, filePaths: [] })
dialog.showSaveDialog = async () => ({ canceled: false, filePath: wsPath })

process.argv.splice(2) // the app's own launch-path handling sees only the data file
if (mode !== 'restart') process.argv.push(resolve(dataFile))
require('../out/main/index.js')

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const failures = []
const check = (ok, what) => {
  console.log(ok ? 'ok  ' : 'FAIL', what)
  if (!ok) failures.push(what)
}
const skipped = []
const skip = (what, why) => {
  console.log('SKIP', what, `(${why})`)
  skipped.push(what)
}

app.whenReady().then(async () => {
  await sleep(500)
  const win = BrowserWindow.getAllWindows()[0]
  win.setSize(1440, 900)
  win.show()
  win.focus()
  const wc = win.webContents
  const js = (code) => wc.executeJavaScript(code)
  const shot = async (name, wait = 500) => {
    await sleep(wait)
    wc.invalidate()
    await sleep(250)
    writeFileSync(join(outDir, `${theme}-${mode}-${name}.png`), (await wc.capturePage()).toPNG())
    console.log('saved', `${theme}-${mode}-${name}`)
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

  // ---- what the default (hidden) Electron menu does with Ctrl+Z / Ctrl+Y --------------------------------------------------
  // Both its Edit > Undo / Redo items and webContents.undo()/redo() are watched, so we can tell whether the renderer's
  // preventDefault kept the native undo from running as well.
  const spy = { menuUndo: 0, menuRedo: 0, nativeUndo: 0, nativeRedo: 0 }
  const menu = Menu.getApplicationMenu()
  const roles = []
  const walk = (m) => {
    for (const item of m.items) {
      if (item.role === 'undo' || item.role === 'redo') {
        roles.push(`${item.role} (accelerator ${item.accelerator ?? 'native'})`)
        const orig = item.click
        item.click = (...a) => {
          spy[item.role === 'undo' ? 'menuUndo' : 'menuRedo']++
          return orig.apply(item, a)
        }
      }
      if (item.submenu) walk(item.submenu)
    }
  }
  if (menu) walk(menu)
  console.log(menu ? `default application menu present; undo/redo items: ${roles.join(', ') || 'none'}` : 'NO application menu')
  for (const m of ['undo', 'redo']) {
    const orig = wc[m].bind(wc)
    wc[m] = () => {
      spy[m === 'undo' ? 'nativeUndo' : 'nativeRedo']++
      return orig()
    }
  }
  const spyNow = () => ({ ...spy })

  // ---- input helpers ------------------------------------------------------------------------------------------------------
  const press = async (keyCode, modifiers = []) => {
    wc.sendInputEvent({ type: 'keyDown', keyCode, modifiers })
    wc.sendInputEvent({ type: 'keyUp', keyCode, modifiers })
    await sleep(160)
  }
  const ctrlZ = () => press('Z', ['control'])
  const ctrlShiftZ = () => press('Z', ['control', 'shift'])
  const ctrlY = () => press('Y', ['control'])
  const realClick = async (selector, text) => {
    const r = JSON.parse(await js(`(() => { const all = [...document.querySelectorAll(${JSON.stringify(selector)})]; const el = ${text === undefined ? 'all[0]' : `all.find((b) => b.textContent.trim() === ${JSON.stringify(text)})`}; if (!el) return 'null'; el.scrollIntoView({ block: 'center' }); const r = el.getBoundingClientRect(); return JSON.stringify({ x: r.x + r.width / 2, y: r.y + r.height / 2 }) })()`))
    if (!r) throw new Error(`click target missing: ${selector} ${text ?? ''}`)
    const x = Math.round(r.x)
    const y = Math.round(r.y)
    wc.sendInputEvent({ type: 'mouseMove', x, y })
    wc.sendInputEvent({ type: 'mouseDown', x, y, button: 'left', clickCount: 1 })
    wc.sendInputEvent({ type: 'mouseUp', x, y, button: 'left', clickCount: 1 })
    await sleep(250)
  }
  const clickText = (text, within = 'button') => js(`(() => { const b = [...document.querySelectorAll(${JSON.stringify(within)})].find((b) => b.textContent.trim() === ${JSON.stringify(text)} || (b.getAttribute('role') === 'tab' && b.textContent.trim().startsWith(${JSON.stringify(text)}))); if (!b) return 'missing'; b.click(); return 'ok' })()`)
  const setSelect = (selector, value) => js(`(() => { const s = document.querySelector(${JSON.stringify(selector)}); if (!s) return 'missing'; Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(s, ${JSON.stringify(value)}); s.dispatchEvent(new Event('change', { bubbles: true })); return 'ok' })()`)
  const dropField = (shelfIndex, field) =>
    js(`(() => { const el = document.querySelectorAll('.shelves label.shelf, .shelves .shelf.multi')[${shelfIndex}]; if (!el) return 'missing'; const dt = new DataTransfer(); dt.setData('text/plain', ${JSON.stringify(field)}); for (const t of ['dragover', 'drop']) el.dispatchEvent(new DragEvent(t, { bubbles: true, cancelable: true, dataTransfer: dt })); return 'ok' })()`)

  const dom = () =>
    js(`(() => {
      const txt = (el) => (el ? el.textContent.trim().replace(/\\s+/g, ' ') : null)
      const undoBtn = document.querySelector('#undo-button')
      const redoBtn = document.querySelector('#redo-button')
      return JSON.stringify({
        tab: txt(document.querySelector('.tabs [aria-selected=true]'))?.replace(/\\s*\\d+$/, ''),
        title: document.title,
        dirty: document.title.startsWith('•'),
        active: txt(document.querySelector('.dataset-list li.active .ds-name')),
        datasets: [...document.querySelectorAll('.dataset-list li .ds-name')].map(txt),
        chart: txt(document.querySelector('.chart-types button.active')),
        shelves: [...document.querySelectorAll('.shelves label.shelf')].map((l) => [txt(l.querySelector('.shelf-label')), l.querySelector('select')?.value ?? '']),
        filters: [...document.querySelectorAll('.explore .filter-bar .chip')].map((c) => txt(c).replace(/ ×$/, '')),
        opacity: document.querySelector('.opacity-slider')?.value ?? null,
        opacityLabel: txt(document.querySelector('.opacity-slider')?.closest('label')),
        cards: [...document.querySelectorAll('.dash-item')].map((c) => ({ id: c.getAttribute('data-item'), cls: c.className.replace(/\\s+/g, ' '), title: c.querySelector('.title-input')?.value ?? c.querySelector('.text-input')?.value ?? null, w: c.getAttribute('data-cols') === '12' ? 'Full' : c.getAttribute('data-cols') === '6' ? 'Half' : c.getAttribute('data-cols') })),
        undo: { label: undoBtn?.getAttribute('aria-label'), title: undoBtn?.getAttribute('title'), disabled: undoBtn?.getAttribute('aria-disabled') === 'true' },
        redo: { label: redoBtn?.getAttribute('aria-label'), title: redoBtn?.getAttribute('title'), disabled: redoBtn?.getAttribute('aria-disabled') === 'true' },
        live: txt(document.querySelector('.sr-only-live'))?.replace(/\\u200b/g, ''),
        busy: [...document.querySelectorAll('button')].some((b) => b.textContent.trim() === 'Loading…'),
        popover: !!document.querySelector('.popover'),
        dialog: !!document.querySelector('.modal, .join-dialog'),
        focusTag: document.activeElement?.tagName ?? null
      })
    })()`).then(JSON.parse)
  /** The part of dom() that undo changes: for comparing "nothing happened". */
  const doc = (d) => JSON.stringify({ chart: d.chart, shelves: d.shelves, filters: d.filters, opacity: d.opacity, cards: d.cards.map((c) => [c.id, c.title, c.w]), active: d.active, tab: d.tab })

  // ---- restart: the session comes back as it was left --------------------------------------------------------------------
  if (mode === 'restart') {
    const exp = JSON.parse(readFileSync(expectedFile, 'utf8'))
    check(await until(async () => (await dom()).datasets.length >= 1 && (await dom()).cards.length + 1 > 0 && !(await dom()).busy, 30000, 'session restore'), 'the session restored on start')
    await sleep(2500)
    await clickText('Explore')
    await sleep(1500)
    const d = await dom()
    console.log(JSON.stringify({ chart: d.chart, cards: d.cards.map((c) => c.title), undo: d.undo, redo: d.redo }))
    check(d.chart === exp.chart, `Explore shows the chart that was on screen when the app closed (after undo): ${d.chart} (expected ${exp.chart})`)
    check(JSON.stringify(d.shelves) === JSON.stringify(exp.shelves), `the shelves match: ${JSON.stringify(d.shelves)}`)
    await clickText('Dashboard')
    await sleep(1200)
    const dd = await dom()
    check(JSON.stringify(dd.cards.map((c) => c.title)) === JSON.stringify(exp.pinTitles), `the dashboard cards are in the saved order: ${JSON.stringify(dd.cards.map((c) => c.title))}`)
    check(d.undo.disabled && dd.undo.disabled && dd.redo.disabled, `Undo and Redo are greyed out after the restart (history is session-only): undo ${dd.undo.title}, redo ${dd.redo.title}`)
    const before = doc(dd)
    await ctrlZ()
    check(doc(await dom()) === before, 'Ctrl+Z after the restart changes nothing')
    await shot('01-after-restart', 300)
    await finish()
    return
  }

  async function finish() {
    rmSync(bigFile, { force: true })
    await sleep(Number(process.env.SIGHTLINE_CAPTURE_EXIT_WAIT) || 1500)
    if (skipped.length) console.log(`${skipped.length} check(s) skipped: ${JSON.stringify(skipped)}`)
    console.log(failures.length ? `${failures.length} check(s) failed: ${JSON.stringify(failures)}` : 'all checks passed')
    app.exit(failures.length ? 1 : 0)
  }

  // ---- 0. the example data loads ------------------------------------------------------------------------------------------
  check(await until(async () => (await dom()).datasets.length === 1 && !(await dom()).busy, 60000, 'data load'), 'the example file loaded')
  await sleep(800)
  await clickText('Explore')
  await sleep(1500)
  const other = async (current) => ['Line', 'Bar', 'Scatter'].find((t) => t !== current)

  if (mode === 'cap') {
    await sleep(500)
    for (let i = 0; i < 101; i++) {
      await clickText(i % 2 === 0 ? 'Line' : 'Bar')
      await sleep(70)
    }
    await sleep(500)
    let steps = 0
    while (!(await dom()).undo.disabled && steps < 200) {
      await ctrlZ()
      steps++
    }
    check(steps === 100, `101 edits: exactly 100 undos are possible (${steps})`)
    await finish()
    return
  }

  // ---- 1. Explore: chart type, a field on X, a filter; three undos, three redos ------------------------------------------
  const d0 = await dom()
  console.log(JSON.stringify({ chart: d0.chart, shelves: d0.shelves, undo: d0.undo, redo: d0.redo }))
  check(d0.undo.disabled && d0.redo.disabled && d0.undo.title === 'Nothing to undo' && d0.redo.title === 'Nothing to redo', `a fresh session has nothing to undo or redo: "${d0.undo.title}" / "${d0.redo.title}"`)
  await shot('01-explore-initial')
  const s0 = doc(d0)
  const target = await other(d0.chart)
  await clickText(target)
  await sleep(500)
  const s1 = doc(await dom())
  check(s1 !== s0, `chart type changed to ${target}`)
  await dropField(0, 'Primary Type')
  await sleep(500)
  const d2 = await dom()
  const s2 = doc(d2)
  check(s2 !== s1, `Primary Type dropped on the first shelf: ${JSON.stringify(d2.shelves)}`)
  // a filter: Primary Type = first value
  await clickText('+ Add filter')
  await until(async () => (await dom()).popover, 3000, 'filter popover')
  await setSelect('.popover select', 'Primary Type')
  await until(() => js(`document.querySelectorAll('.popover .value-list input[type=checkbox]').length > 0`), 8000, 'filter values')
  await js(`document.querySelector('.popover .value-list input[type=checkbox]').click()`)
  await sleep(200)
  await clickText('Apply')
  await sleep(800)
  const d3 = await dom()
  const s3 = doc(d3)
  check(d3.filters.length === 1, `a filter was added: ${JSON.stringify(d3.filters)}`)
  check(d3.undo.label === 'Undo Add filter' && /Add filter/.test(d3.undo.title ?? ''), `the Undo button names the step: "${d3.undo.label}" / "${d3.undo.title}"`)
  await shot('02-explore-three-edits')
  await js('document.activeElement && document.activeElement.blur()')
  await ctrlZ()
  const u1 = await dom()
  check(doc(u1) === s2, `Ctrl+Z #1 removed the filter: ${JSON.stringify(u1.filters)}; button now "${u1.undo.label}"; redo "${u1.redo.label}"`)
  check(u1.live === 'Undid Add filter', `the polite live region announced it: "${u1.live}"`)
  await ctrlZ()
  check(doc(await dom()) === s1, 'Ctrl+Z #2 took the field off the shelf')
  await ctrlZ()
  const u3 = await dom()
  check(doc(u3) === s0, `Ctrl+Z #3 restored the first chart type: ${u3.chart}`)
  await shot('03-explore-undone-three')
  check(u3.undo.disabled && !u3.redo.disabled, `Undo is greyed out, Redo names the next step: "${u3.redo.label}"`)
  await ctrlShiftZ()
  check(doc(await dom()) === s1, 'Ctrl+Shift+Z re-applied the chart type')
  await ctrlY()
  check(doc(await dom()) === s2, 'Ctrl+Y re-applied the field')
  await ctrlShiftZ()
  const r3 = await dom()
  check(doc(r3) === s3, 'Ctrl+Shift+Z re-applied the filter')
  await shot('04-explore-redone-three')
  // leave a clean state to continue: undo the filter and the field so the chart is Line/Bar with no field
  await ctrlZ()
  await ctrlZ()

  // ---- 2. the opacity slider: one drag is one step -------------------------------------------------------------------------
  await clickText('Bubble')
  await sleep(1200)
  const o0 = await dom()
  check(o0.opacity !== null, `Bubble shows the opacity slider: ${o0.opacityLabel}`)
  const rect = JSON.parse(await js(`JSON.stringify(document.querySelector('.opacity-slider').getBoundingClientRect())`))
  const y = Math.round(rect.y + rect.height / 2)
  const x0 = Math.round(rect.x + rect.width * 0.1)
  const x1 = Math.round(rect.x + rect.width * 0.9)
  wc.sendInputEvent({ type: 'mouseMove', x: x0, y })
  wc.sendInputEvent({ type: 'mouseDown', x: x0, y, button: 'left', clickCount: 1 })
  const t0 = Date.now()
  for (let i = 0; i <= 24; i++) {
    wc.sendInputEvent({ type: 'mouseMove', x: Math.round(x0 + ((x1 - x0) * i) / 24), y, modifiers: ['leftButtonDown'] })
    await sleep(80)
  }
  wc.sendInputEvent({ type: 'mouseUp', x: x1, y, button: 'left', clickCount: 1 })
  await sleep(500)
  const o1 = await dom()
  console.log(`dragged for ${Date.now() - t0} ms: ${o0.opacityLabel} -> ${o1.opacityLabel}`)
  check(o1.opacity !== o0.opacity, 'the slider moved')
  check(o1.undo.label === 'Undo Change bubble opacity', `one step named: "${o1.undo.label}"`)
  await shot('05-opacity-after-drag')
  await js('document.activeElement && document.activeElement.blur()')
  await ctrlZ()
  const o2 = await dom()
  check(o2.opacity === o0.opacity && o2.chart === 'Bubble', `one Ctrl+Z returned the whole drag: ${o2.opacityLabel}, still ${o2.chart}`)
  check(o2.undo.label === 'Undo Change chart type', `the next step is the chart type, not more slider steps: "${o2.undo.label}"`)
  await ctrlZ()
  check((await dom()).chart === target, `the chart type before Bubble is back: ${(await dom()).chart}`)

  // ---- 3. dashboard: pin two charts, reorder by drag, Full width, a title -------------------------------------------------
  await clickText('Pin to dashboard')
  await sleep(1500)
  const p1 = await dom()
  check(p1.tab === 'Dashboard' && p1.cards.length === 1, 'the first chart is pinned')
  await clickText('Explore')
  await sleep(900)
  await clickText('Scatter')
  await sleep(600)
  await clickText('Pin to dashboard')
  await sleep(1500)
  const p2 = await dom()
  check(p2.cards.length === 2, `two pins: ${JSON.stringify(p2.cards.map((c) => c.title))}`)
  const order0 = p2.cards.map((c) => c.id)
  // drag the second card before the first (the HTML5 events the app listens for)
  await js(`(() => { window.__dt = new DataTransfer(); document.querySelectorAll('.dash-item')[1].querySelector('.drag-handle').dispatchEvent(new DragEvent('dragstart', { bubbles: true, cancelable: true, dataTransfer: window.__dt })) })()`)
  await sleep(250)
  await js(`(() => { const t = document.querySelectorAll('.dash-item')[0]; const r = t.getBoundingClientRect(); const o = { bubbles: true, cancelable: true, dataTransfer: window.__dt, clientX: r.left + 5, clientY: r.top + 5 }; t.dispatchEvent(new DragEvent('dragover', o)) })()`)
  await sleep(250)
  await js(`(() => { const t = document.querySelectorAll('.dash-item')[0]; const r = t.getBoundingClientRect(); t.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: window.__dt, clientX: r.left + 5, clientY: r.top + 5 })); document.querySelectorAll('.dash-item')[1]?.querySelector('.drag-handle')?.dispatchEvent(new DragEvent('dragend', { bubbles: true })) })()`)
  await sleep(500)
  const p3 = await dom()
  check(p3.cards[0].id === order0[1] && p3.cards[1].id === order0[0], 'dragging the second card to the front reordered the dashboard')
  // a one-place move cannot say which of the two cards moved, so the step gets a neutral name
  check(/Reorder dashboard/.test(p3.undo.label ?? ''), `the step is named: "${p3.undo.label}"`)
  // Full width on the first card
  // (the width is in the card's options menu; a card's `data-cols` is 12 when it is full width)
  await realClick(`.dash-item[data-item="${p3.cards[0].id}"] [data-control="more"]`)
  await setSelect(`.dash-item[data-item="${p3.cards[0].id}"] .card-options select`, '12')
  await sleep(500)
  await realClick(`.dash-item[data-item="${p3.cards[0].id}"] [data-control="more"]`)
  const p4 = await dom()
  check(p4.cards[0].w === 'Full', `first card is Full: ${p4.cards[0].w}`)
  // type a title (real text input events, one character every 60 ms)
  await realClick(`.dash-item[data-item="${p4.cards[0].id}"] .title-input`)
  await js(`document.activeElement.select()`)
  const typed = 'Crimes overview'
  for (const ch of typed) {
    wc.insertText(ch)
    await sleep(60)
  }
  await sleep(300)
  const p5 = await dom()
  check(p5.cards[0].title === typed, `typed a title: "${p5.cards[0].title}"`)
  check(/Rename chart/.test(p5.undo.label ?? ''), `the typing is one named step: "${p5.undo.label}"`)
  await shot('06-dashboard-edited', 300)
  const titleBefore = p4.cards[0].title
  await realClick('#undo-button')
  const q1 = await dom()
  check(q1.cards[0].title === titleBefore, `Undo (button) reverted all the typing at once: "${q1.cards[0].title}"`)
  await ctrlZ()
  const q2 = await dom()
  check(q2.cards[0].w !== 'Full' && q2.cards[0].id === p3.cards[0].id, `Ctrl+Z reverted Full (width ${q2.cards[0].w})`)
  await ctrlZ()
  const q3 = await dom()
  check(q3.cards[0].id === order0[0], 'Ctrl+Z reverted the reorder')
  await shot('07-dashboard-undone-three', 300)
  await ctrlZ()
  const q4 = await dom()
  check(q4.cards.length === 1, 'Ctrl+Z removed the second pin')
  await ctrlShiftZ()
  await ctrlShiftZ()
  await ctrlShiftZ()
  await ctrlShiftZ()
  const q5 = await dom()
  check(q5.cards.length === 2 && q5.cards[0].title === typed && q5.cards[0].w === 'Full', 'four redos brought the whole dashboard back')
  await shot('08-dashboard-redone', 300)

  // ---- 4. across tabs and datasets ---------------------------------------------------------------------------------------
  await clickText('Explore')
  await sleep(900)
  const a0 = await dom()
  const aTarget = await other(a0.chart)
  await clickText(aTarget)
  await sleep(500)
  const a1 = await dom()
  const nameA = a1.active
  // open a second file (not undoable), edit it, then undo from the Dashboard
  nextOpen = retail
  await realClick('#open-data')
  check(await until(async () => (await dom()).datasets.length === 2 && !(await dom()).busy, 30000, 'second file'), 'a second file opened')
  await sleep(800)
  const a2 = await dom()
  check(a2.undo.label === 'Undo Change chart type', `opening a file is not a history step; the earlier edit is still next: "${a2.undo.label}"`)
  await clickText('Explore')
  await sleep(1200)
  const b0 = await dom()
  const bTarget = await other(b0.chart)
  await clickText(bTarget)
  await sleep(600)
  const b1 = await dom()
  check(b1.chart === bTarget && b1.active !== nameA, `edited the Explore chart of ${b1.active}: ${b0.chart} -> ${b1.chart}`)
  await clickText('Dashboard')
  await sleep(900)
  await js('document.activeElement && document.activeElement.blur()')
  await ctrlZ()
  await sleep(500)
  const b2 = await dom()
  check(b2.tab === 'Explore' && b2.active === b1.active && b2.chart === b0.chart, `Ctrl+Z on the Dashboard jumped to Explore on ${b2.active} and reverted its chart: ${b2.tab}, ${b2.chart}`)
  await shot('09-undo-jumped-to-explore-b', 300)
  await clickText('Dashboard')
  await sleep(700)
  await ctrlZ()
  await sleep(600)
  const b3 = await dom()
  check(b3.tab === 'Explore' && b3.active === nameA && b3.chart === a0.chart, `the next Ctrl+Z went to dataset ${b3.active}, not the one on screen before: ${b3.chart} (was ${a0.chart})`)
  await shot('10-undo-jumped-to-explore-a', 300)
  await ctrlShiftZ()
  await ctrlShiftZ()
  await ctrlShiftZ()
  await sleep(300)

  // ---- 5. typing safety: text fields, the filter popover, the calculated-field dialog --------------------------------------
  await clickText('Dashboard')
  await sleep(700)
  await clickText('Add text')
  await sleep(600)
  const t0d = await dom()
  const textCard = t0d.cards.find((c) => c.title !== null && c.cls.includes('text')) ?? t0d.cards[t0d.cards.length - 1]
  await js(`document.querySelector('.dash-item[data-item="${textCard.id}"] textarea, .dash-item[data-item="${textCard.id}"] input.text-input')?.focus()`)
  for (const ch of 'native undo') {
    wc.insertText(ch)
    await sleep(40)
  }
  await sleep(300)
  const t1d = await dom()
  const typedText = t1d.cards.find((c) => c.id === textCard.id)?.title
  const spyBefore = spyNow()
  await ctrlZ()
  const t2d = await dom()
  const afterText = t2d.cards.find((c) => c.id === textCard.id)?.title
  check(typedText === 'native undo', `typed into the text block: "${typedText}"`)
  check(afterText !== typedText && t2d.cards.length === t1d.cards.length, `Ctrl+Z in the text block undid the typing natively ("${afterText}") and did not touch the dashboard (${t2d.cards.length} cards)`)
  check(t2d.undo.label === t1d.undo.label, `the app history was not used: "${t2d.undo.label}"`)
  const spyAfterText = spyNow()
  console.log('native undo calls while focused in the text block:', JSON.stringify({ nativeUndo: spyAfterText.nativeUndo - spyBefore.nativeUndo, menuUndo: spyAfterText.menuUndo - spyBefore.menuUndo }))
  await js('document.activeElement && document.activeElement.blur()')
  // the filter popover
  await clickText('Explore')
  await sleep(900)
  await clickText('+ Add filter')
  await until(async () => (await dom()).popover, 3000, 'filter popover')
  const f0 = await dom()
  await ctrlZ()
  await ctrlShiftZ()
  const f1 = await dom()
  check(f1.popover && doc(f1) === doc(f0) && f1.undo.label === f0.undo.label, 'Ctrl+Z and Ctrl+Shift+Z inside the open filter popover change nothing')
  // a non-text control with focus (the Field select) must not reach the hidden Edit menu's native undo either
  await js(`document.querySelector('.popover select')?.focus()`)
  await ctrlZ()
  await ctrlShiftZ()
  const f2 = await dom()
  check(f2.popover && doc(f2) === doc(f0) && f2.undo.label === f0.undo.label, 'Ctrl+Z with the popover Field select focused changes nothing')
  // focus lost to the page body (clicking the popover padding does this): the open popover still blocks app undo
  await js('document.activeElement && document.activeElement.blur()')
  await ctrlZ()
  await ctrlShiftZ()
  const f3 = await dom()
  check(f3.popover && doc(f3) === doc(f0) && f3.undo.label === f0.undo.label, 'Ctrl+Z with focus on the page body and the popover open changes nothing')
  await clickText('Cancel')
  await sleep(300)
  // the calculated-field dialog
  await clickText('+ New calculated field')
  await until(async () => (await dom()).dialog, 3000, 'calc dialog')
  const c0 = await dom()
  await ctrlZ()
  const c1 = await dom()
  check(c1.dialog && doc(c1) === doc(c0), 'Ctrl+Z inside the calculated-field dialog changes nothing')
  await js(`[...document.querySelectorAll('.modal button, [role=dialog] button')].find((b) => /^(Cancel|Close)$/.test(b.textContent.trim()))?.click()`)
  await sleep(400)

  // ---- 6. the hidden default Edit menu -----------------------------------------------------------------------------------
  // With focus on the page body (no text field), Ctrl+Z / Ctrl+Y must run the app's undo exactly once and must not also reach
  // the default menu's native undo/redo.
  await js('document.activeElement && document.activeElement.blur()')
  const m0 = spyNow()
  const e0 = await dom()
  await ctrlZ()
  const e1 = await dom()
  await ctrlY()
  const e2 = await dom()
  const m1 = spyNow()
  console.log('menu spy for Ctrl+Z, Ctrl+Y on the page body:', JSON.stringify({ before: m0, after: m1 }))
  check(doc(e1) !== doc(e0) || e1.undo.label !== e0.undo.label, `Ctrl+Z ran the app's undo once: "${e0.undo.label}" -> "${e1.undo.label}"`)
  check(e2.undo.label === e0.undo.label && e2.redo.label === e0.redo.label && e1.redo.label === `Redo ${e0.undo.label.replace(/^Undo /, '')}`, `Ctrl+Y redid exactly that one step (not double-handled); now on ${e2.tab}`)
  check(m1.menuUndo === m0.menuUndo && m1.menuRedo === m0.menuRedo && m1.nativeUndo === m0.nativeUndo && m1.nativeRedo === m0.nativeRedo, `the default Edit menu's Undo/Redo did not run (menu ${m1.menuUndo - m0.menuUndo}/${m1.menuRedo - m0.menuRedo}, native ${m1.nativeUndo - m0.nativeUndo}/${m1.nativeRedo - m0.nativeRedo})`)
  // control: where the renderer lets the key through (a text input), the native undo does run
  await clickText('Dashboard')
  await sleep(700)
  const ti = await js(`(() => { const i = document.querySelector('.title-input'); if (!i) return false; i.focus(); return true })()`)
  const m2 = spyNow()
  await ctrlZ()
  const m3 = spyNow()
  console.log('control (Ctrl+Z inside a text input):', JSON.stringify({ focusedInput: ti, nativeUndo: m3.nativeUndo - m2.nativeUndo, menuUndo: m3.menuUndo - m2.menuUndo }))
  await js('document.activeElement && document.activeElement.blur()')

  // ---- 7. while data loads the buttons are paused ------------------------------------------------------------------------
  const { DuckDBInstance } = require('@duckdb/node-api')
  const conn = await (await DuckDBInstance.create(':memory:')).connect()
  // The generated file only has to keep the import running for a couple of seconds (the checks below need ~1.5 s of "busy"), so
  // the default is 1.5M rows (~85 MB, deleted again at the end) instead of the 4M (~230 MB) it used to be. If the import still
  // wins the race on a faster machine, the two checks that need it are reported as SKIP, not FAIL; raise SIGHTLINE_CAPTURE_ROWS.
  const rows = Number(process.env.SIGHTLINE_CAPTURE_ROWS) > 0 ? Number(process.env.SIGHTLINE_CAPTURE_ROWS) : 1_500_000
  await conn.run(`COPY (SELECT i AS id, 'k' || (i % 977) AS grp, random() * 1000 AS a, random() AS b, 'long text value number ' || i AS note FROM range(${rows}) t(i)) TO '${bigFile.replace(/\\/g, '/')}' (HEADER)`)
  await clickText('Explore')
  await sleep(900)
  const pre = await dom()
  nextOpen = bigFile
  await realClick('#open-data')
  check(await until(async () => (await dom()).busy, 8000, 'busy'), 'a large import started')
  await sleep(300)
  const busy = await dom()
  // The checks below only mean something while the import is still running. On a fast machine (or a small file) it can finish
  // first; that is then reported as a SKIP with the reason, not as a failed check, and the rest of the script carries on.
  if (!busy.busy) {
    skip('while loading, Undo is greyed out and Ctrl+Z does nothing', 'the import finished before the first check; raise SIGHTLINE_CAPTURE_ROWS')
  } else {
    check(busy.undo.disabled && busy.redo.disabled && /unavailable while data is loading/.test(busy.undo.title ?? ''), `while loading, Undo is greyed out: "${busy.undo.title}" / "${busy.redo.title}"`)
    await shot('11-undo-paused-while-loading', 0)
    const mb = spyNow()
    // Stamp whether the import was still running both before and after the keys, so a finish in between cannot fail the check.
    const busyBefore = (await dom()).busy
    await ctrlZ()
    await ctrlShiftZ()
    const busy2 = await dom()
    if (!busyBefore || !busy2.busy) {
      skip('Ctrl+Z does nothing while loading', 'the import finished while the keys were being sent; raise SIGHTLINE_CAPTURE_ROWS')
    } else {
      check(doc(busy2) === doc(busy) && busy2.undo.label === pre.undo.label, `Ctrl+Z does nothing while loading (still busy: ${busy2.busy})`)
    }
    console.log('menu spy while busy:', JSON.stringify({ menuUndo: spy.menuUndo - mb.menuUndo, nativeUndo: spy.nativeUndo - mb.nativeUndo }))
  }
  check(await until(async () => !(await dom()).busy && (await dom()).datasets.length === 3, 120000, 'big import'), 'the large import finished')
  await sleep(1000)
  const after = await dom()
  check(!after.undo.disabled, `Undo is available again after loading: "${after.undo.label}"`)
  // closing a dataset forgets its history; close the big one so the session file stays small
  await realClick(`.dataset-list li:nth-child(3) .ds-close`)
  await sleep(1000)
  check((await dom()).datasets.length === 2, 'the large dataset was closed')
  rmSync(bigFile, { force: true })

  // ---- 8. autosave matches the screen; the unsaved mark follows undo -----------------------------------------------------
  await js(`[...document.querySelectorAll('.dataset-list li .ds-main')][0].click()`)
  await sleep(600)
  await clickText('Explore')
  await sleep(1200)
  await clickText('Save')
  await sleep(1200)
  const sv = await dom()
  check(!sv.dirty, `after Save the title has no unsaved mark: "${sv.title}"`)
  const base = await dom()
  await clickText(await other(base.chart))
  await sleep(500)
  await clickText('Scatter')
  await sleep(500)
  check((await dom()).dirty, 'two edits after saving: the title shows the unsaved mark')
  await js('document.activeElement && document.activeElement.blur()')
  await ctrlZ()
  await ctrlZ()
  await sleep(500)
  const un = await dom()
  check(un.chart === base.chart && !un.dirty, `undoing back to the saved state clears the mark: "${un.title}"`)
  await clickText('Scatter')
  await sleep(500)
  await clickText('Line')
  await sleep(500)
  await js('document.activeElement && document.activeElement.blur()')
  await ctrlZ()
  await sleep(1400)
  const fin = await dom()
  await clickText('Dashboard')
  await sleep(900)
  const finDash = await dom()
  await clickText('Explore')
  await sleep(900)
  const session = JSON.parse(readFileSync(join(sessionDir, 'last-session.sightline'), 'utf8'))
  const saved = session.datasets.find((x) => x.spec) ?? session.datasets[0]
  const activeEntry = session.datasets.find((x) => x.id === session.activeDataset) ?? saved
  console.log('autosaved session:', JSON.stringify({ activeTab: session.activeTab, activeDataset: session.activeDataset, chart: activeEntry.spec.chart, pins: (session.pins ?? []).map((p) => p.title ?? p.text) }))
  const screenChart = { Bar: 'bar', Line: 'line', Scatter: 'scatter', Bubble: 'bubble' }[fin.chart]
  check(activeEntry.spec.chart === screenChart, `the autosaved chart (${activeEntry.spec.chart}) is the one on screen after the undo (${fin.chart})`)
  check(JSON.stringify((session.pins ?? []).map((p) => p.title ?? p.text)) === JSON.stringify(finDash.cards.map((c) => c.title)), 'the autosaved dashboard order matches the screen')
  writeFileSync(expectedFile, JSON.stringify({ chart: fin.chart, shelves: fin.shelves, pinTitles: finDash.cards.map((c) => c.title) }))
  await shot('12-final-state', 300)
  await finish()
}).catch((e) => {
  console.log('FAIL the capture script stopped:', e)
  app.exit(1)
})
