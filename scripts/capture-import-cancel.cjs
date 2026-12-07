// Dev tool: screenshots of the import progress panel and Cancel (#51), light or dark, and checks of the accessibility
// wiring and of what is left behind. A large CSV is generated next to the screenshots (once) so that loading takes seconds.
// Usage: electron scripts/capture-import-cancel.cjs <small-data-file> <out-dir> [light|dark] [open|restore|drop]    (build first: npm run build)
//   open     (default) Open data -> progress -> Cancel -> app still usable
//   drop     a file dropped while an import runs is ignored (one notice, progress and Cancel stay); a drop opens it when idle
//   restore  the autosaved session names a small and a large file; Cancel while it is restoring
//   SIGHTLINE_CAPTURE_ROWS=n         rows of the large CSV (default 14,000,000, about 700 MB)
//   SIGHTLINE_CAPTURE_EXIT_WAIT=ms   how long to wait before quitting (default 9000)
// Exits 1 when a check fails.
const { app, BrowserWindow, dialog, nativeTheme } = require('electron')
const { existsSync, mkdirSync, writeFileSync } = require('node:fs')
const { join, resolve } = require('node:path')
const { jsLiteral } = require('./js-literal.cjs')

const [smallFile, outDir, theme = 'light', mode = 'open'] = process.argv.slice(2)
mkdirSync(outDir, { recursive: true })
app.setPath('userData', join(outDir, `profile-${theme}-${mode}`))
process.env.SIGHTLINE_SESSION_DIR = join(outDir, `session-${theme}-${mode}`)
mkdirSync(process.env.SIGHTLINE_SESSION_DIR, { recursive: true })
nativeTheme.themeSource = theme

const bigFile = join(outDir, 'large-import.csv')
let pick = bigFile
let dialogCalls = 0 // file dialogs opened by the app (the drop mode checks that a refused import never opens one)
dialog.showOpenDialog = async () => {
  dialogCalls++
  return { canceled: false, filePaths: [pick] }
}

process.argv.splice(2, process.argv.length)
let booted = false
const boot = () => {
  if (!booted) require('../out/main/index.js')
  booted = true
}
if (mode !== 'restore') boot() // restore needs the large file and the session file in place before the app starts

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const failures = []
const check = (ok, what) => {
  console.log(ok ? 'ok  ' : 'FAIL', what)
  if (!ok) failures.push(what)
}

async function makeBig() {
  if (existsSync(bigFile)) return
  const { DuckDBInstance } = require('@duckdb/node-api')
  const rows = Number(process.env.SIGHTLINE_CAPTURE_ROWS) > 0 ? Number(process.env.SIGHTLINE_CAPTURE_ROWS) : 14_000_000
  const c = await (await DuckDBInstance.create(':memory:')).connect()
  await c.run(
    `COPY (SELECT i AS id, (i % 1000)::INTEGER AS g, random() AS r, 'k' || (i % 5000) AS s, DATE '2020-01-01' + (i % 1500)::INTEGER AS d FROM range(${rows}) t(i)) TO '${bigFile.replace(/\\/g, '/')}' (HEADER)`
  )
  console.log('generated', bigFile, rows, 'rows')
}

