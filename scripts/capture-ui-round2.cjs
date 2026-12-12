// Dev tool: drives the built app through the second UI pass (#90): tab order and the disabled-tab reason, toasts that time out,
// skeletons and empty states, the collapsible Explore panels on a narrow window, the compact chart picker, the sidebar icon
// rail and the keyboard shortcuts. Saves screenshots and prints PASS/FAIL lines; exits 1 when a check fails.
// Usage: electron scripts/capture-ui-round2.cjs <scratch-dir> <out-dir> <data-file>
const { app, BrowserWindow } = require('electron')
const { mkdirSync, writeFileSync } = require('node:fs')
const { join } = require('node:path')

const [scratch, outDir, dataFile] = process.argv.slice(2)
mkdirSync(outDir, { recursive: true })
app.setPath('userData', join(scratch, 'profile'))
process.env.SIGHTLINE_SESSION_DIR = join(scratch, 'session')
mkdirSync(process.env.SIGHTLINE_SESSION_DIR, { recursive: true })
process.argv.splice(2, process.argv.length) // no launch file: the first phase starts with nothing open
require('../out/main/index.js')

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
let failed = 0
const check = (ok, what) => {
  console.log(ok ? 'PASS' : 'FAIL', what)
  if (!ok) failed++
}

app.whenReady().then(async () => {
  await sleep(500)
  const win = BrowserWindow.getAllWindows()[0]
  win.setSize(1440, 900)
  const js = (code) => win.webContents.executeJavaScript(code)
  const shot = async (name) => {
    await sleep(500)
    writeFileSync(join(outDir, `${name}.png`), (await win.webContents.capturePage()).toPNG())
  }
  const key = async (k, mods = ['control']) => {
    for (const type of ['keyDown', 'keyUp']) win.webContents.sendInputEvent({ type, keyCode: k, modifiers: mods })
    await sleep(300)
  }
  await sleep(2500)

  // --- 1. Tabs with no data: Dashboard is last, set apart, and the others say why they are unavailable.
  const tabs = await js(`[...document.querySelectorAll('.tabs [role=tab]')].map(t => ({ text: t.textContent.trim(), disabled: t.getAttribute('aria-disabled'), title: t.title, dest: t.classList.contains('tab-dest'), described: t.getAttribute('aria-describedby') }))`)
  check(tabs[tabs.length - 1].text === 'Dashboard' && tabs[tabs.length - 1].dest, 'Dashboard is the last tab and styled as the destination')
  check(tabs.slice(0, 5).every((t) => t.disabled === 'true' && t.title === 'Open data first'), 'tabs that need data are aria-disabled and say "Open data first" on hover')
  check(tabs.slice(0, 5).every((t) => t.described === 'tab-needs-data') && (await js(`document.getElementById('tab-needs-data')?.textContent`)) === 'Open data first', 'the reason is also described to screen readers')
  const dashRight = await js(`(() => { const d = document.querySelector('.tab-dest').getBoundingClientRect(); const e = document.querySelector('.tabs').getBoundingClientRect(); return e.right - d.right })()`)
  check(dashRight < 40, `Dashboard sits at the right edge of the tab bar (${Math.round(dashRight)}px from it)`)
  await js(`document.querySelector('#tab-data').click()`)
  check((await js(`document.querySelector('#tab-data').getAttribute('aria-selected')`)) === 'false', 'clicking a locked tab does nothing')
  await shot('01-tabs-no-data')

  // --- 2. Empty dashboard offers the next step.
  await js(`document.querySelector('#tab-dashboard').click()`)
  await sleep(300)
  check((await js(`document.querySelector('.empty-state.inline button')?.textContent`)) === 'Open data…', 'empty dashboard without data offers "Open data…"')

  // --- 3. Keyboard: Ctrl+/ lists the shortcuts, Escape closes.
  await key('/')
  check(await js(`!!document.querySelector('[role=dialog].shortcuts')`), 'Ctrl+/ opens the shortcuts dialog')
  check(await js(`document.querySelector('.shortcuts').textContent.includes('Ctrl+1 … Ctrl+6')`), 'it lists the tab shortcuts')
  await shot('02-shortcuts')
  await key('Escape', [])
  check(await js(`!document.querySelector('[role=dialog]')`), 'Escape closes it')

  // --- 4. Open a file (the app's own file handling is bypassed by stubbing the dialog).
  const { dialog } = require('electron')
  dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [dataFile] })
  await key('o')
  await sleep(3500)
  check((await js(`document.querySelector('.dataset-list li .ds-name')?.textContent`)) !== undefined, 'Ctrl+O opened the data dialog and loaded the file')
  check((await js(`document.querySelector('#tab-data').getAttribute('aria-disabled')`)) === null, 'tabs are usable once data is open')
  await key('1')
  check((await js(`document.querySelector('#tab-data').getAttribute('aria-selected')`)) === 'true', 'Ctrl+1 switches to Data')
  await key('3')
  check((await js(`document.querySelector('#tab-explore').getAttribute('aria-selected')`)) === 'true', 'Ctrl+3 switches to Explore')
  await sleep(1500)

  // --- 5. Explore at 1440px: wide window keeps Drivers open; collapsing the field list frees width.
  check(await js(`!!document.querySelector('.drivers')`), 'at 1440px wide the Drivers panel starts open')
  await shot('03-explore-wide')
  const wBefore = await js(`document.querySelector('.canvas').getBoundingClientRect().width`)
  await js(`document.querySelector('[aria-label="Hide the field list"]').click()`)
  await sleep(300)
  const wAfter = await js(`document.querySelector('.canvas').getBoundingClientRect().width`)
  check(wAfter > wBefore + 100, `hiding the field list widens the canvas (${Math.round(wBefore)} -> ${Math.round(wAfter)})`)
  await shot('04-fields-hidden')
  await js(`document.querySelector('[aria-label="Show the field list"]').click()`)

  // --- 6. Narrow window: the chart picker shrinks to icons plus the chosen name.
  win.setSize(1000, 800)
  await sleep(800)
  check(await js(`!document.querySelector('.drivers')`), 'dragging the window under 1200px closes the Drivers panel (no choice was saved)')
  const picker = await js(`(() => { const r = document.querySelector('.chart-types').getBoundingClientRect(); const hidden = [...document.querySelectorAll('.chart-types button:not(.active) .chart-label')].every(l => l.getBoundingClientRect().width <= 1); const active = document.querySelector('.chart-types button.active .chart-label').getBoundingClientRect().width; return { height: Math.round(r.height), hidden, active } })()`)
  check(picker.hidden && picker.active > 10, 'on a narrow canvas only the chosen chart keeps its name')
  check(picker.height < 120, `the chart picker is ${picker.height}px tall (it was about 165px)`)
  await shot('05-narrow-explore')

  // --- 7. Sidebar rail.
  await js(`document.querySelector('[aria-label="Collapse the sidebar"]').click()`)
  await sleep(300)
  const rail = await js(`({ width: Math.round(document.querySelector('.sidebar.rail').getBoundingClientRect().width), buttons: [...document.querySelectorAll('.sidebar.rail .rail-btn')].map(b => b.getAttribute('aria-label')) })`)
  check(rail.width <= 60 && rail.buttons.includes('Expand the sidebar') && rail.buttons.includes('Open data'), `sidebar folds to a ${rail.width}px rail: ${rail.buttons.join(', ')}`)
  await shot('06-rail')
  await js(`document.querySelector('[aria-label="Expand the sidebar"]').click()`)
  await sleep(300)
  check(await js(`!document.querySelector('.sidebar.rail') && document.querySelector('.sidebar:not([hidden])') !== null`), 'the rail expands back to the full sidebar')

  // --- 8. A refresh summary is a toast: it stays while hovered, then times out by itself.
  win.setSize(1440, 900)
  await sleep(500)
  await js(`document.querySelector('.dataset-list li .ds-refresh').click()`)
  const toastText = async () => js(`document.querySelector('.toasts .toast .toast-text')?.textContent ?? null`)
  let text = null
  for (let i = 0; i < 20 && !text; i++) {
    await sleep(250)
    text = await toastText()
  }
  check(text !== null, `the refresh summary shows as a toast: ${JSON.stringify(text)}`)
  check(await js(`document.querySelector('.toasts .toast').classList.contains('notice')`), 'toasts keep the notice classes the other capture scripts read')
  await shot('07-toast')
  const gone = async (ms) => {
    const end = Date.now() + ms
    while (Date.now() < end) {
      if ((await toastText()) === null) return true
      await sleep(500)
    }
    return false
  }
  check(await gone(25000), 'the toast times out without being dismissed')
  await js(`document.querySelector('.dataset-list li .ds-refresh').click()`)
  for (let i = 0; i < 20 && !(await toastText()); i++) await sleep(250)
  await js(`document.querySelector('.toast .toast-close').click()`)
  await sleep(200)
  check((await toastText()) === null, 'a toast can be dismissed with its button')

  console.log(failed === 0 ? 'ALL PASSED' : `${failed} FAILED`)
  app.exit(failed === 0 ? 0 : 1)
})
