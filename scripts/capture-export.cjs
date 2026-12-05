// Dev tool: drives the built app through the data exports and saves screenshots. The native save dialog cannot be driven,
// so it is replaced by one that answers with a file in <out-dir>/files; everything after it is the real code path.
// Usage: electron scripts/capture-export.cjs <retail-orders.csv> <out-dir>
const { app, BrowserWindow, dialog } = require('electron')
const { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } = require('node:fs')
const { join } = require('node:path')

const outDir = process.argv[3]
mkdirSync(join(outDir, 'files'), { recursive: true })
process.argv.splice(3) // leave only the data file for the app's own launch-path handling
// Own profile and session folder: the app restores and autosaves the last session, which must not touch the real one.
app.setPath('userData', join(outDir, 'profile'))
process.env.SIGHTLINE_SESSION_DIR = join(outDir, 'session')
mkdirSync(process.env.SIGHTLINE_SESSION_DIR, { recursive: true })
require('../out/main/index.js')

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const asked = []
dialog.showSaveDialog = async (...args) => {
  const options = args[args.length - 1]
  asked.push(options.defaultPath)
  return { canceled: false, filePath: join(outDir, 'files', options.defaultPath) }
}

app.whenReady().then(async () => {
  await sleep(500)
  const win = BrowserWindow.getAllWindows()[0]
  win.setSize(1440, 900)
  const js = (code) => win.webContents.executeJavaScript(code)
  const log = async (label, code) => console.log(label, await js(code))
  const click = (text) =>
    log(`click ${text}:`, `(() => { const b = [...document.querySelectorAll('button')].find(b => b.textContent.trim().startsWith(${JSON.stringify(text)})); if (!b) return 'missing'; b.click(); return 'ok' })()`)
  const clickItem = (text) =>
    log(`menu ${text}:`, `(() => { const b = [...document.querySelectorAll('[role=menuitem]')].find(b => b.textContent.trim().startsWith(${JSON.stringify(text)})); if (!b) return 'missing'; b.click(); return 'ok' })()`)
  const waitFor = async (label, code, ms = 15000) => {
    for (const end = Date.now() + ms; Date.now() < end; await sleep(100)) if (await js(code)) return console.log(`wait ${label}: ok`)
    console.log(`wait ${label}: TIMED OUT`)
  }
  const status = () => log('status:', `(document.querySelector('.export-notice') || {}).textContent || '(none)'`)
  const shot = async (name) => {
    win.webContents.invalidate()
    await sleep(1500)
    const img = await win.webContents.capturePage()
    writeFileSync(join(outDir, `${name}.png`), img.toPNG())
    console.log('saved', name)
  }

  await sleep(2500)
  await click('Explore')
  await waitFor('chart result', `!!document.querySelector('.chart-card header .muted')`)
  await click('Table')
  await click('Export')
  await shot('1-export-menu')

  await clickItem('Chart result as CSV')
  await waitFor('saved', `!!document.querySelector('.export-notice')`)
  await status()
  await shot('2-chart-csv-saved')

  await click('Export')
  await clickItem('Data rows as Excel')
  await waitFor('xlsx saved', `(document.querySelector('.export-notice') || {}).textContent?.includes('.xlsx')`)
  await status()
  await shot('3-data-xlsx-saved')

  // Fail on purpose: the destination folder does not exist.
  const real = dialog.showSaveDialog
  dialog.showSaveDialog = async () => ({ canceled: false, filePath: join(outDir, 'no-such-folder', 'x.csv') })
  await click('Export')
  await clickItem('Data rows as CSV')
  await waitFor('failure', `(document.querySelector('.export-notice') || {}).textContent?.includes('failed')`)
  await status()
  await shot('4-failure')
  dialog.showSaveDialog = real

  // A closed dialog is not an error and leaves no message.
  dialog.showSaveDialog = async () => ({ canceled: true })
  await click('Export')
  await clickItem('Chart result as Excel')
  await sleep(800)
  await status()
  dialog.showSaveDialog = real

  await click('Insights')
  await waitFor('findings', `[...document.querySelectorAll('button')].some(b => b.textContent.trim() === 'Export CSV')`, 60000)
  await click('Export CSV')
  await waitFor('findings saved', `(document.querySelector('.export-notice') || {}).textContent?.includes('Saved')`)
  await status()
  await shot('5-insights')

  console.log('dialog asked for:', JSON.stringify(asked))
  for (const f of readdirSync(join(outDir, 'files'))) {
    const p = join(outDir, 'files', f)
    console.log(f, statSync(p).size, 'bytes')
    if (f.endsWith('.csv')) console.log('   ', readFileSync(p, 'utf8').split('\n').slice(0, 3).join(' | ').slice(0, 220))
  }
  console.log('failed export left nothing:', !existsSync(join(outDir, 'no-such-folder')))
  app.exit(0)
})
