// Dev tool: launches the built app on a sample file, drives the UI and saves screenshots.
// Usage: electron scripts/capture.cjs <data-file> <out-dir> [step,...]
const { app, BrowserWindow } = require('electron')
const { writeFileSync, mkdirSync } = require('node:fs')
const { join } = require('node:path')

const outDir = process.argv[3]
mkdirSync(outDir, { recursive: true })
const steps = (process.argv[4] || 'profile,explore,insights').split(',')
process.argv.splice(3) // leave only the data file for the app's own launch-path handling
// Own profile and session folder: the app restores and autosaves the last session, which must not touch the real one.
app.setPath('userData', join(outDir, 'profile'))
process.env.SIGHTLINE_SESSION_DIR = join(outDir, 'session')
mkdirSync(process.env.SIGHTLINE_SESSION_DIR, { recursive: true }) // autosave swallows write errors, so a missing folder would silently disable it
require('../out/main/index.js')

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

app.whenReady().then(async () => {
  await sleep(500)
  const win = BrowserWindow.getAllWindows()[0]
  win.setSize(1440, 900)
  const js = (code) => win.webContents.executeJavaScript(code)
  const click = (text, exact = true) =>
    js(`(() => { const b = [...document.querySelectorAll('button')].find(b => ${exact ? 'b.textContent.trim() ===' : 'b.textContent.includes('} ${JSON.stringify(text)}${exact ? '' : ')'}); if (!b) return 'missing:' + ${JSON.stringify(text)}; b.click(); return 'ok' })()`)
  const shot = async (name) => {
    await sleep(1800)
    const img = await win.webContents.capturePage()
    writeFileSync(join(outDir, `${name}.png`), img.toPNG())
    console.log('saved', name)
  }
  await sleep(2500)
  for (const s of steps) {
    const [action, arg] = s.split(':')
    if (action === 'theme') { require('electron').nativeTheme.themeSource = arg; await shot(`theme-${arg}`) }
    else if (action === 'tab') { console.log(await click(arg)); await shot(`tab-${arg}`) }
    else if (action === 'select') {
      const [label, value] = arg.split('=')
      console.log(await js(`(() => { const l = [...document.querySelectorAll('label')].find(l => l.textContent.trim().startsWith(${JSON.stringify(label)})); const s = l && l.querySelector('select'); if (!s) return 'missing select'; Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(s, ${JSON.stringify(value)}); s.dispatchEvent(new Event('change', { bubbles: true })); return 'ok' })()`))
      await shot(`select-${label.replace(/\W+/g, '_')}`)
    }
    else if (action === 'range') {
      const [label, value] = arg.split('=')
      console.log(await js(`(() => { const l = [...document.querySelectorAll('label')].find(l => l.textContent.trim().startsWith(${JSON.stringify(label)})); const s = l && l.querySelector('input[type=range]'); if (!s) return 'missing range'; Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(s, ${JSON.stringify(value)}); s.dispatchEvent(new Event('input', { bubbles: true })); return 'ok' })()`))
      await shot(`range-${label.replace(/\W+/g, '_')}`)
    }
    else if (action === 'clickxy') {
      const [, x, y] = s.split(':').map(Number).length ? [0, ...s.split(':').slice(1).map(Number)] : []
      win.webContents.sendInputEvent({ type: 'mouseMove', x, y })
      await sleep(200)
      win.webContents.sendInputEvent({ type: 'mouseDown', x, y, button: 'left', clickCount: 1 })
      win.webContents.sendInputEvent({ type: 'mouseUp', x, y, button: 'left', clickCount: 1 })
      await shot(`clickxy-${x}-${y}`)
    }
    else if (action === 'chart') { console.log(await click(arg)); await shot(`chart-${arg}`) }
    else if (action === 'profile' || action === 'explore' || action === 'insights' || action === 'data' || action === 'dashboard') {
      console.log(await click(action[0].toUpperCase() + action.slice(1)))
      await shot(action)
    } else if (action === 'click') { console.log(await click(arg, false)); await shot(`click-${arg.replace(/\W+/g, '_')}`) }
  }
  app.quit()
})
