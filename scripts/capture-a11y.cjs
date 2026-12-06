// Dev tool: checks the accessibility of charts in the built app (issue #47) and saves screenshots.
// Dumps the roles / labels a screen reader would use (no screen reader is run): the chart canvases' aria-label on
// dashboard cards and in Explore, the Chart / Table switches, and the structure of the Table view
// (region, caption, column headers, keyboard focus). Exits non-zero if an expectation fails.
// Usage: electron scripts/capture-a11y.cjs <data-file> <out-dir>   (the file needs a 'category' and a 'sales' field
// like sample-data/retail-orders.csv; pass names with --x/--y/--hist to use another file)
const { app, BrowserWindow } = require('electron')
const { writeFileSync, mkdirSync } = require('node:fs')
const { join } = require('node:path')

const outDir = process.argv[3]
mkdirSync(outDir, { recursive: true })
const flags = Object.fromEntries(process.argv.slice(4).filter((a) => a.startsWith('--') && a.includes('=')).map((a) => a.slice(2).split('=')))
process.argv.splice(3)
app.setPath('userData', join(outDir, 'profile'))
require('../out/main/index.js')

const X = flags.x ?? 'category'
const Y = flags.y ?? 'sales'
const HIST = flags.hist ?? 'quantity'
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
let failed = 0
const check = (name, ok, detail = '') => {
  if (!ok) failed++
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${detail ? ` -- ${detail}` : ''}`)
}

app.whenReady().then(async () => {
  await sleep(500)
  const win = BrowserWindow.getAllWindows()[0]
  win.setSize(1440, 900)
  const js = (code) => win.webContents.executeJavaScript(code)
  const shot = async (name, wait = 1200) => {
    await sleep(wait)
    writeFileSync(join(outDir, `${name}.png`), (await win.webContents.capturePage()).toPNG())
    console.log('saved', name)
  }
  const tab = (name) => js(`[...document.querySelectorAll('.tabs button')].find(b => b.textContent.startsWith(${JSON.stringify(name)})).click()`)

  await sleep(2500)
  const path = await js(`document.querySelector('.ds-main').title`)
  const spec = (chart, x, y, extra = {}) => ({ chart, x, y, timeBin: 'month', agg: 'sum', filters: [], limit: 30, ...extra })
  const pins = [
    { id: 'p1', title: 'Sales by category', path, spec: spec('bar', X, Y) },
    { id: 'p2', title: 'Order size distribution', path, spec: spec('histogram', HIST) },
    { id: 'p3', title: 'Share of sales', path, spec: spec('pie', X, Y) }
  ]
  await js(`localStorage.setItem('sightline.pins', ${JSON.stringify(JSON.stringify(pins))})`)
  win.webContents.reload()
  await sleep(3500)

  // --- Dashboard ---
  await tab('Dashboard')
  await sleep(2500)
  const cards = await js(`[...document.querySelectorAll('.dash-item.chart-card')].map(c => ({
    id: c.dataset.item,
    img: c.querySelector('[role="img"]')?.getAttribute('aria-label') ?? null,
    views: [...c.querySelectorAll('[role="group"][aria-label^="View of"] button')].map(b => b.textContent + ':' + b.getAttribute('aria-pressed'))
  }))`)
  for (const c of cards) {
    console.log(c.id, JSON.stringify(c.img), c.views.join(' '))
    check(`dashboard ${c.id}: chart has a descriptive label`, !!c.img && /\(\w[\w ]* chart\)\./.test(c.img) && /Fields: /.test(c.img))
    check(`dashboard ${c.id}: label has a one-line reading`, !!c.img && /(categories|bins|slices|points|No rows)/.test(c.img))
    check(`dashboard ${c.id}: Chart / Table switch`, c.views.join(' ') === 'Chart:true Table:false')
  }
  check('dashboard card label uses the card title', cards[0]?.img?.startsWith('Sales by category (bar chart).') ?? false)
  await shot('a11y-1-dashboard-chart')

  await js(`document.querySelector('[data-item="p1"] [aria-label="View of Sales by category"] button:last-child').click()`)
  await sleep(2000)
  const t = await js(`(() => {
    const card = document.querySelector('[data-item="p1"]')
    const region = card.querySelector('.chart-table')
    const table = region?.querySelector('table')
    return {
      img: !!card.querySelector('[role="img"]'),
      pressed: [...card.querySelectorAll('[aria-label^="View of"] button')].map(b => b.getAttribute('aria-pressed')).join(),
      role: region?.getAttribute('role'), name: region?.getAttribute('aria-label'), tabindex: region?.getAttribute('tabindex'),
      caption: table?.querySelector('caption')?.textContent,
      headers: [...(table?.querySelectorAll('th') ?? [])].map(h => h.textContent + '/' + h.getAttribute('scope')),
      rows: table?.querySelectorAll('tbody tr').length
    }
  })()`)
  console.log(JSON.stringify(t))
  check('dashboard table view replaces the canvas', t.img === false && t.pressed === 'false,true')
  check('table is a named, focusable region', t.role === 'region' && t.name === 'Sales by category: data table' && t.tabindex === '0')
  check('table has a caption and scoped column headers', t.caption === 'Sales by category' && t.headers.length >= 2 && t.headers.every((h) => h.endsWith('/col')) && t.rows > 0)
  await js(`document.querySelector('[data-item="p1"] .chart-table').focus()`)
  check('table region takes keyboard focus', await js(`document.activeElement.classList.contains('chart-table')`))
  await shot('a11y-2-dashboard-table')
  await js(`document.querySelector('[data-item="p1"] [aria-label="View of Sales by category"] button:first-child').click()`)
  await sleep(1500)
  check('switching back restores the labelled chart', (await js(`document.querySelector('[data-item="p1"] [role="img"]')?.getAttribute('aria-label')`))?.startsWith('Sales by category (bar chart).'))

  // --- Explore ---
  await tab('Explore')
  await sleep(2500)
  const explore = await js(`({
    img: document.querySelector('.chart-wrap [role="img"]')?.getAttribute('aria-label') ?? null,
    view: [...document.querySelectorAll('[role="group"][aria-label="View"] button')].map(b => b.textContent + ':' + b.getAttribute('aria-pressed')).join(' ')
  })`)
  console.log('explore:', JSON.stringify(explore))
  check('explore chart has a label', !!explore.img && /Fields: /.test(explore.img) && /chart\)\./.test(explore.img))
  check('explore Chart / Table switch', explore.view === 'Chart:true Table:false')
  await shot('a11y-3-explore-chart')
  await js(`[...document.querySelectorAll('[role="group"][aria-label="View"] button')].find(b => b.textContent === 'Table').click()`)
  await sleep(1500)
  const et = await js(`(() => { const r = document.querySelector('.chart-table'); return { role: r?.getAttribute('role'), caption: r?.querySelector('caption')?.textContent, th: r?.querySelectorAll('th[scope="col"]').length } })()`)
  console.log('explore table:', JSON.stringify(et))
  check('explore table is a captioned region', et.role === 'region' && !!et.caption && et.th > 0)
  await shot('a11y-4-explore-table')

  console.log(failed === 0 ? '\nall checks passed' : `\n${failed} check(s) failed`)
  app.exit(failed === 0 ? 0 : 1)
})
