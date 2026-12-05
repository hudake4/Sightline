// Dev tool: screenshots the KPI and radar charts in Explore, light and dark, at several chart sizes (a KPI is a
// dashboard tile, so how it scales down matters). Needs a build (`npm run build`).
// Usage: electron scripts/capture-kpi-radar.cjs <data-file> <out-dir>   (data with sales, profit, quantity, region, category, order_date)
// Each shot crops to the chart area only; `sizes` overrides its size with CSS so a 140 px tall tile can be seen.
const { app, BrowserWindow, nativeTheme } = require('electron')
const { appendFileSync, writeFileSync, mkdirSync } = require('node:fs')
const { join, resolve } = require('node:path')

process.argv[2] = resolve(process.argv[2])
const outDir = process.argv[3]
mkdirSync(outDir, { recursive: true })
process.argv.splice(3)
app.setPath('userData', join(outDir, 'profile'))
process.env.SIGHTLINE_SESSION_DIR = join(outDir, 'session')
mkdirSync(process.env.SIGHTLINE_SESSION_DIR, { recursive: true })
require('../out/main/index.js')

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const log = (...a) => { console.log(...a); appendFileSync(join(outDir, 'capture.log'), a.join(' ') + '\n') }

const BIG = [null] // natural size
const TILES = [[320, 200], [220, 130], [160, 90], [300, 120]]
const SHOTS = [
  { name: 'kpi-trend', chart: 'KPI', shelves: { 'Value': 'sales', 'Trend': 'order_date' }, agg: 'sum', bin: 'month', sizes: [...BIG, ...TILES] },
  { name: 'kpi-total', chart: 'KPI', shelves: { 'Value': 'sales', 'Trend': '' }, agg: 'sum', sizes: [...BIG, [320, 200], [160, 90]] },
  { name: 'kpi-count-year', chart: 'KPI', shelves: { 'Value': '', 'Trend': 'order_date' }, bin: 'year', sizes: [[320, 200]] },
  { name: 'radar-regions', chart: 'Radar', shelves: { 'Polygons': 'region' }, multi: ['sales', 'profit', 'quantity', 'discount', 'ship_days'], agg: 'avg', sizes: [...BIG, [320, 260]] },
  { name: 'radar-all', chart: 'Radar', shelves: { 'Polygons': '' }, multi: ['sales', 'profit', 'quantity', 'discount'], agg: 'avg', sizes: [...BIG, [320, 260]] }
]

