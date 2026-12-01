// Dev tool: drives the built app through the saved-workspace flows and saves screenshots.
// Each phase is its own app launch so "close the app, reopen it" is real. Native dialogs are stubbed to fixed paths.
// Usage: electron scripts/capture-workspace.cjs <phase> <scratch-dir> <out-dir> [data-file]
//   build        open the data, build charts + a filtered pin dashboard, Save As <scratch>/work/demo.sightline
//   open         fresh profile; Open workspace through the sidebar button
//   launchws     fresh profile; start with the .sightline file as a command-line argument
//   restore      same profile as `build`; no arguments: the autosaved session comes back
//   missing      move the data file away, open the workspace, then Locate it again
//   legacy-seed  put old-style pins into localStorage
//   legacy-check start with the data file; the old pins are migrated into the workspace
const { app, BrowserWindow, dialog } = require('electron')
const { copyFileSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } = require('node:fs')
const { join } = require('node:path')

const [phase, scratch, outDir, dataFile] = process.argv.slice(2)
mkdirSync(outDir, { recursive: true })
const workDir = join(scratch, 'work')
mkdirSync(workDir, { recursive: true })
const wsPath = join(workDir, 'demo.sightline')
const profile = phase === 'restore' ? 'build' : phase.startsWith('legacy') ? 'legacy' : phase
app.setPath('userData', join(scratch, 'profile-' + profile))
process.env.SIGHTLINE_SESSION_DIR = join(scratch, 'session-' + profile)
mkdirSync(process.env.SIGHTLINE_SESSION_DIR, { recursive: true })

const launchArgs = []
if (phase === 'launchws') launchArgs.push(wsPath)
if (phase === 'legacy-check') launchArgs.push(dataFile)
if (phase === 'build') launchArgs.push(dataFile)
process.argv.splice(2, process.argv.length, ...launchArgs)
require('../out/main/index.js')

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

