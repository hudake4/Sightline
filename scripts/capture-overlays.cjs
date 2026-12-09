// Dev tool: draws charts with trend and reference lines (issue #57) in Explore and saves a screenshot of each, in light
// and dark. Each chart is `chart,x,y[,agg[,bin]]` followed by `+line` switches, e.g. `scatter,Height,Weight+trend+average`.
// Switches: trend, forecast (#67), average, median, constant=<value>. (Commas, not colons: Electron exits at startup on `scheme:path` arguments.)
// Usage: electron scripts/capture-overlays.cjs <data-file> <out-dir> <chart> [<chart> ...]
const { app, BrowserWindow, nativeTheme } = require('electron')
const { appendFileSync, writeFileSync, mkdirSync } = require('node:fs')
const { join } = require('node:path')

const outDir = process.argv[3]
const plots = process.argv.slice(4)
mkdirSync(outDir, { recursive: true })
process.argv.splice(3)
// Own profile and session: the capture must not read or overwrite the real autosaved session.
app.setPath('userData', join(outDir, 'profile'))
process.env.SIGHTLINE_SESSION_DIR = join(outDir, 'session')
mkdirSync(process.env.SIGHTLINE_SESSION_DIR, { recursive: true })
require('../out/main/index.js')

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const log = (...a) => { console.log(...a); appendFileSync(join(outDir, 'capture.log'), a.join(' ') + '\n') }

app.whenReady().then(async () => {
  try {
    await sleep(500)
    const win = BrowserWindow.getAllWindows()[0]
    win.setSize(1440, Number(process.env.SIGHTLINE_CAPTURE_HEIGHT) || 900)
    const js = (code) => win.webContents.executeJavaScript(code)
    const setSelect = (index, value) =>
      js(`(() => { const s = document.querySelectorAll('.shelves select')[${index}]; if (!s) return 'missing select ${index}'; Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(s, ${JSON.stringify(value)}); s.dispatchEvent(new Event('change', { bubbles: true })); return 'ok' })()`)
    const label = (text) => js(`(() => { const s = [...document.querySelectorAll('.shelves label')].find((l) => l.textContent.trim().startsWith(${JSON.stringify(text)})); const sel = s && s.querySelector('select'); return sel ? [...document.querySelectorAll('.shelves select')].indexOf(sel) : -1 })()`)
    // Turns a switch of the Lines box on (when it is off).
    const check = (text) => js(`(() => { const l = [...document.querySelectorAll('.overlay-controls label')].find((l) => l.textContent.trim().startsWith(${JSON.stringify(text)})); const i = l && l.querySelector('input'); if (!i) return 'missing ${text}'; if (!i.checked) i.click(); return 'ok' })()`)
    const level = (v) => js(`(() => { const i = document.querySelector('.overlay-controls .constant-value'); if (!i) return 'missing level'; Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(i, ${JSON.stringify(String(v))}); i.dispatchEvent(new Event('input', { bubbles: true })); return 'ok' })()`)

    // SIGHTLINE_CAPTURE_PIN=1: also pin each chart, then check what the dashboard exports see: the picture the PNG / HTML
    // exports use (`__sightlineSnapshot`, read while the dashboard is laid out for paper), its text alternative, and that
    // the autosaved session holds the settings on both the chart and its pin.
    const pinAndExport = async (plot) => {
      const tab = (name) => js(`[...document.querySelectorAll('.tabs button')].find((b) => b.textContent.startsWith(${JSON.stringify(name)})).click()`)
      await js(`[...document.querySelectorAll('.chart-card header button')].find((b) => b.textContent.trim() === 'Pin to dashboard').click()`)
      await tab('Dashboard')
      await sleep(1500)
      await js(`window.__sightlinePrepare(true)`)
      const snap = await js(`window.__sightlineSnapshot()`)
      const charts = snap.items.filter((i) => i.kind === 'chart')
      const last = charts[charts.length - 1]
      log('paper snapshot', plot, last.image ? `image ${last.image.length} chars` : 'NO IMAGE', '|', last.alt)
      if (last.image) writeFileSync(join(outDir, `${plot.replace(/\W+/g, '_')}-dashboard-export.png`), Buffer.from(last.image.split(',')[1], 'base64'))
      await js(`window.__sightlinePrepare(false)`)
      await sleep(3500)
      const { readFileSync, existsSync } = require('node:fs')
      const file = join(outDir, 'session', 'last-session.sightline')
      const saved = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : null
      const pins = saved ? saved.pins.filter((p) => p.spec) : []
      const mine = (s) => s && JSON.stringify([s.trend ?? null, s.forecast ?? null, s.refLines ?? null])
      log('session', saved ? `dataset ${mine(saved.datasets[0].spec)} | last pin ${mine(pins[pins.length - 1]?.spec)}` : 'no autosaved session')
      await tab('Explore')
      await sleep(800)
    }

    await sleep(3000)
    await js(`[...document.querySelectorAll('.tabs button')].find((b) => b.textContent.startsWith('Explore')).click()`)
    await sleep(500)
    for (const plot of plots) {
      const [spec, ...switches] = plot.split('+')
      const [chart, x, y, agg, bin] = spec.split(',')
      const title = chart[0].toUpperCase() + chart.slice(1)
      log(await js(`(() => { const b = [...document.querySelectorAll('.chart-types button')].find((b) => b.textContent.trim() === ${JSON.stringify(title)}); if (!b) return 'missing chart ${chart}'; b.click(); return 'ok' })()`))
      await sleep(300)
      log('x', await setSelect(0, x))
      await sleep(200)
      log('y', await setSelect(1, y ?? ''))
      await sleep(200)
      if (agg) log('agg', await setSelect(await label('Aggregate'), agg))
      if (bin) log('bin', await setSelect(await label('Group dates by'), bin))
      for (const s of switches) {
        if (s === 'trend') log('trend', await check('Trend line'))
        else if (s === 'forecast') log('forecast', await check('Forecast'))
        else if (s === 'average') log('average', await check('Average'))
        else if (s === 'median') log('median', await check('Median'))
        else if (s.startsWith('constant=')) {
          log('constant', await check('Constant'))
          log('level', await level(s.slice('constant='.length)))
        }
        await sleep(300)
      }
      for (const theme of ['light', 'dark']) {
        nativeTheme.themeSource = theme
        await sleep(2500)
        writeFileSync(join(outDir, `${plot.replace(/\W+/g, '_')}-${theme}.png`), (await win.webContents.capturePage()).toPNG())
        log('saved', plot, theme, await js(`document.querySelector('.chart-card header .small-text')?.textContent ?? ''`))
      }
      if (process.env.SIGHTLINE_CAPTURE_PIN === '1') await pinAndExport(plot)
      // Leave the next chart a clean slate: switches survive a chart-type change, so turn them back off.
      await js(`[...document.querySelectorAll('.overlay-controls input[type=checkbox]')].forEach((i) => { if (i.checked) i.click() })`)
      await sleep(200)
    }
  } catch (e) {
    log('FAILED', e && e.stack ? e.stack : e)
  }
  app.quit()
})