app.whenReady().then(async () => {
  try {
    await sleep(500)
    const win = BrowserWindow.getAllWindows()[0]
    win.setSize(1440, 900)
    win.webContents.on('console-message', (_e, level, message) => level >= 2 && log('  [renderer]', message.slice(0, 400)))
    const js = (code) => win.webContents.executeJavaScript(code)
    await sleep(3000)
    await js(`[...document.querySelectorAll('.tabs button')].find((b) => b.textContent.startsWith('Explore')).click()`)
    await sleep(500)
    const setSelect = (finder, value) => js(`(() => {
      const sel = ${finder}
      if (!sel) return 'missing'
      Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(sel, ${JSON.stringify(value)})
      sel.dispatchEvent(new Event('change', { bubbles: true }))
      return 'ok ' + sel.value
    })()`)
    const shelf = (label) => `[...document.querySelectorAll('.shelf:not(.multi)')].find((s) => s.querySelector('.shelf-label')?.textContent.startsWith(${JSON.stringify(label)}))?.querySelector('select')`
    const labelled = (label) => `[...document.querySelectorAll('label.field-label')].find((l) => l.textContent.trim().startsWith(${JSON.stringify(label)}))?.querySelector('select')`
    for (const shot of SHOTS.filter((s) => !process.env.ONLY || s.name === process.env.ONLY)) {
      log(shot.name, await js(`(() => { const b = [...document.querySelectorAll('.chart-types button')].find((b) => b.textContent.trim() === ${JSON.stringify(shot.chart)}); if (!b) return 'missing chart'; b.click(); return 'ok' })()`))
      await sleep(400)
      // Clear the multi-field well first (the remove buttons), then add the requested fields in order.
      for (let i = 0; i < 12; i++) await js(`document.querySelector('.shelf.multi button[aria-label^="Remove "]')?.click()`)
      for (const f of shot.multi ?? []) {
        log(' +', f, await setSelect(`[...document.querySelectorAll('.shelf.multi select')].find((s) => !s.disabled && [...s.options].some((o) => o.value === ${JSON.stringify(f)}))`, f))
        await sleep(200)
      }
      for (const [label, value] of Object.entries(shot.shelves ?? {})) {
        log(' shelf', label, await setSelect(shelf(label), value))
        await sleep(200)
      }
      if (shot.agg) log(' agg', await setSelect(labelled('Aggregate'), shot.agg))
      if (shot.bin) log(' bin', await setSelect(labelled('Group dates by'), shot.bin))
      await sleep(600)
      for (const size of shot.sizes) {
        await js(`document.getElementById('capture-size')?.remove()`)
        if (size) await js(`(() => { const s = document.createElement('style'); s.id = 'capture-size'; s.textContent = '.chart-wrap { width: ${size[0]}px !important; height: ${size[1]}px !important; min-height: 0 !important }'; document.head.append(s) })()`)
        for (const theme of ['light', 'dark']) {
          nativeTheme.themeSource = theme
          await sleep(1200)
          const r = await js(`(() => { const b = document.querySelector('.chart-wrap').getBoundingClientRect(); return { x: Math.floor(b.x), y: Math.floor(b.y), width: Math.ceil(b.width), height: Math.ceil(b.height) } })()`)
          const crop = size ? r : { ...r, y: r.y - 60, height: r.height + 60 }
          writeFileSync(join(outDir, `${shot.name}-${size ? size.join('x') : 'full'}-${theme}.png`), (await win.webContents.capturePage(crop)).toPNG())
          log('saved', shot.name, size ? size.join('x') : 'full', theme, '|', await js(`[...document.querySelectorAll('.chart-msg')].map((m) => m.textContent).join(' / ')`))
        }
      }
      await js(`document.getElementById('capture-size')?.remove()`)
      // The Table view too, once per chart.
      await js(`[...document.querySelectorAll('.segmented button')].find((b) => b.textContent === 'Table')?.click()`)
      await sleep(500)
      log(' table', await js(`[...document.querySelectorAll('.chart-table th')].map((t) => t.textContent).join(' | ') + ' // ' + [...document.querySelectorAll('.chart-table tbody tr')].slice(0, 2).map((r) => [...r.children].map((c) => c.textContent).join(' | ')).join(' // ')`))
      await js(`[...document.querySelectorAll('.segmented button')].find((b) => b.textContent === 'Chart')?.click()`)
      await sleep(400)
    }
    if (process.env.DASH) {
      // Pin a KPI with a trend, a plain KPI and a radar, then look at the dashboard (cards are 320 px tall at least).
      const pin = async (chart, shelves, multi, agg, bin) => {
        await js(`[...document.querySelectorAll('.tabs button')].find((b) => b.textContent.startsWith('Explore'))?.click()`)
        await sleep(500)
        await js(`[...document.querySelectorAll('.chart-types button')].find((b) => b.textContent.trim() === ${JSON.stringify(chart)}).click()`)
        await sleep(300)
        for (let i = 0; i < 12; i++) await js(`document.querySelector('.shelf.multi button[aria-label^="Remove "]')?.click()`)
        for (const f of multi) await setSelect(`[...document.querySelectorAll('.shelf.multi select')].find((s) => !s.disabled && [...s.options].some((o) => o.value === ${JSON.stringify(f)}))`, f)
        for (const [label, value] of Object.entries(shelves)) await setSelect(shelf(label), value)
        if (agg) await setSelect(labelled('Aggregate'), agg)
        if (bin) await setSelect(labelled('Group dates by'), bin)
        await sleep(800)
        log(' pin', chart, await js(`(() => { const b = [...document.querySelectorAll('button')].find((b) => b.textContent.includes('Pin to dashboard')); if (!b) return 'missing'; b.click(); return 'ok' })()`))
        await sleep(300)
      }
      await pin('KPI', { Value: 'sales', Trend: 'order_date' }, [], 'sum', 'month')
      await pin('KPI', { Value: 'profit', Trend: '' }, [], 'avg')
      await pin('Radar', { Polygons: 'category' }, ['sales', 'profit', 'quantity', 'discount'], 'avg')
      await js(`[...document.querySelectorAll('.tabs button')].find((b) => b.textContent.startsWith('Dashboard')).click()`)
      await sleep(800)
      for (const theme of ['light', 'dark']) {
        nativeTheme.themeSource = theme
        await sleep(1800)
        writeFileSync(join(outDir, `dashboard-${theme}.png`), (await win.webContents.capturePage()).toPNG())
        log('saved dashboard', theme)
      }
    }
  } catch (e) {
    log('FAILED', e && e.stack ? e.stack : e)
  }
  app.quit()
})