app.whenReady().then(async () => {
  await sleep(500)
  const win = BrowserWindow.getAllWindows()[0]
  win.setSize(1440, 900)
  const js = (code) => win.webContents.executeJavaScript(code)
  const q = JSON.stringify
  const click = async (text, exact = true) => {
    const r = await js(`(() => { const b = [...document.querySelectorAll('button')].find(b => ${exact ? `b.textContent.trim() === ${q(text)}` : `b.textContent.trim().startsWith(${q(text)})`}); if (!b) return 'missing:' + ${q(text)}; b.click(); return 'ok' })()`)
    if (r !== 'ok') console.log('click', text, r)
    await sleep(350)
    return r
  }
  const select = async (label, value) => {
    const r = await js(`(() => { const l = [...document.querySelectorAll('label')].find(l => l.textContent.trim().startsWith(${q(label)})); const s = l && l.querySelector('select'); if (!s) return 'missing select ' + ${q(label)}; Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(s, ${q(value)}); s.dispatchEvent(new Event('change', { bubbles: true })); return 'ok' })()`)
    if (r !== 'ok') console.log('select', label, r)
    await sleep(500)
  }
  const shot = async (name, wait = 1800) => {
    await sleep(wait)
    win.webContents.invalidate() // a hidden background window may otherwise hand back the previous frame
    await sleep(300)
    writeFileSync(join(outDir, `${phase}-${name}.png`), (await win.webContents.capturePage()).toPNG())
    console.log('saved', `${phase}-${name}`)
  }
  const read = (extra = '') =>
    js(`(() => {
      const txt = (el) => (el ? el.textContent.trim() : null)
      return JSON.stringify({
        ${extra}
        tab: txt(document.querySelector('.tabs button.active')),
        title: document.title,
        workspace: txt(document.querySelector('.ws-name span')),
        dirty: !!document.querySelector('.ws-dirty'),
        datasets: [...document.querySelectorAll('.dataset-list .ds-name')].map(txt),
        missing: [...document.querySelectorAll('.missing-list .ds-name')].map(txt),
        chartType: txt(document.querySelector('.chart-types button.active')),
        shelves: [...document.querySelectorAll('.shelf')].map((s) => txt(s.querySelector('.shelf-label')) + '=' + s.querySelector('select').value),
        filters: [...document.querySelectorAll('.filter-bar .chip')].map((c) => c.firstChild.textContent.trim()),
        pins: [...document.querySelectorAll('.dash-card .title-input')].map((i) => i.value),
        pinFilters: [...document.querySelectorAll('.dash-card > p.muted')].map(txt),
        chartErrors: [...document.querySelectorAll('.chart-msg')].map(txt),
        notices: [...document.querySelectorAll('.notice')].map((n) => n.firstElementChild ? txt(n.firstElementChild) : txt(n)),
        legacyKey: localStorage.getItem('sightline.pins') !== null
      })
    })()`)

  // Reports what is visible on Explore and on the Dashboard, then returns to the tab that was showing.
  const observe = async (label) => {
    const start = JSON.parse(await read())
    const out = { label, start }
    if (start.datasets.length > 0) {
      await click('Explore')
      out.explore = JSON.parse(await read())
      await shot(`${label}-explore`)
    }
    await click('Dashboard', false) // the tab carries a pin-count badge, so match on a prefix
    out.dashboard = JSON.parse(await read())
    await shot(`${label}-dashboard`, 2500)
    console.log('STATE', JSON.stringify(out))
    return out
  }

  await sleep(2500)
  // The Open / Save dialogs are stubbed: confirm() would block the page, dialogs return our paths.
  dialog.showSaveDialog = async () => ({ canceled: false, filePath: wsPath })
  dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [wsPath] })
  await js('window.confirm = () => true; 0')

  if (phase === 'build') {
    await click('Explore')
    await click('Bar')
    await select('X · category', 'category')
    await select('Y · measure', 'sales')
    await select('Split by', 'region')
    await click('+ Add filter')
    await select('Field', 'segment')
    await sleep(900)
    await js(`(() => { const c = [...document.querySelectorAll('.popover label.check')].find((l) => l.textContent.trim() === 'Consumer'); c.querySelector('input').click() })()`)
    await click('Apply')
    await shot('1-bar-filtered')
    await click('Pin to dashboard') // pin 1: bar chart with a filter
    await click('Explore')
    await click('Line')
    await select('X · time or category', 'order_date')
    await select('Y · measure', 'profit')
    await select('Group dates by', 'quarter')
    await click('Pin to dashboard') // pin 2: line chart (inherits the segment filter)
    await js(`(() => { const i = document.querySelectorAll('.dash-card .title-input')[0]; Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(i, 'Consumer sales by category'); i.dispatchEvent(new Event('input', { bubbles: true })) })()`)
    await sleep(300)
    await click('Explore')
    await click('Area') // the live Explore state: differs from both pins
    await select('Aggregate', 'avg')
    await shot('2-final-explore')
    console.log(await click('Save as…'))
    await sleep(1500)
    console.log('saved file exists:', existsSync(wsPath), wsPath)
    if (existsSync(wsPath)) console.log('FILE', readFileSync(wsPath, 'utf8'))
    await observe('built')
  } else if (phase === 'open') {
    await click('Open')
    await sleep(2500)
    await observe('opened')
  } else if (phase === 'launchws' || phase === 'restore') {
    await sleep(1500)
    await observe(phase)
  } else if (phase === 'missing') {
    const moved = join(workDir, 'data-moved')
    mkdirSync(moved, { recursive: true })
    const data = JSON.parse(readFileSync(wsPath, 'utf8')).datasets[0].source.absolutePath
    renameSync(data, join(moved, 'retail-orders.csv'))
    await click('Open')
    await sleep(2500)
    await shot('1-notice')
    const before = await observe('while-missing')
    // Skipping must not break the rest: other tabs and the dashboard stay usable, pins say what they need.
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [join(moved, 'retail-orders.csv')] })
    await click('Locate…')
    await sleep(3000)
    await observe('located')
    renameSync(join(moved, 'retail-orders.csv'), data) // put it back for the next run
    void before
  } else if (phase === 'legacy-seed') {
    const spec = (chart, x, y) => ({ chart, x, y, timeBin: 'month', agg: 'sum', filters: [], limit: 30 })
    const pins = [
      { id: 'legacy-1', title: 'Legacy: sales by region', path: dataFile, spec: spec('bar', 'region', 'sales') },
      { id: 'legacy-2', title: 'Legacy: profit by category', path: dataFile, spec: spec('bar', 'category', 'profit') }
    ]
    await js(`localStorage.setItem('sightline.pins', ${q(JSON.stringify(pins))})`)
    await win.webContents.session.flushStorageData()
    await sleep(1000)
  } else if (phase === 'legacy-check') {
    await sleep(3000) // let the first autosave run, which is when the old key is removed
    await observe('migrated')
  }
  await win.webContents.session.flushStorageData()
  app.quit()
})

