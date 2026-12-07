// Dev tool: drives the built app through the bar chart sort control (#48) and saves screenshots.
// Each phase is its own app launch. Native dialogs are stubbed to fixed paths.
// Usage: electron scripts/capture-sort.cjs <phase> <scratch-dir> <out-dir> <data-file>
//   explore  Explore on a bar chart of product by sales: the control, each sort in light and dark, the Table view,
//            the control being hidden for other chart types, and a keyboard-only change of the sort
//   build    sort low to high, pin the chart, Save As <scratch>/work/sort.sightline
//   open     fresh profile; Open that workspace and show the pinned dashboard card and the Explore state
// (Written for sample-data/retail-orders.csv: `product` has 12 values, so the bars are drawn horizontally.)
const { app, BrowserWindow, dialog, nativeTheme } = require('electron')
const { existsSync, mkdirSync, readFileSync, writeFileSync } = require('node:fs')
const { join } = require('node:path')
const { jsLiteral } = require('./js-literal.cjs')

const [phase, scratch, outDir, dataFile] = process.argv.slice(2)
mkdirSync(outDir, { recursive: true })
const workDir = join(scratch, 'work')
mkdirSync(workDir, { recursive: true })
const wsPath = join(workDir, 'sort.sightline')
const profile = phase === 'explore' ? 'explore' : phase
app.setPath('userData', join(scratch, 'profile-' + profile))
process.env.SIGHTLINE_SESSION_DIR = join(scratch, 'session-' + profile)
mkdirSync(process.env.SIGHTLINE_SESSION_DIR, { recursive: true })
process.argv.splice(2, process.argv.length, ...(phase === 'open' ? [] : [dataFile]))
require('../out/main/index.js')

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const q = jsLiteral

