// Dev tool: screenshots the candlestick, parallel-coordinates and scatter-matrix charts in Explore (light and dark).
// Unlike capture-wells.cjs it also fills single-field shelves (the candlestick's date and open/high/low/close).
// Each shot is `<Chart label>;<shelf label>=<field>;...` (a shelf is matched by the start of its label; repeat a
// multi-field shelf to add several fields). An optional `;timeBin=<month|week|...>` sets 'Group dates by', and
// `;view=Table` switches to the Table view.
// Usage: electron scripts/capture-ohlc-multi.cjs <data-file> <out-dir> <shot> [<shot> ...]
//   e.g. electron scripts/capture-ohlc-multi.cjs ohlc.csv shots "Candlestick;Date=date;Open=open;High=high;Low=low;Close=close"
const { app, BrowserWindow, nativeTheme } = require('electron')
const { appendFileSync, writeFileSync, mkdirSync } = require('node:fs')
const { join, resolve } = require('node:path')

process.argv[2] = resolve(process.argv[2])
const outDir = process.argv[3]
const shots = process.argv.slice(4)
mkdirSync(outDir, { recursive: true })
process.argv.splice(3)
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
    win.setSize(1440, Number(process.env.CAPTURE_HEIGHT) || 900)
    const js = (code) => win.webContents.executeJavaScript(code)
    await sleep(2500)
    await js(`localStorage.setItem('sightline.previewCharts', '1')`)
    win.webContents.reload()
    await sleep(3500)
    await js(`[...document.querySelectorAll('.tabs button')].find((b) => b.textContent.startsWith('Explore')).click()`)
    await sleep(500)
    for (const shot of shots) {
      const [label, ...steps] = shot.split(';')
      log(label, await js(`(() => { const b = [...document.querySelectorAll('.chart-types button')].find((b) => b.textContent.trim() === ${JSON.stringify(label)}); if (!b) return 'missing chart'; b.click(); return 'ok' })()`))
      await sleep(400)
      let table = false
      for (const step of steps) {
        const [key, value] = step.split('=')
        if (key === 'view') { table = value === 'Table'; continue }
        log(' ', key, '=', value, await js(`(() => {
          const set = (sel, v) => { Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(sel, v); sel.dispatchEvent(new Event('change', { bubbles: true })) }
          if (${JSON.stringify(key)} === 'timeBin') {
            const row = [...document.querySelectorAll('label')].find((l) => l.textContent.startsWith('Group dates by'))
            if (!row) return 'no time-bin control'
            set(row.querySelector('select'), ${JSON.stringify(value)})
            return 'ok'
          }
          const shelf = [...document.querySelectorAll('.shelf')].find((s) => (s.querySelector('.shelf-label')?.textContent ?? '').trim().startsWith(${JSON.stringify(key)}))
          if (!shelf) return 'no shelf'
          const sel = [...shelf.querySelectorAll('select')].find((s) => !s.disabled && [...s.options].some((o) => o.value === ${JSON.stringify(value)}))
          if (!sel) return 'shelf does not take it'
          set(sel, ${JSON.stringify(value)})
          return 'ok'
        })()`))
        await sleep(300)
      }
      if (table) {
        await js(`[...document.querySelectorAll('button')].find((b) => b.textContent.trim() === 'Table')?.click()`)
        await sleep(500)
      }
      for (const theme of ['light', 'dark']) {
        nativeTheme.themeSource = theme
        await sleep(1800)
        writeFileSync(join(outDir, `${shot.replace(/\W+/g, '_')}-${theme}.png`), (await win.webContents.capturePage()).toPNG())
        log('saved', shot, theme, '|', await js(`[...document.querySelectorAll('.chart-msg')].map((m) => m.textContent).join(' / ')`))
      }
      if (table) await js(`[...document.querySelectorAll('button')].find((b) => b.textContent.trim() === 'Chart')?.click()`)
    }
  } catch (e) {
    log('FAILED', e && e.stack ? e.stack : e)
  }
  app.quit()
})
