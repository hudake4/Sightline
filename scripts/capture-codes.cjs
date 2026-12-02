// Dev tool: drives the built app through charts that use the automatic numeric codes and saves screenshots.
// Usage: electron scripts/capture-codes.cjs <retail-orders.csv> <out-dir>
const { app, BrowserWindow } = require('electron')
const { writeFileSync, mkdirSync } = require('node:fs')
const { join } = require('node:path')

const outDir = process.argv[3]
mkdirSync(outDir, { recursive: true })
process.argv.splice(3) // leave only the data file for the app's own launch-path handling
// Own profile and session folder: the app restores and autosaves the last session, which must not touch the real one.
app.setPath('userData', join(outDir, 'profile'))
process.env.SIGHTLINE_SESSION_DIR = join(outDir, 'session')
mkdirSync(process.env.SIGHTLINE_SESSION_DIR, { recursive: true }) // autosave swallows write errors, so a missing folder would silently disable it
require('../out/main/index.js')

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

app.whenReady().then(async () => {
  await sleep(500)
  const win = BrowserWindow.getAllWindows()[0]
  win.setSize(1440, 900)
  const js = (code) => win.webContents.executeJavaScript(code)
  const log = async (label, code) => console.log(label, await js(code))
  const click = (text) =>
    log(`click ${text}:`, `(() => { const b = [...document.querySelectorAll('button')].find(b => b.textContent.trim() === ${JSON.stringify(text)}); if (!b) return 'missing'; b.click(); return 'ok' })()`)
  const setValue = (selector, value) =>
    log(`set ${selector}:`, `(() => { const el = document.querySelector(${JSON.stringify(selector)}); if (!el) return 'missing'; Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), 'value').set.call(el, ${JSON.stringify(value)}); el.dispatchEvent(new Event(el.tagName === 'SELECT' ? 'change' : 'input', { bubbles: true })); return 'ok' })()`)
  const setShelf = (label, value) =>
    log(`shelf ${label}:`, `(() => { const l = [...document.querySelectorAll('label')].find(l => l.textContent.trim().startsWith(${JSON.stringify(label)})); const s = l && l.querySelector('select'); if (!s) return 'missing'; Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(s, ${JSON.stringify(value)}); s.dispatchEvent(new Event('change', { bubbles: true })); return 'ok' })()`)
  const text = (selector) => log(`text ${selector}:`, `(document.querySelector(${JSON.stringify(selector)}) || {}).textContent || '(none)'`)
  const shot = async (name) => {
    await sleep(1800)
    const img = await win.webContents.capturePage()
    writeFileSync(join(outDir, `${name}.png`), img.toPNG())
    console.log('saved', name)
  }

  await sleep(2500)
  await click('Explore')
  await log('field groups:', `[...document.querySelectorAll('.field-group h3')].map(e => e.textContent).join(' | ')`)
  await log('coded fields:', `[...document.querySelectorAll('.field-group:last-of-type .field-item .name')].map(e => e.textContent).join(', ')`)

  // 1. A code on X: categories read as the labels, in code order
  await click('Bar')
  await setShelf('X', 'region #')
  await setShelf('Y', 'sales')
  await shot('1-code-on-x')

  // 2. A code as the color: the legend names the series
  await setShelf('X', 'category')
  await setShelf('Split by', 'segment #')
  await shot('2-code-as-legend')

  // 3. Scatter with a code on X: the ticks are labels
  await click('Scatter')
  await setShelf('X', 'segment #')
  await setShelf('Y', 'profit')
  await setShelf('Color by', 'region #')
  await shot('3-scatter-code-axis')

  // 4. Average of a code as a measure, tooltip-free check of the Y axis labels
  await click('Bar')
  await setShelf('X', 'category')
  await setShelf('Y', 'segment #')
  await setShelf('Aggregate', 'avg')
  await shot('4-average-of-code')

  // 5. Filter by a code: the list shows labels, the chip reads as labels
  await click('+ Add filter')
  await setValue('.popover select', 'region #')
  await sleep(500)
  await shot('5-filter-labels')
  await log('filter list:', `[...document.querySelectorAll('.popover .value-list .check span')].map(e => e.textContent).join(', ')`)
  await log('tick West:', `(() => { const c = [...document.querySelectorAll('.popover .check')].find(l => l.textContent.trim() === 'West'); if (!c) return 'missing'; c.querySelector('input').click(); return 'ok' })()`)
  await click('Apply')
  await shot('6-filter-chip')
  await text('.filter-bar')

  // 6. The data view lists only the imported columns
  await click('Data')
  await shot('7-data-has-no-codes')
  await log('data headers:', `[...document.querySelectorAll('.data-view th')].map(e => e.textContent.trim()).join(' | ')`)
  app.quit()
})
