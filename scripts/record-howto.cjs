// Dev tool: drives the built app through a guided tour and records it.
//   * frames/        every frame of the tour (JPEG) plus frames.txt, an ffmpeg concat list with real timings
//   * stills/        clean full-window screenshots (no cursor or caption) for the README
// The video itself is encoded by scripts/encode-howto.mjs (needs ffmpeg; see the header of that file).
//
// The tour fakes nothing in the app: it clicks real buttons, drags real fields and answers the native file
// dialogs with fixed paths. A cursor and a caption are drawn on top of the page so a viewer can follow along;
// they are hidden for the stills.
//
// Usage: electron scripts/record-howto.cjs <data-file> <out-dir>
// The Chicago crimes export (see the README) is the intended data file: the tour uses its column names.
const { app, BrowserWindow, dialog, nativeTheme } = require('electron')
const { writeFileSync, mkdirSync, rmSync } = require('node:fs')
const { join, resolve } = require('node:path')

const dataFile = resolve(process.argv[2])
const outDir = resolve(process.argv[3])
const framesDir = join(outDir, 'frames')
const stillsDir = join(outDir, 'stills')
rmSync(framesDir, { recursive: true, force: true })
mkdirSync(framesDir, { recursive: true })
mkdirSync(stillsDir, { recursive: true })
process.argv.splice(2) // the app must not see our arguments as files to open
// Own profile and session folder: the app restores and autosaves the last session, which must not touch the real one.
app.setPath('userData', join(outDir, 'profile'))
process.env.SIGHTLINE_SESSION_DIR = join(outDir, 'session')
rmSync(process.env.SIGHTLINE_SESSION_DIR, { recursive: true, force: true })
mkdirSync(process.env.SIGHTLINE_SESSION_DIR, { recursive: true })
const workspacePath = join(outDir, 'chicago-crimes.sightline')
rmSync(workspacePath, { force: true })
// The native dialogs cannot be driven from a script; answer them with fixed paths.
dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [dataFile] })
dialog.showSaveDialog = async () => ({ canceled: false, filePath: workspacePath })
require('../out/main/index.js')

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const W = 1440
const H = 900

