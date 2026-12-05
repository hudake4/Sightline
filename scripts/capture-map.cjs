// Dev tool: screenshots the map chart in Explore (light and dark).
// Each shot is `<name>|<shelf label>=<field>|...`; shelves are matched by the start of their label, and `view=table`
// switches to the Table view. A shot with no shelves shows what choosing the map fills in by itself.
// (No colons: Electron's launcher refuses arguments that look like URLs.)
// Usage: electron scripts/capture-map.cjs <data-file> <out-dir> <shot> [<shot> ...]
//   e.g. electron scripts/capture-map.cjs countries.csv shots "auto" "sales|Region=country|Value=sales" "table|view=table"
const { app, BrowserWindow, nativeTheme } = require('electron')
const { appendFileSync, writeFileSync, mkdirSync } = require('node:fs')
const { join, resolve } = require('node:path')

process.argv[2] = resolve(process.argv[2])
const outDir = process.argv[3]
const shots = process.argv.slice(4)
mkdirSync(outDir, { recursive: true })
process.argv.splice(3)
// Own profile and session: the capture must not read or overwrite the real autosaved session.
app.setPath('userData', join(outDir, 'profile'))
process.env.SIGHTLINE_SESSION_DIR = join(outDir, 'session')
mkdirSync(process.env.SIGHTLINE_SESSION_DIR, { recursive: true })
require('../out/main/index.js')

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const log = (...a) => {
  console.log(...a)
  appendFileSync(join(outDir, 'capture.log'), a.join(' ') + '\n')
}

app.whenReady().then(async () => {
  try {
    await sleep(500)
    const win = BrowserWindow.getAllWindows()[0]
    win.setSize(1440, 900)
    const js = (code) => win.webContents.executeJavaScript(code)
    await sleep(3000)
    await js(`[...document.querySelectorAll('.tabs button')].find((b) => b.textContent.startsWith('Explore')).click()`)
    await sleep(500)
    for (const shot of shots) {
      const [name, ...steps] = shot.split('|')
      log(name, await js(`(() => { const b = [...document.querySelectorAll('.chart-types button')].find((b) => b.textContent.trim() === 'Map'); if (!b) return 'no Map button'; b.click(); return 'ok' })()`))
      await sleep(400)
      for (const step of steps) {
        const [shelf, field] = step.split('=')
        if (shelf === 'view') {
          log(' view', field, await js(`(() => { const b = [...document.querySelectorAll('.segmented button')].find((b) => b.textContent.trim().toLowerCase() === ${JSON.stringify(field)}); b?.click(); return b ? 'ok' : 'missing' })()`))
        } else {
          log(' ', shelf, '=', field, await js(`(() => {
            const s = [...document.querySelectorAll('.shelf')].find((s) => s.querySelector('.shelf-label')?.textContent.trim().startsWith(${JSON.stringify(shelf)}))
            const sel = s?.querySelector('select')
            if (!sel) return 'no shelf'
            Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(sel, ${JSON.stringify(field)})
            sel.dispatchEvent(new Event('change', { bubbles: true }))
            return sel.value === ${JSON.stringify(field)} ? 'ok' : 'not offered'
          })()`))
        }
        await sleep(300)
      }
      for (const theme of ['light', 'dark']) {
        nativeTheme.themeSource = theme
        await sleep(1800)
        writeFileSync(join(outDir, `${name}-${theme}.png`), (await win.webContents.capturePage()).toPNG())
        log('saved', name, theme, '|', await js(`[...document.querySelectorAll('.chart-msg')].map((m) => m.textContent).join(' / ')`))
      }
      // Back to the chart for the next shot.
      await js(`[...document.querySelectorAll('.segmented button')].find((b) => b.textContent.trim() === 'Chart')?.click()`)
    }
  } catch (e) {
    log('FAILED', e && e.stack ? e.stack : e)
  }
  app.quit()
})
