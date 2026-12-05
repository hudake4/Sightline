// Dev tool: draws chart types in Explore in light and dark and saves a screenshot of each.
// (Commas, not colons: Electron exits at startup when two arguments look like scheme:path.)
// Each plot is `chart,x,y[,agg[,bin]]`; the screenshot is named after the plot and theme.
// Usage: electron scripts/capture-plots.cjs <data-file> <out-dir> <plot> [<plot> ...]
//   e.g. electron scripts/capture-plots.cjs sample-data/retail-orders.csv shots waterfall,category,profit funnel,region,sales
const { app, BrowserWindow, nativeTheme } = require('electron')
const { appendFileSync, writeFileSync, mkdirSync } = require('node:fs')
const { join } = require('node:path')

const outDir = process.argv[3]
const plots = process.argv.slice(4)
mkdirSync(outDir, { recursive: true })
process.argv.splice(3) // leave only the data file for the app's own launch-path handling
// Own profile and session: the capture must not read or overwrite the real autosaved session.
app.setPath('userData', join(outDir, 'profile'))
process.env.SIGHTLINE_SESSION_DIR = join(outDir, 'session')
require('../out/main/index.js')

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
// A packaged GUI process prints nowhere you can see, so progress also goes to <out-dir>/capture.log.
const log = (...a) => { console.log(...a); appendFileSync(join(outDir, 'capture.log'), a.join(' ') + '\n') }

app.whenReady().then(async () => {
  try {
  await sleep(500)
  const win = BrowserWindow.getAllWindows()[0]
  win.setSize(1440, 900)
  const js = (code) => win.webContents.executeJavaScript(code)
  const setSelect = (index, value) =>
    js(`(() => { const s = document.querySelectorAll('.shelves select')[${index}]; if (!s) return 'missing select ${index}'; Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(s, ${JSON.stringify(value)}); s.dispatchEvent(new Event('change', { bubbles: true })); return 'ok' })()`)
  const label = (text) => js(`(() => { const s = [...document.querySelectorAll('.shelves label')].find((l) => l.textContent.trim().startsWith(${JSON.stringify(text)})); const sel = s && s.querySelector('select'); return sel ? [...document.querySelectorAll('.shelves select')].indexOf(sel) : -1 })()`)

  await sleep(3000)
  await js(`[...document.querySelectorAll('.tabs button')].find((b) => b.textContent.startsWith('Explore')).click()`)
  await sleep(500)
  for (const plot of plots) {
    const [chart, x, y, agg, bin] = plot.split(',')
    const title = chart[0].toUpperCase() + chart.slice(1)
    log(await js(`(() => { const b = [...document.querySelectorAll('.chart-types button')].find((b) => b.textContent.trim() === ${JSON.stringify(title)}); if (!b) return 'missing chart ${chart}'; b.click(); return 'ok' })()`))
    await sleep(300)
    log('x', await setSelect(0, x))
    await sleep(200)
    log('y', await setSelect(1, y))
    await sleep(200)
    if (agg) log('agg', await setSelect(await label('Aggregate'), agg))
    if (bin) log('bin', await setSelect(await label('Group dates by'), bin))
    for (const theme of ['light', 'dark']) {
      nativeTheme.themeSource = theme
      await sleep(2000)
      writeFileSync(join(outDir, `${plot.replace(/\W+/g, '_')}-${theme}.png`), (await win.webContents.capturePage()).toPNG())
      log('saved', plot, theme, await js(`document.querySelector('.chart-card header .small-text')?.textContent ?? ''`))
    }
  }
  } catch (e) {
    log('FAILED', e && e.stack ? e.stack : e)
  }
  app.quit()
})
