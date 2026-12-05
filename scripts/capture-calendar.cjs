// Dev tool: launches the built app on a data file, opens the calendar heatmap and saves screenshots.
// Covers the chart in the chosen theme, the table view and a pinned calendar whose X is not a date (empty state).
// Usage: electron scripts/capture-calendar.cjs <data-file> <out-dir> <light|dark> <date-field> <measure> <text-field>
const { app, BrowserWindow, nativeTheme } = require('electron')
const { writeFileSync, mkdirSync } = require('node:fs')
const { join } = require('node:path')

const outDir = process.argv[3]
const theme = process.argv[4] || 'light'
const dateField = process.argv[5] || 'order_date'
const measure = process.argv[6] || 'sales'
const textField = process.argv[7] || 'region'
mkdirSync(outDir, { recursive: true })
process.argv.splice(3)
// Own profile directory: parallel captures sharing the default one block each other (and share localStorage).
app.setPath('userData', join(outDir, `profile-${theme}`))
require('../out/main/index.js')

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

app.whenReady().then(async () => {
  nativeTheme.themeSource = theme
  await sleep(500)
  const win = BrowserWindow.getAllWindows()[0]
  win.setSize(1440, 900)
  const js = (code) => win.webContents.executeJavaScript(code)
  const click = (text) => js(`(() => { const b = [...document.querySelectorAll('button')].find(b => b.textContent.trim() === ${JSON.stringify(text)}); if (!b) return 'missing:' + ${JSON.stringify(text)}; b.click(); return 'ok' })()`)
  const select = (label, value) => js(`(() => { const l = [...document.querySelectorAll('label')].find(l => l.textContent.trim().startsWith(${JSON.stringify(label)})); const s = l && l.querySelector('select'); if (!s) return 'missing select ' + ${JSON.stringify(label)}; Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(s, ${JSON.stringify(value)}); s.dispatchEvent(new Event('change', { bubbles: true })); return 'ok' })()`)
  const shot = async (name) => {
    await sleep(1800)
    writeFileSync(join(outDir, `${theme}-${name}.png`), (await win.webContents.capturePage()).toPNG())
    console.log('saved', `${theme}-${name}`)
  }
  const text = (sel) => js(`document.querySelector(${JSON.stringify(sel)})?.textContent ?? null`)

  await sleep(2500)
  console.log(await click('Explore'))
  await sleep(500)
  console.log(await click('Calendar'))
  await sleep(500)
  console.log('x:', await select('Days', dateField), 'y:', await select('Day value', measure))
  await shot('calendar')
  console.log('title:', await text('.chart-card h2'), '|', await text('.chart-card header .small-text'))
  console.log('bin control hidden:', await js(`![...document.querySelectorAll('label')].some(l => l.textContent.startsWith('Group dates by'))`))

  // Table view
  console.log(await click('Table'))
  await shot('calendar-table')
  console.log(await click('Chart'))

  // On the dashboard: a pinned calendar (smaller card), and one whose X is not a date, which shows a message instead of failing.
  const path = await js(`document.querySelector('.ds-main').title`)
  const spec = (x) => ({ chart: 'calendar', x, y: measure, timeBin: 'month', agg: 'sum', filters: [], limit: 30 })
  const pins = [
    { id: 'p1', title: 'Calendar of a date field', path, spec: spec(dateField), layout: { w: 'full', h: 'tall' } },
    { id: 'p2', title: 'Calendar of a text field', path, spec: spec(textField) }
  ]
  await js(`localStorage.setItem('sightline.pins', ${JSON.stringify(JSON.stringify(pins))})`)
  win.webContents.reload()
  await sleep(6000)
  await js(`[...document.querySelectorAll('.tabs button')].find(b => b.textContent.startsWith('Dashboard')).click()`)
  await sleep(500)
  console.log('pinned non-date message:', await text('.chart-msg'))
  await js(`document.querySelector('.chart-msg').scrollIntoView({ block: 'center' })`)
  await shot('pin-non-date')
  app.quit()
})
