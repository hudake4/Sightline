// Dev tool: screenshots the field wells of extended chart types in Explore (light and dark), including ones still
// 'planned', which this turns on through the `sightline.previewCharts` flag.
// Each shot is `<Chart label>[,<field>...]`; the fields are added in order to the chart's multi-field wells.
// Usage: electron scripts/capture-wells.cjs <data-file> <out-dir> <shot> [<shot> ...]
//   e.g. electron scripts/capture-wells.cjs sample-data/retail-orders.csv shots Bar "Sunburst,region,category" "Radar,sales,profit,quantity"
const { app, BrowserWindow, nativeTheme } = require('electron')
const { appendFileSync, writeFileSync, mkdirSync } = require('node:fs')
const { join, resolve } = require('node:path')

// Absolute, so the session restored after the reload below still finds the file.
process.argv[2] = resolve(process.argv[2])
const outDir = process.argv[3]
const shots = process.argv.slice(4)
mkdirSync(outDir, { recursive: true })
process.argv.splice(3) // leave only the data file for the app's own launch-path handling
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
    win.setSize(1440, 900)
    const js = (code) => win.webContents.executeJavaScript(code)
    await sleep(2500)
    // The picker reads the preview flag when the renderer starts, so set it and reload once.
    await js(`localStorage.setItem('sightline.previewCharts', '1')`)
    win.webContents.reload()
    await sleep(3500)
    await js(`[...document.querySelectorAll('.tabs button')].find((b) => b.textContent.startsWith('Explore')).click()`)
    await sleep(500)
    for (const shot of shots) {
      const [label, ...fields] = shot.split(',')
      log(label, await js(`(() => { const b = [...document.querySelectorAll('.chart-types button')].find((b) => b.textContent.trim() === ${JSON.stringify(label)}); if (!b) return 'missing chart'; b.click(); return 'ok' })()`))
      await sleep(400)
      for (const f of fields) {
        // Add to the first multi-field well that still has room and offers the field.
        log(' +', f, await js(`(() => {
          const sel = [...document.querySelectorAll('.shelf.multi select')].find((s) => !s.disabled && [...s.options].some((o) => o.value === ${JSON.stringify(f)}))
          if (!sel) return 'no well takes it'
          Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(sel, ${JSON.stringify(f)})
          sel.dispatchEvent(new Event('change', { bubbles: true }))
          return 'ok'
        })()`))
        await sleep(250)
      }
      for (const theme of ['light', 'dark']) {
        nativeTheme.themeSource = theme
        await sleep(1500)
        writeFileSync(join(outDir, `${shot.replace(/\W+/g, '_')}-${theme}.png`), (await win.webContents.capturePage()).toPNG())
        log('saved', shot, theme, '|', await js(`[...document.querySelectorAll('.chart-msg')].map((m) => m.textContent).join(' / ')`))
      }
    }
  } catch (e) {
    log('FAILED', e && e.stack ? e.stack : e)
  }
  app.quit()
})
