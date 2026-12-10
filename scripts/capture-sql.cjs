// Dev tool: drives the built app through the SQL tab (#60) and saves screenshots. Native dialogs are stubbed to fixed paths.
// Usage: electron scripts/capture-sql.cjs <scratch-dir> <out-dir> <data-file>
//   Opens the file, runs a query (light and dark), shows an error and refused queries (a file read, a write), saves the result
//   as a dataset, exports it as CSV and prints what it finds as it goes.
const { app, BrowserWindow, dialog, nativeTheme } = require('electron')
const { mkdirSync, readFileSync, existsSync, writeFileSync } = require('node:fs')
const { join } = require('node:path')
const { jsLiteral } = require('./js-literal.cjs')

const [scratch, outDir, dataFile] = process.argv.slice(2)
mkdirSync(outDir, { recursive: true })
app.setPath('userData', join(scratch, 'profile-sql'))
process.env.SIGHTLINE_SESSION_DIR = join(scratch, 'session-sql')
mkdirSync(process.env.SIGHTLINE_SESSION_DIR, { recursive: true })
process.argv.splice(2, process.argv.length, dataFile)
require('../out/main/index.js')

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const q = jsLiteral
const csvPath = join(scratch, 'result.csv')

app.whenReady().then(async () => {
  await sleep(500)
  const win = BrowserWindow.getAllWindows()[0]
  win.setSize(1440, 900)
  const js = (code) => win.webContents.executeJavaScript(code)
  const click = async (text, exact = true) => {
    const r = await js(`(() => { const b = [...document.querySelectorAll('button')].find(b => ${exact ? `b.textContent.trim() === ${q(text)}` : `b.textContent.trim().startsWith(${q(text)})`}); if (!b) return 'missing:' + ${q(text)}; b.click(); return 'ok' })()`)
    if (r !== 'ok') console.log('click', text, r)
    await sleep(400)
    return r
  }
  const shot = async (name, wait = 600) => {
    await sleep(wait)
    win.webContents.invalidate()
    await sleep(300)
    writeFileSync(join(outDir, `sql-${name}.png`), (await win.webContents.capturePage()).toPNG())
    console.log('saved', `sql-${name}`)
  }
  const setQuery = async (text) => {
    await js(`(() => { const t = document.querySelector('#sql-editor'); Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(t, ${q(text)}); t.dispatchEvent(new Event('input', { bubbles: true })); return 'ok' })()`)
    await sleep(200)
  }
  const runQuery = async (text, wait = 1200) => {
    await setQuery(text)
    await click('Run')
    await sleep(wait)
  }
  const status = () => js(`document.querySelector('.sql-status')?.textContent ?? ''`)
  const error = () => js(`document.querySelector('.sql-error')?.textContent ?? null`)
  const header = () => js(`[...document.querySelectorAll('.sql-result thead th')].map((th) => th.textContent.trim())`)
  const firstRows = (n = 4) => js(`[...document.querySelectorAll('.sql-result tbody tr')].slice(0, ${n}).map((tr) => [...tr.children].map((td) => td.textContent.trim()).join(' | '))`)
  const theme = async (t) => {
    nativeTheme.themeSource = t
    await sleep(1200)
  }

  await sleep(2500)
  dialog.showSaveDialog = async () => ({ canceled: false, filePath: csvPath })
  await js('window.confirm = () => true; 0')
  await js(`[...document.querySelectorAll('.tabs button')].find(b => b.textContent.startsWith('SQL')).click()`)
  await sleep(600)
  console.log('TABLES', JSON.stringify(await js(`[...document.querySelectorAll('.sql-ref')].map((b) => b.textContent)`)))
  console.log('DEFAULT QUERY', JSON.stringify(await js(`document.querySelector('#sql-editor').value`)))
  await shot('1-start')

  await click('Run')
  await sleep(1000)
  console.log('DEFAULT RUN', await status(), JSON.stringify(await header()), JSON.stringify(await firstRows(2)))

  const group = 'SELECT region, segment, count(*) AS orders, round(sum(sales), 2) AS sales, round(avg(profit), 2) AS avg_profit\nFROM retail_orders\nGROUP BY 1, 2\nORDER BY sales DESC'
  await runQuery(group)
  console.log('GROUP RUN', await status(), JSON.stringify(await header()), JSON.stringify(await firstRows(3)))
  for (const t of ['light', 'dark']) {
    await theme(t)
    await shot(`2-result-${t}`)
  }
  await theme('light')

  // A typing mistake, then queries that must be refused.
  await runQuery('SELECT regoin FROM retail_orders')
  console.log('ERROR', JSON.stringify(await error()))
  await shot('3-error')
  for (const bad of ["SELECT * FROM read_csv('C:/Windows/win.ini')", 'DELETE FROM retail_orders', "SELECT * FROM 'C:/Windows/win.ini'", 'SELECT 1; SELECT 2']) {
    await runQuery(bad, 700)
    console.log('REFUSED', JSON.stringify(bad), '->', JSON.stringify(await error()))
  }
  await shot('4-refused')

  // Click a table and a column name to insert them.
  await setQuery('SELECT  FROM ')
  await js(`(() => { const t = document.querySelector('#sql-editor'); t.focus(); t.setSelectionRange(7, 7); })()`)
  await js(`[...document.querySelectorAll('.sql-tables summary')][0].click()`)
  await sleep(300)
  await js(`(() => { const t = document.querySelector('#sql-editor'); t.focus(); t.setSelectionRange(7, 7); })()`)
  await js(`[...document.querySelectorAll('.sql-col')].find((b) => b.textContent.startsWith('sales')).click()`)
  await sleep(300)
  console.log('AFTER INSERT', JSON.stringify(await js(`document.querySelector('#sql-editor').value`)))
  await shot('5-columns-open')

  // A long result, paged on screen.
  await runQuery('SELECT * FROM retail_orders ORDER BY order_id', 2500)
  console.log('LONG RUN', await status(), '| pager:', JSON.stringify(await js(`document.querySelector('.sql-pager')?.textContent ?? null`)))
  await shot('6-long')

  // Save as a dataset, then query that dataset by its name.
  await runQuery(group)
  await click('Save as dataset…')
  await js(`(() => { const i = document.querySelector('.sql-save input'); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(i, 'Sales by region and segment'); i.dispatchEvent(new Event('input', { bubbles: true })) })()`)
  await shot('7-save-form')
  await js(`document.querySelector('.sql-save button[type=submit]').click()`)
  await sleep(1500)
  console.log('AFTER SAVE tab:', await js(`document.querySelector('.tabs button.active')?.textContent.trim()`), '| datasets:', JSON.stringify(await js(`[...document.querySelectorAll('.dataset-list .ds-name')].map((e) => e.textContent)`)))
  await shot('8-after-save')
  await js(`[...document.querySelectorAll('.tabs button')].find(b => b.textContent.startsWith('SQL')).click()`)
  await sleep(600)
  console.log('TABLES NOW', JSON.stringify(await js(`[...document.querySelectorAll('.sql-ref')].map((b) => b.textContent)`)))
  await runQuery('SELECT * FROM sales_by_region_and_segment LIMIT 3')
  console.log('QUERY SAVED', await status(), JSON.stringify(await firstRows(3)))

  // Export every row of a query to CSV.
  await runQuery('SELECT * FROM retail_orders ORDER BY order_id')
  await click('Export result', false)
  await sleep(300)
  await shot('9-export-menu')
  await js(`[...document.querySelectorAll('[role=menuitem]')].find((b) => b.textContent.startsWith('CSV')).click()`)
  await sleep(2500)
  console.log('EXPORT NOTICE', JSON.stringify(await js(`document.querySelector('.export-notice')?.textContent ?? null`)))
  if (existsSync(csvPath)) {
    const lines = readFileSync(csvPath, 'utf8').split('\n')
    console.log('CSV lines', lines.length, '| header', JSON.stringify(lines[0]))
  } else console.log('CSV missing')

  // Switch tab and come back: the editor and result stay.
  await js(`[...document.querySelectorAll('.tabs button')].find(b => b.textContent.startsWith('Profile')).click()`)
  await sleep(500)
  await js(`[...document.querySelectorAll('.tabs button')].find(b => b.textContent.startsWith('SQL')).click()`)
  await sleep(500)
  console.log('KEPT', JSON.stringify((await js(`document.querySelector('#sql-editor').value`)).slice(0, 50)), '|', await status())

  // Cancel a long query.
  await runQuery('SELECT sum(a.range * b.range) FROM range(400000) a, range(400000) b', 500)
  console.log('RUNNING', await status(), '| button:', await js(`[...document.querySelectorAll('.sql-actions button')][0].textContent`))
  await click('Cancel')
  await sleep(800)
  console.log('AFTER CANCEL', await status(), '| error:', await error())
  await shot('10-canceled')
  await win.webContents.session.flushStorageData()
  app.quit()
})
