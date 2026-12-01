// Dev tool: drives the built app through the calculated-field flow and saves screenshots.
// Usage: electron scripts/capture-calc.cjs <retail-orders.csv> <out-dir>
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
  // Sets a React-controlled input/textarea/select and fires the event React listens for.
  const setValue = (selector, value) =>
    log(`set ${selector}:`, `(() => { const el = document.querySelector(${JSON.stringify(selector)}); if (!el) return 'missing'; const proto = Object.getPrototypeOf(el); Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, ${JSON.stringify(value)}); el.dispatchEvent(new Event(el.tagName === 'SELECT' ? 'change' : 'input', { bubbles: true })); return 'ok' })()`)
  const setShelf = (label, value) =>
    log(`shelf ${label}:`, `(() => { const l = [...document.querySelectorAll('label')].find(l => l.textContent.trim().startsWith(${JSON.stringify(label)})); const s = l && l.querySelector('select'); if (!s) return 'missing'; Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(s, ${JSON.stringify(value)}); s.dispatchEvent(new Event('change', { bubbles: true })); return 'ok' })()`)
  // Polls until a condition holds in the page (the live check is debounced and runs over every row).
  const waitFor = async (label, code, ms = 8000) => {
    for (const end = Date.now() + ms; Date.now() < end; await sleep(100)) if (await js(code)) return console.log(`wait ${label}: ok`)
    console.log(`wait ${label}: TIMED OUT`)
  }
  const shows = (selector, part) => waitFor(`${selector} ~ ${part}`, `(document.querySelector(${JSON.stringify(selector)}) || {}).textContent?.includes(${JSON.stringify(part)})`)
  const addEnabled = () => waitFor('add enabled', `(() => { const b = [...document.querySelectorAll('.calc-dialog button')].find(b => b.textContent.trim() === 'Add field'); return !!b && !b.disabled })()`)
  const text = (selector) => log(`text ${selector}:`, `(document.querySelector(${JSON.stringify(selector)}) || {}).textContent || '(none)'`)
  const shot = async (name) => {
    await sleep(1500)
    const img = await win.webContents.capturePage()
    writeFileSync(join(outDir, `${name}.png`), img.toPNG())
    console.log('saved', name)
  }

  await sleep(2500)
  await click('Explore')
  await click('+ New calculated field')
  await setValue('.calc-dialog input', 'margin')
  await setValue('.calc-dialog textarea', 'profit / sales')
  await shows('.calc-type', 'Measure')
  await shot('1-preview')
  await text('.calc-type')

  await setValue('.calc-dialog textarea', 'profit / sales; DROP TABLE t_1')
  await shows('.calc-error', 'Semicolons')
  await shot('2-error-injection')
  await text('.calc-error')
  await setValue('.calc-dialog textarea', 'profit / [sale]')
  await shows('.calc-error', 'did you mean')
  await text('.calc-error')
  await setValue('.calc-dialog textarea', 'profit / sales')
  await addEnabled()
  await click('Add field')
  await sleep(800)
  await log('fields:', `[...document.querySelectorAll('.field-item .name')].map(e => e.textContent).join(', ')`)

  await click('Bar')
  await setShelf('X', 'category')
  await setShelf('Y', 'margin')
  await setShelf('Aggregate', 'avg')
  await shot('3-avg-margin-by-category')
  await text('.chart-card h2')

  await click('+ Add filter')
  await setValue('.popover select', 'margin')
  await waitFor('range inputs', `!!document.querySelector('.popover input[type=number]')`)
  await setValue('.popover input[type=number]', '0.2')
  await click('Apply')
  await shot('4-filtered-margin')
  await text('.filter-bar')
  await text('.chart-card header .small-text')

  // Edit: open the editor from the field list and add a dependent dimension
  await click('+ New calculated field')
  await setValue('.calc-dialog input', 'Margin band')
  await setValue('.calc-dialog textarea', "CASE WHEN margin >= 0.25 THEN 'High' WHEN margin >= 0 THEN 'Normal' ELSE 'Loss' END")
  await shows('.calc-type', 'Dimension')
  await addEnabled()
  await shot('5-dependent-preview')
  await click('Add field')
  await sleep(800)
  await log('edit margin:', `(() => { const b = document.querySelector('[aria-label="Edit calculated field margin"]'); if (!b) return 'missing'; b.click(); return 'ok' })()`)
  await sleep(300)
  await click('Delete field')
  await click('Confirm delete')
  await shot('6-delete-blocked')
  await text('.calc-dialog .calc-error')
  await click('Cancel')

  await click('Profile')
  await shot('7-profile')
  await log('profile cards:', `[...document.querySelectorAll('.col-card h3')].map(e => e.textContent).slice(-3).join(', ')`)
  await click('Insights')
  await shot('8-insights')
  await click('Data')
  await shot('9-data')
  app.quit()
})
