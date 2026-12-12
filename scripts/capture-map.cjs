// Dev tool: screenshots the map chart in Explore (light and dark).
// Each shot is `<name>|<shelf label>=<field>|...`; shelves are matched by the start of their label, and `view=table`
// switches to the Table view. A shot with no shelves shows what choosing the map fills in by itself.
// (No colons: Electron's launcher refuses arguments that look like URLs.)
// Usage: electron scripts/capture-map.cjs <data-file> <out-dir> <shot> [<shot> ...]
//   e.g. electron scripts/capture-map.cjs countries.csv shots "auto" "sales|Region=country|Value=sales" "table|view=table"
// `shorter=<n>` makes the chart n x 100 px shorter, so the whole chart card fits a 900 px window.
// `zoom=<n>` scrolls the wheel n notches over the middle of the map (a zoom resets when the next shot redraws the chart).
// `opt <label>=<value>` sets a display setting (a select by its option's text, a checkbox with `on` / `off`):
//   "heat|Latitude=Latitude|Longitude=Longitude|opt Draw locations as=Heatmap" "log|Region=country|opt Color scale=Logarithmic|opt Reverse colors=on"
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
    // Tall enough for the whole chart card below the shelves; CAPTURE_HEIGHT=900 gives the README stills' size.
    win.setContentSize(1440, Number(process.env.CAPTURE_HEIGHT) || 1300)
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
        if (shelf === 'shorter') {
          // Shortens the chart by 100 px per notch with the height handle's keyboard control (Home puts it back).
          await js(`document.querySelector('.chart-card .resize-bottom').focus()`)
          for (let i = 0; i < Number(field); i++)
            for (const type of ['keyDown', 'keyUp']) win.webContents.sendInputEvent({ type, keyCode: 'Up', modifiers: ['shift'] })
          await sleep(500)
          // Focusing the handle scrolled it into view and drew its focus ring: undo both for the screenshot.
          await js(`(() => { document.activeElement.blur(); for (let e = document.querySelector('.chart-card'); e; e = e.parentElement) if (e.scrollTop > 0) e.scrollTop = 0 })()`)
          log(' shorter', field, 'ok')
        } else if (shelf === 'zoom') {
          // Scrolls the wheel over the middle of the map, `field` notches in.
          const at = await js(`(() => { const r = document.querySelector('.chart-card canvas').getBoundingClientRect(); return [Math.round(r.left + r.width / 2), Math.round(r.top + r.height / 2)] })()`)
          for (let i = 0; i < Number(field); i++) {
            win.webContents.sendInputEvent({ type: 'mouseWheel', x: at[0], y: at[1], deltaX: 0, deltaY: 120 })
            await sleep(40)
          }
          log(' zoom', field, 'ok')
        } else if (shelf.startsWith('opt ')) {
          // A display setting beside the shelves: a select (`opt Color scale=Logarithmic`) or a checkbox (`opt Reverse colors=on`).
          const label = shelf.slice(4)
          log(' ', label, '=', field, await js(`(() => {
            const l = [...document.querySelectorAll('.shelves label')].find((l) => l.textContent.trim().startsWith(${JSON.stringify(label)}))
            const sel = l?.querySelector('select')
            const box = l?.querySelector('input[type=checkbox]')
            if (sel) {
              const o = [...sel.options].find((o) => o.textContent.trim() === ${JSON.stringify(field)})
              if (!o) return 'not offered'
              Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(sel, o.value)
              sel.dispatchEvent(new Event('change', { bubbles: true }))
              return 'ok'
            }
            if (box) { if (box.checked !== (${JSON.stringify(field)} === 'on')) box.click(); return 'ok' }
            return 'no such setting'
          })()`))
        } else if (shelf === 'view') {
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