app.whenReady().then(async () => {
  await sleep(500)
  const win = BrowserWindow.getAllWindows()[0]
  win.setSize(1440, 900)
  const js = (code) => win.webContents.executeJavaScript(code)
  const click = async (text, exact = true) => {
    const r = await js(`(() => { const b = [...document.querySelectorAll('button')].find(b => ${exact ? `b.textContent.trim() === ${q(text)}` : `b.textContent.trim().startsWith(${q(text)})`}); if (!b) return 'missing:' + ${q(text)}; b.click(); return 'ok' })()`)
    if (r !== 'ok') console.log('click', text, r)
    await sleep(400)
    return r
  }
  const shelf = async (index, value) => {
    const r = await js(`(() => { const s = document.querySelectorAll('.shelves select')[${index}]; if (!s) return 'missing select ${index}'; Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(s, ${q(value)}); s.dispatchEvent(new Event('change', { bubbles: true })); return 'ok' })()`)
    if (r !== 'ok') console.log('shelf', index, r)
    await sleep(500)
  }
  const sortSelect = `[...document.querySelectorAll('.shelves label')].find((l) => l.textContent.trim().startsWith('Sort categories'))?.querySelector('select')`
  const setSort = async (value) => {
    const r = await js(`(() => { const s = ${sortSelect}; if (!s) return 'missing sort control'; Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(s, ${q(value)}); s.dispatchEvent(new Event('change', { bubbles: true })); return 'ok' })()`)
    if (r !== 'ok') console.log('setSort', value, r)
    await sleep(900)
  }
  const sortState = () => js(`(() => { const s = ${sortSelect}; return s ? { value: s.value, options: [...s.options].map((o) => o.value + '=' + o.textContent), label: s.closest('label').textContent.trim().split('\\n')[0] } : null })()`)
  const cardNote = () => js(`document.querySelector('.chart-card header .small-text')?.textContent ?? ''`)
  // First column of the Table view in the Explore card or in the dashboard card.
  const tableRows = (scope) => js(`[...document.querySelectorAll(${q(scope + ' table.grid tbody tr')})].map((tr) => tr.children[0].textContent.trim() + ' = ' + tr.children[tr.children.length - 1].textContent.trim())`)
  const shot = async (name, wait = 600) => {
    await sleep(wait)
    win.webContents.invalidate()
    await sleep(300)
    writeFileSync(join(outDir, `${phase}-${name}.png`), (await win.webContents.capturePage()).toPNG())
    console.log('saved', `${phase}-${name}`)
  }
  const key = async (keyCode) => {
    win.webContents.sendInputEvent({ type: 'keyDown', keyCode })
    win.webContents.sendInputEvent({ type: 'keyUp', keyCode })
    await sleep(500)
  }
  const tab = (name) => js(`[...document.querySelectorAll('.tabs button')].find(b => b.textContent.startsWith(${q(name)})).click()`)
  const theme = async (t) => {
    nativeTheme.themeSource = t
    await sleep(1200)
  }

  await sleep(2500)
  dialog.showSaveDialog = async () => ({ canceled: false, filePath: wsPath })
  dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [wsPath] })
  await js('window.confirm = () => true; 0')

  const startBar = async () => {
    await tab('Explore')
    await sleep(400)
    await click('Bar')
    await shelf(0, 'product')
    await shelf(1, 'sales')
  }

  if (phase === 'explore') {
    await startBar()
    console.log('CONTROL', JSON.stringify(await sortState()))
    const sorts = [['value-desc', 'default-value-desc'], ['value-asc', 'value-asc'], ['alpha', 'alpha']]
    for (const t of ['light', 'dark']) {
      await theme(t)
      for (const [value, name] of sorts) {
        await setSort(value)
        console.log(t, value, 'select =', JSON.stringify(await sortState()), '| note:', await cardNote())
        await shot(`${t}-1-chart-${name}`)
        await click('Table')
        const rows = await tableRows('.chart-card')
        console.log(t, value, 'TABLE', JSON.stringify(rows))
        if (t === 'light' || value === 'value-asc') await shot(`${t}-2-table-${name}`)
        await click('Chart')
      }
    }
    await theme('light')

    // Color split: categories keep their order and every bar shows its series.
    await setSort('value-asc')
    await shelf(2, 'region')
    await shot('light-3-split-value-asc')
    await shelf(2, '')

    // Other chart types and fields do not offer the control, and switching never errors.
    const hidden = {}
    for (const chart of ['Line', 'Area', 'Pie', 'Scatter', 'Heatmap', 'Bar']) {
      await click(chart)
      hidden[chart] = !!(await sortState())
      const err = await js(`document.querySelector('.chart-msg')?.textContent ?? null`)
      if (err) hidden[chart + ' error'] = err
    }
    console.log('CONTROL SHOWN BY CHART (Bar again last)', JSON.stringify(hidden))
    await shot('light-4-back-on-bar')
    await shelf(0, 'sales')
    console.log('CONTROL SHOWN FOR NUMERIC X', JSON.stringify(!!(await sortState())))
    await shelf(0, 'order_date')
    console.log('CONTROL SHOWN FOR DATE X', JSON.stringify(!!(await sortState())))
    await shelf(0, 'product')
    console.log('SORT RESTORED FOR TEXT X', JSON.stringify(await sortState()))

    // Keyboard only: focus the control and use the arrow keys (the closed list changes its value on Down / Up).
    await setSort('value-desc')
    await js(`(() => { const s = ${sortSelect}; s.focus() })()`)
    console.log('focused:', await js(`document.activeElement.closest('label')?.textContent.trim().split('\\n')[0]`))
    await key('Down')
    console.log('after Down:', JSON.stringify((await sortState()).value), '| table:', JSON.stringify((await (async () => { await click('Table'); const r = await tableRows('.chart-card'); await click('Chart'); return r })()).slice(0, 3)))
    await js(`(() => { const s = ${sortSelect}; s.focus() })()`)
    await key('Down')
    console.log('after Down:', JSON.stringify((await sortState()).value))
    await key('Up')
    await key('Up')
    console.log('after Up, Up:', JSON.stringify((await sortState()).value))
    await key('Down')
    await js(`(() => { const s = ${sortSelect}; s.focus() })()`)
    await shot('light-5-keyboard-focus')
    await theme('dark')
    await js(`(() => { const s = ${sortSelect}; s.focus() })()`)
    await shot('dark-5-keyboard-focus')
    await theme('light')
  } else if (phase === 'build') {
    await startBar()
    await setSort('value-asc')
    await click('Pin to dashboard')
    await click('Explore')
    console.log('explore sort before save:', JSON.stringify(await sortState()))
    await shot('1-explore')
    console.log(await click('Save as…'))
    await sleep(1500)
    console.log('saved file exists:', existsSync(wsPath), wsPath)
    if (existsSync(wsPath)) {
      const ws = JSON.parse(readFileSync(wsPath, 'utf8'))
      console.log('FILE explore sort:', ws.datasets[0].spec.sort, '| pin sort:', ws.pins[0].spec.sort)
    }
  } else if (phase === 'open') {
    await click('Open')
    await sleep(3000)
    for (const t of ['light', 'dark']) {
      await theme(t)
      await click('Dashboard', false)
      await sleep(1500)
      await shot(`${t}-1-dashboard-card-chart`, 1500)
      await click('Table')
      console.log(t, 'DASHBOARD CARD TABLE', JSON.stringify(await tableRows('.dash-card')))
      await shot(`${t}-2-dashboard-card-table`)
      await click('Chart')
      await click('Explore')
      await sleep(1200)
      console.log(t, 'explore sort after reopening:', JSON.stringify(await sortState()), '| note:', await cardNote())
      await shot(`${t}-3-explore`)
    }
  }
  await win.webContents.session.flushStorageData()
  app.quit()
})
