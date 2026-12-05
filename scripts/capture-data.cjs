// Dev tool: drives the Data tab (sort, search, paging, column resize) and saves screenshots.
// Usage: electron scripts/capture-data.cjs <data-file> <out-dir>   (run `npm run build` first)
const { app, BrowserWindow } = require('electron')
const { writeFileSync, mkdirSync } = require('node:fs')
const { join } = require('node:path')

const outDir = process.argv[3]
mkdirSync(outDir, { recursive: true })
process.argv.splice(3) // leave only the data file for the app's own launch-path handling
// Own profile and session folder: the app restores and autosaves the last session, which must not touch the real one.
app.setPath('userData', join(outDir, 'profile'))
process.env.SIGHTLINE_SESSION_DIR = join(outDir, 'session')
mkdirSync(process.env.SIGHTLINE_SESSION_DIR, { recursive: true })
require('../out/main/index.js')

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

app.whenReady().then(async () => {
  await sleep(500)
  const win = BrowserWindow.getAllWindows()[0]
  win.setSize(1440, 900)
  const js = (code) => win.webContents.executeJavaScript(code)
  const shot = async (name, wait = 900) => {
    await sleep(wait)
    writeFileSync(join(outDir, `${name}.png`), (await win.webContents.capturePage()).toPNG())
    console.log('saved', name)
  }
  const status = () => js(`document.querySelector('.data-count')?.textContent`)
  const firstCells = (col) => js(`(() => { const i = [...document.querySelectorAll('.data-grid thead th')].findIndex(t => t.textContent.includes(${JSON.stringify(col)})); return [...document.querySelectorAll('.data-grid tbody tr')].slice(0, 4).map(r => r.children[i].textContent).join(' | ') })()`)
  const clickBtn = (sel) => js(`(() => { const b = document.querySelector(${JSON.stringify(sel)}); if (!b) return 'missing'; b.click(); return 'ok' })()`)
  const aria = (col) => js(`[...document.querySelectorAll('.data-grid thead th')].find(t => t.textContent.includes(${JSON.stringify(col)}))?.getAttribute('aria-sort')`)
  const typeSearch = (v) =>
    js(`(() => { const s = document.querySelector('.data-search'); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(s, ${JSON.stringify(v)}); s.dispatchEvent(new Event('input', { bubbles: true })); return 'ok' })()`)

  await sleep(2500)
  await js(`[...document.querySelectorAll('button')].find(b => b.textContent.trim() === 'Data')?.click()`)
  await shot('data-1-first-page', 1500)
  console.log('status:', await status())

  const clickHeader = (col) =>
    js(`(() => { const t = [...document.querySelectorAll('.data-grid thead th')].find(t => t.textContent.includes(${JSON.stringify(col)})); t.querySelector('.th-sort').click(); return 'ok' })()`)

  await clickHeader('sales')
  await shot('data-2-sales-asc')
  console.log('asc', await aria('sales'), await firstCells('sales'), '|', await status())
  await clickHeader('sales')
  await shot('data-3-sales-desc')
  console.log('desc', await aria('sales'), await firstCells('sales'))
  await clickHeader('sales')
  await sleep(600)
  console.log('off', await aria('sales'), await firstCells('sales'))

  await typeSearch('home office')
  await shot('data-4-search', 1200)
  console.log('search:', await status())
  console.log('next:', await clickBtn('[aria-label="Next page"]'))
  await shot('data-5-search-page-2')
  console.log('status:', await status())

  await typeSearch('zzz-nothing')
  await shot('data-6-empty', 1200)
  console.log('empty:', await status(), '|', await js(`document.querySelector('.data-empty')?.textContent`))

  await typeSearch('')
  await sleep(1000)
  // Jump to the last page.
  await js(`(() => { const s = document.querySelector('[aria-label="Go to page"]'); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(s, '60'); s.dispatchEvent(new Event('input', { bubbles: true })); s.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })); return 'ok' })()`)
  await shot('data-7-last-page', 1200)
  console.log('jump:', await status())

  // Drag the right edge of the "product" column 120 px to the right with real mouse input.
  const rect = await js(`(() => { const t = [...document.querySelectorAll('.data-grid thead th')].find(t => t.textContent.includes('product')); const r = t.querySelector('.col-resize').getBoundingClientRect(); return { x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2), w: t.getBoundingClientRect().width } })()`)
  await js("window.__ev = []; for (const t of ['pointerdown','pointermove','pointerup','lostpointercapture']) window.addEventListener(t, (e) => window.__ev.push(t + ':' + e.clientX + ':' + e.buttons), true)")
  win.webContents.sendInputEvent({ type: 'mouseMove', x: rect.x, y: rect.y })
  win.webContents.sendInputEvent({ type: 'mouseDown', x: rect.x, y: rect.y, button: 'left', clickCount: 1 })
  for (let dx = 20; dx <= 120; dx += 20) {
    win.webContents.sendInputEvent({ type: 'mouseMove', x: rect.x + dx, y: rect.y, button: 'left', modifiers: ['leftButtonDown'] })
    await sleep(30)
  }
  win.webContents.sendInputEvent({ type: 'mouseUp', x: rect.x + 120, y: rect.y, button: 'left', clickCount: 1 })
  const after = await js(`[...document.querySelectorAll('.data-grid thead th')].find(t => t.textContent.includes('product')).getBoundingClientRect().width`)
  console.log('events', await js('window.__ev.join( )'))
  console.log('resize: width', rect.w, '->', after)
  await shot('data-8-resized')
  app.quit()
})