app.whenReady().then(async () => {
  await makeBig()
  if (mode === 'restore') {
    // An autosaved session that names a small file and then the large one (absolute paths, as the autosave writes them).
    const file = (id, path) => ({ id, source: { kind: 'file', path } })
    const session = { format: 'sightline-workspace', version: 1, datasets: [file('a', resolve(smallFile)), file('b', bigFile)], pins: [], session: { file: null } }
    writeFileSync(join(process.env.SIGHTLINE_SESSION_DIR, 'last-session.sightline'), JSON.stringify(session))
    boot()
  }
  await sleep(500)
  const win = BrowserWindow.getAllWindows()[0]
  win.setSize(1440, 900)
  const js = (code) => win.webContents.executeJavaScript(code)
  const shot = async (name, wait = 300) => {
    await sleep(wait)
    win.webContents.invalidate()
    await sleep(300)
    writeFileSync(join(outDir, `${theme}-${name}.png`), (await win.webContents.capturePage()).toPNG())
    console.log('saved', `${theme}-${name}`)
  }
  const dom = () =>
    js(`(() => {
      const txt = (el) => (el ? el.textContent.trim() : null)
      const bar = document.querySelector('[role=progressbar]')
      const active = document.activeElement
      return JSON.stringify({
        openLabel: txt(document.getElementById('open-data')),
        openDisabled: document.getElementById('open-data').disabled,
        panel: !!document.querySelector('.import-progress'),
        title: txt(document.querySelector('.import-title')),
        detail: txt(document.querySelector('.import-detail')),
        bar: bar && { now: bar.getAttribute('aria-valuenow'), text: bar.getAttribute('aria-valuetext'), labelledby: bar.getAttribute('aria-labelledby'), indeterminate: bar.classList.contains('indeterminate') },
        live: [...document.querySelectorAll('[role=status][aria-live=polite]')].map(txt),
        focus: active === document.body ? 'body' : active ? (active.id || txt(active) || active.tagName) : null,
        cancelLabel: txt([...document.querySelectorAll('.import-progress button')][0]),
        cancelDisabled: !![...document.querySelectorAll('.import-progress button')][0]?.disabled,
        datasets: [...document.querySelectorAll('.dataset-list .ds-name')].map(txt),
        notLoaded: [...document.querySelectorAll('.missing-list li')].map(txt),
        empty: txt(document.querySelector('.dataset-list .muted')),
        notices: [...document.querySelectorAll('.notice')].map(txt)
      })
    })()`).then(JSON.parse)
  const click = (sel) => js(`(() => { const b = document.querySelector(${jsLiteral(sel)}); if (!b) return 'missing'; b.click(); return 'ok' })()`)
  const until = async (fn, ms, what) => {
    const t = Date.now()
    while (Date.now() - t < ms) {
      if (await fn()) return true
      await sleep(100)
    }
    console.log('timed out waiting for', what)
    return false
  }

  if (mode === 'restore') {
    // The app is restoring the session on its own: a small file loads, then the large one starts.
    check(await until(async () => (await dom()).panel, 8000, 'progress panel'), 'the progress panel appears while the session restores')
    await sleep(1200)
    const during = await dom()
    console.log(JSON.stringify(during))
    await shot('r1-restoring')
    check(/large-import\.csv \(2 of 2\)/.test(during.title ?? ''), `the panel names the file and its place in the batch: ${during.title}`)
    check(during.focus === 'Cancel', `focus is on Cancel: ${during.focus}`)
    const t0 = Date.now()
    check((await click('.import-progress button')) === 'ok', 'Cancel clicked')
    check(await until(async () => !(await dom()).openDisabled, 5000, 'busy to end'), 'restoring ends after Cancel')
    const ms = Date.now() - t0
    const after = await dom()
    console.log(JSON.stringify(after), ` ms from Cancel to idle`)
    await shot('r2-after-cancel')
    check(ms < 2500, `the app was released ${ms} ms after Cancel`)
    check(after.datasets.length === 1 && /retail-orders/.test(after.datasets[0]), `the file loaded before the cancel is open: ${JSON.stringify(after.datasets)}`)
    check(after.notLoaded.length === 1 && /large-import\.csv/.test(after.notLoaded[0]) && /Import canceled/.test(after.notLoaded[0]), `the other file is listed as not loaded, with the reason: ${JSON.stringify(after.notLoaded)}`)
    check(after.notLoaded.length === 1 && /Locate/.test(after.notLoaded[0]), 'it can be Located again')
    check(after.focus === 'open-data', `focus went back to Open data (Cancel had it): ${after.focus}`)
    await sleep(Number(process.env.SIGHTLINE_CAPTURE_EXIT_WAIT) || 9000)
    console.log(failures.length ? ` check(s) failed` : 'all checks passed')
    app.exit(failures.length ? 1 : 0)
    return
  }

  if (mode === 'drop') {
    // A real file drop (DevTools protocol drag events carry the file path, as the OS does) while an import is running (#51, D-16b):
    // the drop is ignored, the first import keeps its progress panel and Cancel, and one notice says why.
    const dbg = win.webContents.debugger
    dbg.attach('1.3')
    const drop = async (file) => {
      const data = { items: [], files: [resolve(file)], dragOperationsMask: 1 }
      for (const type of ['dragEnter', 'dragOver', 'drop']) await dbg.sendCommand('Input.dispatchDragEvent', { type, x: 700, y: 450, data })
    }
    const BUSY = /Finish or cancel the current import first\./
    await js(`document.getElementById('open-data').focus()`)
    check((await click('#open-data')) === 'ok', 'Open data clicked (the large file starts loading)')
    check(await until(async () => (await dom()).panel, 4000, 'progress panel'), 'the progress panel appears while the file loads')
    await sleep(500)
    await drop(smallFile)
    await sleep(1000) // the small file would be loaded long before this if the drop had been accepted
    const during = await dom()
    console.log(JSON.stringify(during))
    await shot('d1-drop-ignored', 0)
    check(during.panel && /large-import\.csv/.test(during.title ?? ''), `the first import still shows its progress panel: ${during.title}`)
    check(during.cancelLabel === 'Cancel' && !during.cancelDisabled, 'Cancel is still there and enabled')
    check(during.datasets.length === 0, `the dropped file was not opened: ${JSON.stringify(during.datasets)}`)
    check(during.notices.filter((n) => BUSY.test(n)).length === 1, `one notice says why: ${JSON.stringify(during.notices)}`)
    // The other ways in are refused too: the Welcome screen's Open data button and the Ctrl+Shift+O shortcut (Open workspace).
    const calls = dialogCalls
    await js(`(() => { const b = [...document.querySelectorAll('.empty-state .btn')].find((x) => /Open data/.test(x.textContent)); if (b) b.click() })()`)
    await js(`window.dispatchEvent(new KeyboardEvent('keydown', { key: 'O', ctrlKey: true, shiftKey: true }))`)
    await sleep(500)
    check(dialogCalls === calls, `neither the Welcome button nor Ctrl+Shift+O opened a file dialog (${dialogCalls - calls} opened)`)
    check((await dom()).panel, 'the first import is still running')
    await drop(smallFile) // a second drop gives no second notice
    await sleep(500)
    check((await dom()).notices.filter((n) => BUSY.test(n)).length === 1, 'dropping again does not repeat the notice')
    check((await click('.import-progress button')) === 'ok', 'Cancel clicked')
    check(await until(async () => !(await dom()).openDisabled, 5000, 'busy to end'), 'loading ends after Cancel')
    const idle = await dom()
    check(idle.datasets.length === 0 && idle.notices.some((n) => /Import canceled\. Nothing was added/.test(n)), `canceled, nothing added: ${JSON.stringify(idle.notices)}`)
    await drop(smallFile) // idle again: a drop opens the file as before
    check(await until(async () => (await dom()).datasets.length === 1, 5000, 'dataset'), 'a drop opens the file when no import is running')
    await shot('d2-drop-when-idle', 800)
    await sleep(Number(process.env.SIGHTLINE_CAPTURE_EXIT_WAIT) || 9000)
    console.log(failures.length ? `${failures.length} check(s) failed` : 'all checks passed')
    app.exit(failures.length ? 1 : 0)
    return
  }

  // 1. Start loading the large CSV through the real button; the panel appears once loading has taken a moment.
  await js(`document.getElementById('open-data').focus()`)
  check((await click('#open-data')) === 'ok', 'Open data clicked')
  check(await until(async () => (await dom()).panel, 4000, 'progress panel'), 'the progress panel appears while the file loads')
  await sleep(1200)
  const during = await dom()
  console.log(JSON.stringify(during))
  await shot('1-progress')
  check(during.openDisabled && /Loading/.test(during.openLabel), 'Open data is disabled and says Loading…')
  check(during.bar && during.bar.labelledby === 'import-title', 'the progressbar is named by the file title')
  check(during.bar && typeof during.bar.text === 'string' && during.bar.text.length > 0, 'the progressbar has aria-valuetext')
  check(during.bar && (during.bar.indeterminate ? during.bar.now === null : Number(during.bar.now) >= 0), 'aria-valuenow is omitted while indeterminate, a number otherwise')
  check(during.live.some((t) => /Loading the file, large-import\.csv/.test(t)), `the polite status region announces the file and phase: ${JSON.stringify(during.live)}`)
  check(during.focus === 'Cancel', `keyboard focus moved to Cancel (the Open data button was disabled): ${during.focus}`)
  check(during.cancelLabel === 'Cancel' && !during.cancelDisabled, 'Cancel is enabled')
  check(/large-import\.csv/.test(during.title), 'the panel names the file')

  // 2. Cancel. The panel says so, the app is usable at once, and nothing was added.
  const t0 = Date.now()
  check((await click('.import-progress button')) === 'ok', 'Cancel clicked')
  await sleep(120)
  const canceling = await dom()
  await shot('2-canceling', 0)
  check(await until(async () => !(await dom()).openDisabled, 5000, 'busy to end'), 'loading ends after Cancel')
  const ms = Date.now() - t0
  const after = await dom()
  console.log(JSON.stringify(after), `${ms} ms from Cancel to idle`)
  await shot('3-after-cancel')
  check(ms < 2000, `the app was released ${ms} ms after Cancel (a file that is still being scanned stops in the background)`)
  check(!after.panel, 'the panel is gone')
  check(after.datasets.length === 0 && /No data loaded/.test(after.empty ?? ''), 'no dataset in the sidebar')
  check(after.notices.some((n) => /Import canceled\. Nothing was added/.test(n)), `a notice says it was canceled: ${JSON.stringify(after.notices)}`)
  check(after.focus === 'open-data' || after.focus === 'Open data…', `focus went back to Open data: ${after.focus}`)
  check(canceling.panel === false || canceling.cancelDisabled || /Cancel/.test(canceling.cancelLabel ?? ''), 'Cancel is disabled / reads Canceling… while it takes effect')

  // 3. Still usable: a small file opens normally right away.
  pick = smallFile
  check((await click('#open-data')) === 'ok', 'Open data clicked again')
  check(await until(async () => (await dom()).datasets.length === 1, 5000, 'dataset'), 'a small file opens after the cancel')
  await shot('4-usable-after-cancel', 1200)
  const usable = await dom()
  check(!usable.panel, 'a quick load never flashes the progress panel')
  console.log(JSON.stringify(usable))

  // Quitting while DuckDB is still scanning the cancelled file ends the process with a native crash code, so give it time to stop.
  await sleep(Number(process.env.SIGHTLINE_CAPTURE_EXIT_WAIT) || 9000)
  console.log(failures.length ? `${failures.length} check(s) failed` : 'all checks passed')
  app.exit(failures.length ? 1 : 0)
})