app.whenReady().then(async () => {
  await sleep(500)
  const win = BrowserWindow.getAllWindows()[0]
  win.setContentSize(W, H)
  win.center()
  const js = (code) => win.webContents.executeJavaScript(code)
  nativeTheme.themeSource = 'light'

  // ---- recording -----------------------------------------------------------------------------------------
  const frames = []
  let recording = false
  let loop = null
  let n = 0
  const grab = async () => {
    while (recording) {
      const t = Date.now()
      const img = await win.webContents.capturePage()
      const file = `f${String(n++).padStart(6, '0')}.jpg`
      writeFileSync(join(framesDir, file), img.toJPEG(88))
      frames.push({ file, t })
      await sleep(Math.max(0, 50 - (Date.now() - t))) // about 20 frames a second is plenty for a screen tour
    }
  }
  const start = () => {
    recording = true
    loop = grab()
  }
  const stop = async () => {
    recording = false
    await loop
  }
  /** A cut in the video: used while something slow runs, so the viewer is not left watching a progress message. */
  const cut = async (work) => {
    await stop()
    await work()
    start()
  }
  const finish = () => {
    // Durations come from the real timestamps, but a gap longer than 1.5 s is a cut and is shown for 0.3 s.
    const lines = []
    frames.forEach((f, i) => {
      const next = frames[i + 1]
      let d = next ? (next.t - f.t) / 1000 : 1.5
      if (d > 1.5) d = 0.3
      lines.push(`file '${f.file}'`, `duration ${d.toFixed(3)}`)
    })
    if (frames.length) lines.push(`file '${frames[frames.length - 1].file}'`) // the concat demuxer ignores the last duration
    writeFileSync(join(framesDir, 'frames.txt'), lines.join('\n') + '\n')
    console.log('frames', frames.length)
  }

  // ---- overlay: cursor + caption -----------------------------------------------------------------------------
  await js(`(() => {
    const cur = document.createElement('div')
    cur.id = 'sl-cursor'
    cur.innerHTML = '<svg width="26" height="26" viewBox="0 0 24 24"><path d="M3 2l7.5 19 2.7-7.8L21 10.5z" fill="#fff" stroke="#111" stroke-width="1.6" stroke-linejoin="round"/></svg>'
    Object.assign(cur.style, { position: 'fixed', left: '0', top: '0', zIndex: '2147483647', pointerEvents: 'none', transform: 'translate(-60px, 1000px)', transition: 'transform 700ms cubic-bezier(.4,0,.2,1)', filter: 'drop-shadow(0 2px 3px rgba(0,0,0,.35))' })
    const cap = document.createElement('div')
    cap.id = 'sl-caption'
    Object.assign(cap.style, { position: 'fixed', left: '50%', bottom: '26px', transform: 'translateX(-50%)', zIndex: '2147483646', pointerEvents: 'none', background: 'rgba(17,24,39,.92)', color: '#fff', font: '600 22px/1.3 "Segoe UI", system-ui, sans-serif', padding: '12px 24px', borderRadius: '12px', boxShadow: '0 6px 24px rgba(0,0,0,.3)', opacity: '0', transition: 'opacity 250ms', maxWidth: '1100px', textAlign: 'center' })
    document.body.append(cur, cap)
    window.__slHide = (hide) => { cur.style.visibility = cap.style.visibility = hide ? 'hidden' : 'visible' }
    window.__slCaption = (text) => { cap.style.opacity = text ? '1' : '0'; if (text) cap.textContent = text }
    window.__slMove = (x, y, ms) => { cur.style.transition = 'transform ' + ms + 'ms cubic-bezier(.4,0,.2,1)'; cur.style.transform = 'translate(' + x + 'px,' + y + 'px)' }
    window.__slRipple = (x, y) => {
      const r = document.createElement('div')
      Object.assign(r.style, { position: 'fixed', left: x - 18 + 'px', top: y - 18 + 'px', width: '36px', height: '36px', borderRadius: '50%', border: '3px solid #2563eb', zIndex: '2147483645', pointerEvents: 'none' })
      document.body.append(r)
      r.animate([{ transform: 'scale(.3)', opacity: 1 }, { transform: 'scale(1.6)', opacity: 0 }], { duration: 450, easing: 'ease-out' }).onfinish = () => r.remove()
    }
  })()`)

  const caption = async (text, hold = 0) => {
    await js(`window.__slCaption(${JSON.stringify(text)})`)
    if (hold) await sleep(hold)
  }
  const hold = (ms) => sleep(ms)
  /** A clean screenshot: overlay hidden, then restored. */
  const still = async (name) => {
    const was = recording
    if (was) await stop() // the video pauses for the shot instead of flickering
    await js('window.__slHide(true)')
    await sleep(350)
    writeFileSync(join(stillsDir, `${name}.png`), (await win.webContents.capturePage()).toPNG())
    await js('window.__slHide(false)')
    console.log('still', name)
    if (was) start()
  }

  // ---- finding and driving elements --------------------------------------------------------------------------
  // `find` is a JS expression that evaluates to an element in the page.
  const rectOf = (find) =>
    js(`(() => { const el = ${find}; if (!el) return null; el.scrollIntoView({ block: 'nearest', inline: 'nearest' }); const r = el.getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width, h: r.height } })()`)
  const must = async (find) => {
    const r = await rectOf(find)
    if (!r) throw new Error('not found: ' + find)
    return r
  }
  const moveTo = async (x, y, ms = 750) => {
    await js(`window.__slMove(${x}, ${y}, ${ms})`)
    await sleep(ms + 80)
  }
  /** Move the cursor onto an element, click it with a ripple, and let the page settle. */
  const click = async (find, { at = [0.5, 0.5], settle = 600, ms } = {}) => {
    const r = await must(find)
    const x = r.x + r.w * at[0]
    const y = r.y + r.h * at[1]
    await moveTo(x, y, ms)
    await js(`window.__slRipple(${x}, ${y})`)
    await sleep(120)
    const ok = await js(`(() => { const el = ${find}; if (!el) return false; el.click(); return true })()`)
    if (!ok) throw new Error('vanished before click: ' + find)
    await sleep(settle)
  }
  const byText = (selector, text, exact = true) =>
    `[...document.querySelectorAll(${JSON.stringify(selector)})].find((e) => e.textContent.trim()${exact ? ' === ' + JSON.stringify(text) : '.startsWith(' + JSON.stringify(text) + ')'})`
  const tab = (name) => click(byText('.tabs [role=tab]', name, false))
  /** The theme switch lives in the sidebar's Appearance popover: open it, pick the mode, close it again. */
  const setTheme = async (label, settle = 1500) => {
    const toggle = `document.querySelector('.settings-toggle')`
    await click(toggle, { settle: 500 })
    await click(byText('.settings-panel [role=radio]', label), { settle })
    await click(toggle, { settle: 400 })
  }
  const chartType = (name) => click(byText('.chart-types button', name))
  const shelfSelect = (label) => `[...document.querySelectorAll('.shelf')].find((s) => s.querySelector('.shelf-label')?.textContent.trim().startsWith(${JSON.stringify(label)}))?.querySelector('select')`
  /** Pick a value in a <select> (the native list cannot be recorded, so the value just changes). */
  const choose = async (find, value, settle = 900) => {
    const r = await must(find)
    await moveTo(r.x + r.w * 0.6, r.y + r.h / 2)
    await js(`window.__slRipple(${r.x + r.w * 0.6}, ${r.y + r.h / 2})`)
    await sleep(350)
    const res = await js(`(() => { const s = ${find}; Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(s, ${JSON.stringify(value)}); s.dispatchEvent(new Event('change', { bubbles: true })); return s.value })()`)
    if (res !== value) throw new Error(`"${value}" is not offered by ${find} (got "${res}")`)
    await sleep(settle)
  }
  /** Drag a field from the list onto a shelf with real drag events, moving the cursor along the way. */
  const drag = async (field, shelfLabel, settle = 1200) => {
    const from = `[...document.querySelectorAll('.field-item')].find((e) => e.querySelector('.name')?.textContent === ${JSON.stringify(field)})`
    const to = `[...document.querySelectorAll('.shelf')].find((s) => s.querySelector('.shelf-label')?.textContent.trim().startsWith(${JSON.stringify(shelfLabel)}))`
    const a = await must(from)
    await moveTo(a.x + a.w / 2, a.y + a.h / 2)
    await sleep(250)
    const ev = (find, type) => js(`(() => { window.__dt = window.__dt || new DataTransfer(); const el = ${find}; const r = el.getBoundingClientRect(); el.dispatchEvent(new DragEvent(${JSON.stringify(type)}, { bubbles: true, cancelable: true, dataTransfer: window.__dt, clientX: r.left + r.width / 2, clientY: r.top + r.height / 2 })) })()`)
    await js('window.__dt = new DataTransfer()')
    await ev(from, 'dragstart')
    const b = await must(to)
    await moveTo(b.x + b.w / 2, b.y + b.h / 2, 1000)
    await ev(to, 'dragover')
    await sleep(350)
    await ev(to, 'drop')
    await ev(from, 'dragend')
    await sleep(settle)
  }
  const setValue = (find, text) =>
    js(`(() => { const el = ${find}; Object.getOwnPropertyDescriptor(el.constructor.prototype, 'value').set.call(el, ${JSON.stringify(text)}); el.dispatchEvent(new Event('input', { bubbles: true })) })()`)
  const typeInto = async (find, text, perChar = 110) => {
    for (let i = 1; i <= text.length; i++) {
      await setValue(find, text.slice(0, i))
      await sleep(perChar)
    }
  }
  const scroll = async (find, top, ms = 1200) => {
    await js(`(() => { const el = ${find}; el.scrollTo({ top: ${top}, behavior: 'smooth' }) })()`)
    await sleep(ms)
  }
  /** A real mouse click inside the window (for canvas charts), with the fake cursor moved there first. */
  const mouseClick = async (x, y, settle = 900) => {
    await moveTo(x, y)
    win.webContents.sendInputEvent({ type: 'mouseMove', x, y })
    await sleep(500)
    await js(`window.__slRipple(${x}, ${y})`)
    win.webContents.sendInputEvent({ type: 'mouseDown', x, y, button: 'left', clickCount: 1 })
    win.webContents.sendInputEvent({ type: 'mouseUp', x, y, button: 'left', clickCount: 1 })
    await sleep(settle)
  }
  const canvasRect = () => must(`document.querySelector('.chart-card canvas')`)
  const waitFor = async (cond, timeout = 120000) => {
    const t0 = Date.now()
    while (Date.now() - t0 < timeout) {
      if (await js(`Boolean(${cond})`)) return
      await sleep(250)
    }
    throw new Error('timed out waiting for ' + cond)
  }
  const chartDrawn = () => waitFor(`document.querySelector('.chart-card canvas') && !document.querySelector('.chart-card .chart-msg')`, 60000)

  // ================================================ the tour ================================================
  try {
    await sleep(2500)
    start()

    // 1. Welcome and open
    await caption('Sightline: explore any data file, no setup', 3200)
    await still('01-welcome')
    await caption('Open a file: CSV, Excel, Parquet or JSON. You can also drag one onto the window.')
    await click(byText('button', 'Open data…', false), { settle: 300 })
    await caption('Loading 211,333 rows…')
    await cut(() => waitFor(`document.querySelector('.tabs [aria-selected=true]')?.textContent.startsWith('Profile') && !document.querySelector('.sidebar .btn.primary[disabled]')`))
    await hold(1500)

    // 2. Profile
    await caption('Profile: every column at a glance. Type, missing values, distribution and top values.', 1800)
    await still('02-profile')
    await scroll(`document.querySelector('.content')`, 700, 1800)
    await scroll(`document.querySelector('.content')`, 1500, 1800)
    await scroll(`document.querySelector('.content')`, 0, 1200)

    // Reorder the cards: drag one by its grip onto the right half of another (real drag events, as `drag` does for fields).
    await caption('Drag a card by its handle to put the columns in the order you want.')
    {
      const handle = (i) => `document.querySelectorAll('.col-card .drag-handle')[${i}]`
      const target = `document.querySelectorAll('.col-card')[2]`
      const a = await must(handle(0))
      await moveTo(a.x + a.w / 2, a.y + a.h / 2)
      await sleep(250)
      const ev = (find, type, fx = 0.5) => js(`(() => { const el = ${find}; const r = el.getBoundingClientRect(); el.dispatchEvent(new DragEvent(${JSON.stringify(type)}, { bubbles: true, cancelable: true, dataTransfer: window.__dt, clientX: r.left + r.width * ${fx}, clientY: r.top + r.height / 2 })) })()`)
      await js('window.__dt = new DataTransfer()')
      await ev(handle(0), 'dragstart')
      const b = await must(target)
      await moveTo(b.x + b.w * 0.8, b.y + 120, 1000)
      await ev(target, 'dragover', 0.8)
      await hold(1600) // the dimmed card and the blue marker on the edge it would land beside
      await ev(target, 'drop', 0.8)
      await ev(handle(0), 'dragend')
      await hold(1200)
    }
    await caption('A "Reset card order" button appears once the cards are not in the file\'s order.', 1500)
    await click(byText('.col-order-bar button', 'Reset card order'), { settle: 1200 })

    // 3. Data
    await tab('Data')
    await caption('Data: browse every row. Sort by a column, or search all columns at once.', 1800)
    await click(byText('.data-grid th .th-sort .th-name', 'Primary Type'), { settle: 1400 })
    await still('03-data')
    await click(`document.querySelector('.data-search')`, { settle: 300 })
    await typeInto(`document.querySelector('.data-search')`, 'burglary')
    await hold(1600)
    await setValue(`document.querySelector('.data-search')`, '')
    await hold(700)
    // Columns menu: hide a column, pin another so it stays put while the table scrolls sideways; then compact rows.
    await caption('Columns: hide the ones you do not need and pin the ones to keep in view.')
    await click(byText('.cols-wrap > button', 'Columns', false), { settle: 600 })
    await click(`document.querySelector('.cols-menu [aria-label="Pin Primary Type to the left"]')`, { settle: 600 })
    await click(byText('.cols-menu .cols-name', 'Case Number'), { settle: 900 })
    await still('16-data-columns')
    await click(byText('.cols-menu button', 'Reset'), { settle: 500 })
    await click(byText('.cols-wrap > button', 'Columns', false), { settle: 500 })
    await caption('Switch to compact rows to fit more of the table on screen.')
    await click(byText('.segmented button', 'Compact'), { settle: 1500 })
    await click(byText('.segmented button', 'Comfortable'), { settle: 800 })

    // 4. Explore: bar chart, drill-down and filters
    // The "What drives it?" panel needs a real measure; until the calculated field exists it would rank sums of IDs,
    // so it is hidden (Explore forgets that whenever the tab is left, hence the repeated calls).
    const hideDrivers = async () => {
      if (await js(`Boolean(${byText('button', 'Hide drivers')})`)) await click(byText('button', 'Hide drivers'), { settle: 500 })
    }
    const pin = async (what, { drivers = false } = {}) => {
      await caption(`Pin it to the dashboard: ${what}`)
      await click(byText('button', 'Pin to dashboard'), { settle: 1800 })
      await caption('Pinned charts collect on the Dashboard tab.', 1800)
      await tab('Explore')
      if (!drivers) await hideDrivers()
    }
    await tab('Explore')
    await hideDrivers()
    await caption('Explore: drag fields onto shelves to build a chart.', 1500)
    await chartType('Bar')
    await drag('Primary Type', 'X')
    await caption('Y counts records unless you drag a measure onto it.')
    await choose(shelfSelect('Y'), '')
    await chartDrawn()
    await caption('Bar chart: how many crimes of each type. Click a bar to drill into it.')
    await hold(1800)
    await still('04-explore-bar')

    const c = await canvasRect()
    await mouseClick(c.x + 265, c.y + 22) // the THEFT bar, the longest
    await caption('Clicking THEFT added a filter. Add more with + Add filter.')
    await hold(1500)
    await still('05-explore-drill')
    await click(byText('.filter-bar button', '+ Add filter'), { settle: 700 })
    await choose(`document.querySelector('.popover select')`, 'Arrest', 600)
    await waitFor(`document.querySelector('.popover .check')`, 10000)
    await click(byText('.popover .check', 'true'), { settle: 500 })
    await still('06-explore-filter')
    await click(byText('.popover-actions button', 'Apply'), { settle: 1500 })
    await caption('Filters stack: thefts that ended in an arrest.', 2200)
    await click(byText('.filter-bar button', 'Clear all'), { settle: 1500 })
    await pin('crimes by type', { drivers: true })

    // 5. A calculated field, and what drives it
    const aggSelect = `[...document.querySelectorAll('label.field-label')].find((l) => l.textContent.trim().startsWith('Aggregate'))?.querySelector('select')`
    await caption('Need a number the file does not have? Add a calculated field.')
    await click(byText('button', '+ New calculated field'), { settle: 700 })
    await typeInto(`document.querySelector('.calc-dialog input.text-input')`, 'Arrest rate', 80)
    await click(`document.querySelector('.calc-dialog textarea')`, { settle: 300 })
    await typeInto(`document.querySelector('.calc-dialog textarea')`, 'IF(Arrest = TRUE, 100, 0)', 70)
    await waitFor(`document.querySelector('.calc-dialog .calc-type')`, 15000)
    await caption('Sightline previews the result as you type: 100 for an arrest, 0 for none.', 2200)
    await still('07-calculated-field')
    await click(byText('.calc-dialog button', 'Add field'), { settle: 900 })
    await caption('Use it like any field. Averaged by crime type, it is the share of crimes that ended in an arrest.')
    await drag('Arrest rate', 'Y')
    await choose(aggSelect, 'avg')
    await chartDrawn()
    await hold(2600)
    await caption('What drives it? Arrest defines this measure, so the real driver is the type of crime.', 3600)
    await still('08-explore-arrest-rate')
    await pin('arrest rate by crime type')
    console.log('drivers measure after pin:', await js(`document.querySelector('.drivers select')?.value ?? 'hidden'`))

    // 6. Other chart types
    await caption('Switch chart type any time: the fields you chose carry over.', 1800)
    await choose(shelfSelect('Y'), '', 500)
    await chartType('Line')
    await drag('Date', 'X')
    await choose(`[...document.querySelectorAll('label.field-label')].find((l) => l.textContent.startsWith('Group dates by'))?.querySelector('select')`, 'week')
    await chartDrawn()
    await caption('Line chart: crimes per week. Dates can be grouped by day, week, month, quarter or year.')
    await hold(2200)
    await still('09-explore-line')
    await pin('crimes per week')

    await chartType('Calendar')
    await chartDrawn()
    await caption('Calendar heatmap: one square per day, darker means more crimes.')
    await hold(2400)
    await still('10-explore-calendar')
    await pin('crimes per day')

    await chartType('Scatter')
    await drag('Longitude', 'X')
    await drag('Latitude', 'Y')
    await drag('Arrest', 'Color')
    await chartDrawn()
    await caption('Scatter: longitude against latitude draws the map of Chicago.')
    await hold(2600)
    await still('11-explore-scatter')
    await pin('where crimes happened')

    // 6b. Map: latitude and longitude are found by name; color the points, then show where they concentrate.
    // Nothing is pinned, and the chart's height, color and style are put back, so the dashboard and the later shots do not change.
    const labelSelect = (label) => `[...document.querySelectorAll('label.field-label')].find((l) => l.textContent.trim().startsWith(${JSON.stringify(label)}))?.querySelector('select')`
    const key = (keyCode, modifiers = []) => {
      for (const type of ['keyDown', 'keyUp']) win.webContents.sendInputEvent({ type, keyCode, modifiers })
    }
    /** The chart's height handle, with the keyboard: Shift+Up shortens the chart by 100 px, Home puts it back. */
    const chartHeight = async (presses) => {
      await js(`document.querySelector('.chart-card .resize-bottom').focus()`)
      for (let i = 0; i < presses; i++) key('Up', ['shift'])
      if (presses === 0) key('Home')
      await sleep(900)
      // Focusing the handle scrolled it into view and drew its focus ring: undo both.
      await js(`(() => { document.activeElement.blur(); for (let e = document.querySelector('.chart-card'); e; e = e.parentElement) if (e.scrollTop > 0) e.scrollTop = 0 })()`)
      await sleep(300)
    }
    const zoomMap = async (notches) => {
      const r = await canvasRect()
      const [x, y] = [Math.round(r.x + r.w / 2), Math.round(r.y + r.h / 2)]
      await moveTo(x, y)
      for (let i = 0; i < notches; i++) {
        win.webContents.sendInputEvent({ type: 'mouseWheel', x, y, deltaX: 0, deltaY: 120 })
        await sleep(70)
      }
      // The pointer stays where the wheel was, which keeps a tooltip open over the points: move it off the chart.
      win.webContents.sendInputEvent({ type: 'mouseMove', x: 1430, y: 4 })
      await sleep(900)
    }
    await chartType('Map')
    await chartDrawn()
    await caption('Map: Sightline finds the latitude and longitude fields by name.', 2200)
    await caption('Color the points by any field. Scroll to zoom in.')
    await choose(shelfSelect('Color points by'), 'Primary Type', 1200)
    await chartDrawn()
    await chartHeight(1)
    await zoomMap(11)
    await caption('With this many locations, nearby ones are grouped into cells, so every crime still counts.', 2400)
    await still('18-explore-map-colored')
    await caption('Or switch to a heatmap to see where crimes concentrate.')
    await choose(labelSelect('Draw locations as'), 'heat', 1800)
    await caption('Darker means more crimes. Region maps (countries and US states) get logarithmic and quantile color scales.', 2800)
    await still('19-explore-map-heat')
    await choose(labelSelect('Draw locations as'), 'points', 400)
    await choose(shelfSelect('Color points by'), 'Arrest', 400)
    await chartHeight(0)

    // 7. Insights
    await tab('Insights')
    await caption('Insights: Sightline looks for problems and patterns for you…')
    await cut(() => waitFor(`document.querySelector('.insights li.insight')`))
    await hold(800)
    const typeFilter = `document.querySelector('select[aria-label="Filter by type"]')`
    await caption('Each finding comes with the numbers behind it and what to do next.', 1500)
    await scroll(`document.querySelector('.content')`, 900, 2200)
    await scroll(`document.querySelector('.content')`, 0, 1200)
    // Data quality findings (identifiers, constant columns, missing values) make the clearest still.
    await caption('Filter the findings by importance or by type.')
    await choose(typeFilter, 'quality', 900)
    await click(byText('.insight-filters button', 'Expand all'), { settle: 1200 })
    await still('12-insights')
    await choose(typeFilter, 'trend', 1200)
    await caption('A trend: record volume is growing, with the numbers behind it.', 2200)
    await click(byText('.insights li button', 'Open chart'), { settle: 1500 })
    await hideDrivers()
    await caption('Open chart jumps to the finding in Explore.', 2600)

    // 8. Dashboard
    await tab('Dashboard')
    await caption('Dashboard: rename, arrange and resize your pinned charts, and add notes.', 1800)
    const titles = ['Crimes by type', 'Arrest rate by crime type', 'Crimes per week', 'Crimes per day', 'Where crimes happened']
    const titleInput = (i) => `document.querySelectorAll('.dash-item .title-input')[${i}]`
    await click(titleInput(0), { settle: 300 })
    await typeInto(titleInput(0), titles[0], 60)
    for (let i = 1; i < titles.length; i++) await setValue(titleInput(i), titles[i])
    await hold(800)
    await click(byText('.dash-bar button', 'Add heading'), { settle: 500 })
    const heading = `document.querySelector('.text-card.heading .text-input')`
    await click(heading, { settle: 300 })
    await typeInto(heading, 'Chicago crime, 2026 so far', 60)
    await hold(500)
    const headingId = await js(`document.querySelector('.text-card.heading').dataset.item`)
    await caption('Drag a card by its handle, or use the arrows, to reorder it.')
    // The card's position, width and height are in its options menu (the ⋯ button, shown when the card is pointed at or focused).
    await click(`document.querySelector('[data-item="${headingId}"] [data-control="more"]')`, { settle: 400, ms: 500 })
    for (let i = 0; i < titles.length; i++) await click(`document.querySelector('[data-item="${headingId}"] [data-control="earlier"]')`, { settle: 400, ms: i ? 300 : 750 })
    await click(`document.querySelector('[data-item="${headingId}"] [data-control="more"]')`, { settle: 300 })
    await hold(600)
    await caption('Pick a width, from a quarter of the row to all of it. The dashboard exports to PDF.')
    const crimesCard = `[...document.querySelectorAll('.dash-item')].find((e) => e.querySelector('.title-input')?.value === 'Crimes per day')`
    await click(`${crimesCard}.querySelector('[data-control="more"]')`, { settle: 500, ms: 500 })
    await js(`(() => { const s = ${crimesCard}.querySelector('.card-options select'); Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(s, '12'); s.dispatchEvent(new Event('change', { bubbles: true })) })()`)
    await hold(1200)
    await click(`${crimesCard}.querySelector('[data-control="more"]')`, { settle: 800 })
    await hold(600)

    // Card actions (#59): what clicking a mark does is set per card, and a card can open in Explore.
    await caption('Choose what clicking a mark does on each card, or open the chart in Explore.')
    const typeCard = `[...document.querySelectorAll('.dash-item')].find((e) => e.querySelector('.title-input')?.value === 'Crimes by type')`
    await click(`${typeCard}.querySelector('[data-control="more"]')`, { settle: 600, ms: 600 })
    await hold(800)
    await choose(`${typeCard}.querySelector('[data-control="click"]')`, 'highlight', 1400)
    await moveTo(...(await must(`${typeCard}.querySelector('[data-control="explore"]')`).then((r) => [r.x + r.w / 2, r.y + r.h / 2])), 700)
    await hold(1500)
    await click(`${typeCard}.querySelector('[data-control="more"]')`, { settle: 600 })
    // Find a bar with real clicks (no cursor drawn), clear it, then repeat the click as the viewer sees it.
    const typeCanvas = await must(`${typeCard}.querySelector('.chart-canvas')`)
    let markAt = null
    await cut(async () => {
      // The longest bars of this horizontal chart are in its top rows.
      for (const fy of [0.2, 0.15, 0.25, 0.3, 0.1, 0.4, 0.5]) {
        for (let fx = 0.5; fx < 0.9 && !markAt; fx += 0.04) {
          const x = Math.round(typeCanvas.x + typeCanvas.w * fx)
          const y = Math.round(typeCanvas.y + typeCanvas.h * fy)
          win.webContents.sendInputEvent({ type: 'mouseMove', x, y })
          for (const type of ['mouseDown', 'mouseUp']) win.webContents.sendInputEvent({ type, x, y, button: 'left', clickCount: 1 })
          await sleep(110)
          if (await js(`Boolean(document.querySelector('.highlight-note'))`)) markAt = { x, y }
        }
        if (markAt) break
      }
      if (!markAt) throw new Error('no bar of Crimes by type could be clicked')
      await js(`document.querySelector('.highlight-note button').click()`)
      await sleep(400)
    })
    await caption('With "Highlight related marks", the other cards dim everything but the matching marks.')
    await mouseClick(markAt.x, markAt.y, 1500)
    await waitFor(`document.querySelector('.highlight-note')`, 5000)
    await hold(2500)
    await click(`document.querySelector('.highlight-note button')`, { settle: 800 })
    await js(`document.querySelector('.content').scrollTo({ top: 0 })`)
    await hold(600)
    await still('13-dashboard')

    // Command palette (Ctrl+K): every action in one searchable list.
    await caption('Press Ctrl+K to find any action: go to a tab, undo, export, change the theme.')
    for (const type of ['keyDown', 'keyUp']) win.webContents.sendInputEvent({ type, keyCode: 'K', modifiers: ['control'] })
    await waitFor(`document.querySelector('.palette-input')`, 10000)
    await hold(1200)
    await still('17-command-palette')
    await hold(1500)
    win.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'Escape' })
    win.webContents.sendInputEvent({ type: 'keyUp', keyCode: 'Escape' })
    await sleep(500)

    // 8. Save and appearance
    await caption('Save everything as a workspace (Ctrl+S) and pick up where you left off.')
    await click(byText('.sidebar button', 'Save'), { settle: 1500 })
    await hold(1500)
    await caption('Light, dark, or follow Windows.')
    await setTheme('Dark', 2200)
    await still('14-dashboard-dark')
    await tab('Explore')
    await hideDrivers()
    // Open chart (from the Insights trend) keeps the last measure on a count chart; show it as plain Count of records.
    await choose(shelfSelect('Y'), '', 1500)
    await still('15-explore-dark')
    await setTheme('Light', 1200)
    await caption('Sightline: open a file and start exploring.', 2800)

    await caption(null)
    await hold(400)
    finish()
    await stop()
  } catch (e) {
    console.error('TOUR FAILED', e && e.stack ? e.stack : e)
    await still('failure').catch(() => undefined)
    await stop().catch(() => undefined)
    finish()
    process.exitCode = 1
  }
  app.quit()
})
