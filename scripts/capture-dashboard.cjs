// Dev tool: drives the built app through dashboard layout editing and exports a PDF.
// Seeds pins for the opened file, exercises size presets, keyboard / drag reordering and text blocks,
// saves screenshots, then exports the dashboard to <out-dir>/dashboard.pdf (page count is reported;
// render the pages with any PDF viewer to compare them with the screenshots).
// Usage: electron scripts/capture-dashboard.cjs <data-file> <out-dir>
const { app, BrowserWindow, dialog } = require('electron')
const { writeFileSync, mkdirSync, readFileSync } = require('node:fs')
const { join } = require('node:path')

const outDir = process.argv[3]
mkdirSync(outDir, { recursive: true })
process.argv.splice(3)
// Own profile directory: parallel captures sharing the default one block each other (and share localStorage).
app.setPath('userData', join(outDir, 'profile'))
require('../out/main/index.js')

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const pdfPath = join(outDir, 'dashboard.pdf')
// The export button opens a native save dialog; answer it with a fixed path.
dialog.showSaveDialog = async () => ({ canceled: false, filePath: pdfPath })

app.whenReady().then(async () => {
  await sleep(500)
  const win = BrowserWindow.getAllWindows()[0]
  win.setSize(1440, 900)
  const js = (code) => win.webContents.executeJavaScript(code)
  const shot = async (name, wait = 1500) => {
    await sleep(wait)
    // capturePage is occasionally refused for a moment right after a reload (UnknownVizError): try again.
    for (let attempt = 1; ; attempt++) {
      try {
        writeFileSync(join(outDir, `${name}.png`), (await win.webContents.capturePage()).toPNG())
        break
      } catch (e) {
        if (attempt >= 4) throw e
        await sleep(800)
      }
    }
    console.log('saved', name)
  }
  const click = (sel) => js(`(() => { const b = document.querySelector(${JSON.stringify(sel)}); if (!b) return 'missing:' + ${JSON.stringify(sel)}; b.click(); return 'ok' })()`)
  const order = () => js(`[...document.querySelectorAll('.dash-item')].map(e => (e.querySelector('.title-input')?.value ?? '[' + e.querySelector('.text-input').value + ']'))`)
  const key = async (keyCode) => {
    win.webContents.sendInputEvent({ type: 'keyDown', keyCode })
    win.webContents.sendInputEvent({ type: 'keyUp', keyCode })
    await sleep(300)
  }
  const focusedLabel = () => js(`document.activeElement && (document.activeElement.getAttribute('aria-label') || document.activeElement.tagName)`)

  await sleep(2500)
  const path = await js(`document.querySelector('.ds-main').title`)
  const spec = (chart, x, y, extra = {}) => ({ chart, x, y, timeBin: 'month', agg: 'sum', filters: [], limit: 30, ...extra })
  const pins = [
    { id: 'p1', title: 'Sales by category', path, spec: spec('bar', 'category', 'sales') },
    { id: 'p2', title: 'Sales over time', path, spec: spec('line', 'order_date', 'sales') },
    { id: 'p3', title: 'Profit by region', path, spec: spec('bar', 'region', 'profit') },
    { id: 'p4', title: 'Quantity distribution', path, spec: spec('histogram', 'quantity') },
    { id: 'p5', title: 'Sales by region', path, spec: spec('pie', 'region', 'sales') }
  ]
  await js(`localStorage.setItem('sightline.pins', ${JSON.stringify(JSON.stringify(pins))})`)
  win.webContents.reload()
  await sleep(3500)
  const tab = (name) => js(`[...document.querySelectorAll('.tabs button')].find(b => b.textContent.startsWith(${JSON.stringify(name)})).click()`)
  await tab('Dashboard')
  await shot('1-legacy-pins-unchanged')

  // Size presets: chart 2 full width, chart 3 tall.
  // (width, height and position are in each card's options menu)
  console.log(await click('[data-item="p2"] [data-control="more"]'))
  console.log(await js(`(() => { const s = document.querySelector('[data-item="p2"] .card-options select'); Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(s, '12'); s.dispatchEvent(new Event('change', { bubbles: true })); return 'ok' })()`))
  console.log(await click('[data-item="p2"] [data-control="more"]'))
  console.log(await click('[data-item="p3"] [data-control="more"]'))
  console.log(await click('[data-item="p3"] [aria-label="Height of Profit by region"] button:last-child'))
  console.log(await click('[data-item="p3"] [data-control="more"]'))
  // Text blocks: a heading and a paragraph.
  console.log(await click('.dash-bar button:nth-of-type(1)'))
  await sleep(300)
  const setText = (sel, v) => js(`(() => { const el = document.querySelector(${JSON.stringify(sel)}); Object.getOwnPropertyDescriptor(el.constructor.prototype, 'value').set.call(el, ${JSON.stringify(v)}); el.dispatchEvent(new Event('input', { bubbles: true })) })()`)
  await setText('.text-card.heading .text-input', 'Regional overview')
  console.log(await click('.dash-bar button:nth-of-type(2)'))
  await sleep(300)
  await setText('.text-card.text .text-input', 'Profit is concentrated in two regions.\nThe quantity distribution is flat, so volume is not the driver.')
  console.log('order after adding text:', JSON.stringify(await order()))
  await shot('2-sizes-and-text')

  // Keyboard reorder: focus the handle of chart 1 and press Right twice, then check focus survives.
  console.log(await js(`document.querySelector('[data-item="p1"] [data-control="handle"]').focus()`))
  await key('Right')
  await key('Right')
  console.log('after 2x Right:', JSON.stringify(await order()), 'focus:', await focusedLabel())
  console.log('live region:', await js(`document.querySelector('[role="status"]').textContent`))
  await key('Left')
  console.log('after Left:', JSON.stringify(await order()))
  // Button reorder
  console.log(await click('[data-item="p5"] [data-control="more"]'))
  console.log(await click('[data-item="p5"] [data-control="earlier"]'))
  console.log('after p5 earlier button:', JSON.stringify(await order()), 'focus:', await focusedLabel())
  console.log(await click('[data-item="p5"] [data-control="more"]'))
  await shot('3-keyboard-reorder')

  // Drag and drop with synthetic drag events: drag the text paragraph onto the first card.
  // Each drag event is dispatched in its own task, as in a real drag, so React re-renders in between.
  const drag = async (fromId, toId, fx) => {
    const ev = (target, type, fxy) => js(`(() => {
      window.__dt = window.__dt || new DataTransfer()
      const el = ${target}
      const r = el.getBoundingClientRect()
      el.dispatchEvent(new DragEvent(${JSON.stringify(type)}, { bubbles: true, cancelable: true, dataTransfer: window.__dt, clientX: r.left + r.width * ${fxy}, clientY: r.top + r.height / 2 }))
      return el.className
    })()`)
    const from = `document.querySelector('[data-item="${fromId}"] [data-control="handle"]')`
    const to = `document.querySelector('[data-item="${toId}"]')`
    await js('window.__dt = new DataTransfer()')
    await ev(from, 'dragstart', 0.5)
    await sleep(150)
    const marked = await ev(to, 'dragover', fx)
    await sleep(150)
    const marked2 = await js(`document.querySelector('[data-item="${toId}"]').className`)
    await ev(to, 'drop', fx)
    await sleep(150)
    await ev(from, 'dragend', 0.5)
    return `${marked} -> ${marked2}`
  }
  const textIds = await js(`[...document.querySelectorAll('.text-card')].map(e => e.dataset.item)`)
  console.log('drag marker:', await drag(textIds[1], 'p2', 0.25))
  await sleep(300)
  console.log('after drag para before p2:', JSON.stringify(await order()))
  console.log('drag marker:', await drag('p4', 'p1', 0.8))
  await sleep(300)
  console.log('after drag p4 after p1:', JSON.stringify(await order()))
  await shot('4-after-drag')

  // Persistence: saved layout survives a reload.
  const before = JSON.stringify(await order())
  win.webContents.reload()
  await sleep(6000) // the app switches to Profile when the launch file finishes opening
  await tab('Dashboard')
  await sleep(500)
  console.log('persisted order identical:', before === JSON.stringify(await order()))
  // Since workspaces the app moves legacy pins out of local storage once it has read them, so the key may be gone.
  console.log('stored (legacy key):', await js(`(localStorage.getItem('sightline.pins') ?? 'none: migrated into the session').slice(0, 900)`))
  await shot('5-after-reload')

  // PDF export through the real button / IPC handler.
  // The Export control is a menu (PDF / PNG / HTML); capture-dashboard-export.cjs covers the PNG and HTML items.
  console.log(await click('.dash-bar .export-menu > button'))
  console.log(await js(`(() => { const i = [...document.querySelectorAll('.export-item')].find((b) => b.textContent.startsWith('PDF')); if (!i) return 'missing PDF item'; i.click(); return 'ok' })()`))
  await sleep(6000)
  console.log('status:', await js(`document.querySelector('.dash-bar .small-text')?.textContent`))
  const bytes = readFileSync(pdfPath)
  console.log('pdf bytes', bytes.length, 'pages', (bytes.toString('latin1').match(/\/Type\s*\/Page\b/g) || []).length)

  // Screenshot of the layout the PDF should match: same list, window at 1440 wide.
  await js('window.scrollTo(0, 0); document.querySelector(".content").scrollTop = 0')
  await shot('6-final-screen-layout')
  app.quit()
})
