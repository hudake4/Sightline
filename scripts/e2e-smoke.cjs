// End-to-end smoke test: launches the BUILT app (out/), opens a small CSV the way a double-click would, and checks that
// the real window, the preload bridge, DuckDB and the UI work together. It asserts, so the exit code says the result.
//
//   npm run test:e2e        (builds first, then runs this under Electron through scripts/run-e2e.mjs, which reads the verdict)
//   electron scripts/e2e-smoke.cjs      (when out/ is already built; read the E2E-RESULT line, the exit code can be a native crash code)
//
// Not part of `npm test`: it needs a display and a build, and takes a few seconds. Each run uses its own temporary
// profile and session folder, so it never touches the real app's data.
const { app, BrowserWindow } = require('electron')
const { mkdirSync, mkdtempSync, rmSync, writeFileSync } = require('node:fs')
const { tmpdir } = require('node:os')
const { join } = require('node:path')

const work = mkdtempSync(join(tmpdir(), 'sightline-e2e-'))
const csv = join(work, 'sales.csv')
const rows = ['order_date,region,revenue']
for (let i = 0; i < 60; i++) rows.push(`2024-0${(i % 9) + 1}-1${i % 9},${['East', 'West', 'North'][i % 3]},${100 + i * 7}`)
writeFileSync(csv, rows.join('\n') + '\n')

app.setPath('userData', join(work, 'profile'))
process.env.SIGHTLINE_SESSION_DIR = join(work, 'session')
mkdirSync(process.env.SIGHTLINE_SESSION_DIR, { recursive: true })
process.argv.splice(2) // leave only the data file, which the app opens as a launch path
process.argv.push(csv)
require('../out/main/index.js')

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const failures = []
const check = (ok, what) => {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${what}`)
  if (!ok) failures.push(what)
}

/** Polls an in-page expression until it is truthy, up to `ms`. */
async function until(win, code, ms = 15000) {
  const end = Date.now() + ms
  while (Date.now() < end) {
    try {
      const v = await win.webContents.executeJavaScript(code)
      if (v) return v
    } catch {
      // the page is still loading
    }
    await sleep(150)
  }
  return null
}

async function run() {
  await app.whenReady()
  let win = null
  for (let i = 0; i < 100 && !win; i++) {
    win = BrowserWindow.getAllWindows()[0] ?? null
    if (!win) await sleep(100)
  }
  check(!!win, 'the main window opens')
  if (!win) return
  win.setSize(1440, 900)
  const js = (code) => win.webContents.executeJavaScript(code)
  const clickTab = (name) => js(`(() => { const t = [...document.querySelectorAll('[role=tab]')].find((t) => t.firstChild && t.firstChild.textContent.trim() === ${JSON.stringify(name)}); if (!t) return false; t.click(); return true })()`)

  check(!!(await js('typeof window.sightline === "object" && typeof window.sightline.profile === "function"')), 'the preload bridge is exposed to the page')
  check((await js('typeof require')) === 'undefined', 'the page has no Node access (nodeIntegration is off)')

  const loaded = await until(win, `[...document.querySelectorAll('[role=tab]')].some((t) => t.firstChild && t.firstChild.textContent.trim() === 'Profile' && !t.disabled && t.getAttribute('aria-disabled') !== 'true')`)
  check(!!loaded, 'opening a CSV from the command line loads it and unlocks the tabs')
  check(!!(await until(win, `document.body.textContent.includes('sales')`)), 'the dataset is listed by name')

  check(await clickTab('Profile'), 'the Profile tab is there')
  check(!!(await until(win, `document.body.textContent.includes('60') && document.body.textContent.includes('revenue')`)), 'Profile shows the row count and the columns')

  check(await clickTab('Explore'), 'the Explore tab is there')
  check(!!(await until(win, `document.querySelector('[data-field="revenue"]') !== null`)), 'Explore lists the fields')
  check(!!(await until(win, `document.querySelector('.chart-card canvas, .chart-card svg') !== null`, 20000)), 'Explore draws a chart')

  check(await clickTab('Data'), 'the Data tab is there')
  check(!!(await until(win, `document.body.textContent.includes('Rows 1 to 60 of 60')`)), 'Data shows every row')

  check(await clickTab('Insights'), 'the Insights tab is there')
  check(!!(await until(win, `document.querySelector('[role=tabpanel], main') !== null`)), 'Insights opens without an error screen')
  check(!(await js(`document.body.textContent.includes('Something went wrong')`)), 'no error screen is showing')
}

const watchdog = setTimeout(() => {
  console.error('FAIL timed out after 90 s')
  finish(1)
}, 90000)

function finish(code) {
  clearTimeout(watchdog)
  try {
    rmSync(work, { recursive: true, force: true })
  } catch {
    // Windows may still hold the folder for a moment; the OS temp folder gets cleaned eventually
  }
  // The verdict is printed rather than left to the exit code: DuckDB's native teardown can end Electron with a crash code after a clean run.
  console.log(`E2E-RESULT: ${code === 0 ? 'PASS' : 'FAIL'}`)
  app.exit(code)
}

run()
  .then(() => finish(failures.length ? 1 : 0))
  .catch((e) => {
    console.error('FAIL', e)
    finish(1)
  })
