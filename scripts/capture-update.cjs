// Dev tool: shows the auto-update prompt (issue #52) in the built app and saves screenshots, light and dark.
// The app is not packaged here, so the updater itself never runs; this script plays the main process and sends the
// 'update-state' events the real updater would, then checks the prompt: role, wording, buttons, keyboard, dismissal.
// Exits non-zero if an expectation fails.
// Usage: electron scripts/capture-update.cjs <data-file> <out-dir>   (e.g. sample-data/retail-orders.csv)
const { app, BrowserWindow, nativeTheme } = require('electron')
const { writeFileSync, mkdirSync } = require('node:fs')
const { join } = require('node:path')

const outDir = process.argv[3]
mkdirSync(outDir, { recursive: true })
process.argv.splice(3) // leave only the data file for the app's own launch-path handling
app.setPath('userData', join(outDir, 'profile'))
process.env.SIGHTLINE_SESSION_DIR = join(outDir, 'session')
mkdirSync(process.env.SIGHTLINE_SESSION_DIR, { recursive: true })
require('../out/main/index.js')

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
let failed = 0
const check = (name, ok, detail = '') => {
  if (!ok) failed++
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${detail ? ` -- ${detail}` : ''}`)
}

process.on('unhandledRejection', (e) => {
  console.log('FAIL unhandled error:', e)
  app.exit(1)
})

app.whenReady().then(async () => {
  await sleep(500)
  const win = BrowserWindow.getAllWindows()[0]
  win.setSize(1440, 900)
  const wc = win.webContents
  const js = (code) => wc.executeJavaScript(code)
  const shot = async (name) => {
    await sleep(700)
    // capturePage sometimes fails right after a reload or a theme change; the window is fine a moment later.
    for (let attempt = 1; ; attempt++) {
      try {
        writeFileSync(join(outDir, `${name}.png`), (await wc.capturePage()).toPNG())
        break
      } catch (e) {
        if (attempt === 5) throw e
        await sleep(800)
      }
    }
    console.log('saved', name)
  }
  const send = (state) => wc.send('update-state', state)
  const prompt = () =>
    js(`(() => { const p = document.querySelector('.update-prompt'); return p ? { role: p.getAttribute('role'), text: p.querySelector('span')?.textContent, buttons: [...p.querySelectorAll('button')].map(b => b.textContent.trim()) } : null })()`)
  const active = () => js(`document.activeElement?.closest('.update-prompt') ? document.activeElement.textContent.trim() : (document.activeElement?.tagName ?? '')`)
  const key = async (keyCode) => {
    wc.sendInputEvent({ type: 'keyDown', keyCode })
    // A button is activated by Enter's character event, not by the key event alone.
    if (keyCode === 'Return') wc.sendInputEvent({ type: 'char', keyCode: '\r' })
    wc.sendInputEvent({ type: 'keyUp', keyCode })
    await sleep(120)
  }
  /** Tabs from the top of the page until focus lands on a prompt button; returns how many presses it took (or -1). */
  const tabIntoPrompt = async () => {
    await js(`document.activeElement?.blur(); window.scrollTo(0, 0)`)
    for (let i = 1; i <= 40; i++) {
      await key('Tab')
      if (await js(`!!document.activeElement?.closest('.update-prompt')`)) return i
    }
    return -1
  }

  await sleep(2500)
  check('no prompt before the main process reports anything', (await prompt()) === null)
  // Tidy state for a stable picture: Explore tab with the sample data.
  await js(`[...document.querySelectorAll('.tabs button')].find(b => b.textContent.startsWith('Explore'))?.click()`)
  await sleep(1200)

  for (const theme of ['light', 'dark']) {
    nativeTheme.themeSource = theme
    await sleep(300)

    // --- installed variant: an update has been downloaded ---
    send({ status: 'ready', version: '0.9.0' })
    await sleep(400)
    let p = await prompt()
    check(`[${theme}] ready: prompt is a status region`, p?.role === 'status')
    check(`[${theme}] ready: wording`, p?.text === 'Update ready: Sightline 0.9.0. It installs when you restart.' && p.buttons.join('|') === 'Restart now|Later', JSON.stringify(p))
    await shot(`update-installed-${theme}`)
    const tabs = await tabIntoPrompt()
    check(`[${theme}] ready: keyboard reaches the prompt`, tabs > 0, `${tabs} Tab presses`)
    check(`[${theme}] ready: first stop is Restart now`, (await active()) === 'Restart now')
    await key('Tab')
    check(`[${theme}] ready: next stop is Later`, (await active()) === 'Later')
    await shot(`update-installed-${theme}-focus`)
    await key('Return')
    check(`[${theme}] ready: Later dismisses it`, (await prompt()) === null)

    // --- states that must show nothing ---
    for (const s of [{ status: 'checking' }, { status: 'current' }, { status: 'downloading', version: '0.9.0' }, { status: 'error' }]) {
      await js(`window.__noop = 1`)
      send(s)
      await sleep(150)
      check(`[${theme}] ${s.status}: no prompt (silent)`, (await prompt()) === null)
    }

    // --- portable variant: only a link to the release page ---
    send({ status: 'portable', version: '0.9.0' })
    await sleep(400)
    p = await prompt()
    check(`[${theme}] portable: prompt is a status region`, p?.role === 'status')
    check(`[${theme}] portable: only the release page link, no restart`, p?.text === 'Sightline 0.9.0 is available. The portable version cannot update itself.' && p.buttons.join('|') === 'Open release page|Dismiss', JSON.stringify(p))
    await shot(`update-portable-${theme}`)
    check(`[${theme}] portable: keyboard reaches the prompt`, (await tabIntoPrompt()) > 0)
    check(`[${theme}] portable: first stop is Open release page`, (await active()) === 'Open release page')
    await key('Escape')
    check(`[${theme}] portable: Esc dismisses it`, (await prompt()) === null)

    // The prompt going away and coming back shows it again (a dismissal belongs to one state).
    send({ status: 'idle' })
    await sleep(200)
  }

  // A renderer that mounts after the event still learns the state (pull on mount): the main process answered idle.
  check('state pull on mount returns idle when nothing happened', (await js(`window.sightline.updateState().then(s => s.status)`)) === 'idle')

  console.log(failed === 0 ? '\nall checks passed' : `\n${failed} check(s) failed`)
  app.exit(failed === 0 ? 0 : 1)
})
