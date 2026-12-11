// Dev tool: drives the built app through the dashboard PNG / HTML / PDF exports (issue #53) and checks the files.
// Seeds a dashboard taller than the window (charts of every width and height, headings, a text block, hostile text, dashboard
// filters), then exports through the real Export menu using the keyboard. The native save dialog is answered by a stub that
// returns a fixed path (or "cancel"), exactly like capture-dashboard.cjs. Checks, each reported PASS / FAIL (exit code 1 on
// any FAIL):
//   - the PNG is valid, light, 2x the paper width plus frame, as tall as the dashboard (not clipped to the window)
//   - the HTML is one file: inline CSS, data: images, no script, nothing external; its cards sit where the paper layout
//     of the live dashboard puts them (order, x, y, width, height)
//   - both carry the "Dashboard filters: ..." line when filters are active and omit it when not
//   - cancelling the dialog writes nothing; a failing snapshot still puts the dashboard back (paper mode off)
//   - the PDF export still works
// Screenshots: the export control with keyboard focus, the open menu, the status text, the exported HTML opened in a
// window, and the exported PNG itself.
// Usage: electron scripts/capture-dashboard-export.cjs <data-file> <out-dir>
//   SIGHTLINE_CAPTURE_THEME=light|dark   app theme during the run (default light)
//   SIGHTLINE_CAPTURE_STRESS=1           a dashboard so tall that the PNG has to be scaled down; only the PNG is checked
const { app, BrowserWindow, dialog, nativeImage } = require('electron')
const { writeFileSync, mkdirSync, readFileSync, existsSync, readdirSync, rmSync, statSync } = require('node:fs')
const { join } = require('node:path')

const outDir = process.argv[3]
mkdirSync(outDir, { recursive: true })
process.argv.splice(3)
// Own profile directory: parallel captures sharing the default one block each other (and share localStorage).
app.setPath('userData', join(outDir, 'profile'))
require('../out/main/index.js')

const theme = process.env.SIGHTLINE_CAPTURE_THEME === 'dark' ? 'dark' : 'light'
const stress = process.env.SIGHTLINE_CAPTURE_STRESS === '1'
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const exportsDir = join(outDir, 'exports')
rmSync(exportsDir, { recursive: true, force: true })
mkdirSync(exportsDir, { recursive: true })

// The save dialog is answered with whatever `answer` holds: a path, or null to cancel.
let answer = null
const dialogCalls = []
dialog.showSaveDialog = async (...args) => {
  dialogCalls.push(args[args.length - 1])
  return answer ? { canceled: false, filePath: answer } : { canceled: true, filePath: undefined }
}

const results = []
const check = (name, ok, detail = '') => {
  results.push({ name, ok: !!ok, detail })
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  [${detail}]` : ''}`)
}

const pngInfo = (file) => {
  const b = readFileSync(file)
  const sig = b.subarray(0, 8).toString('hex') === '89504e470d0a1a0a'
  return { bytes: b.length, valid: sig && b.subarray(12, 16).toString('latin1') === 'IHDR', width: b.readUInt32BE(16), height: b.readUInt32BE(20) }
}
const pixel = (file, x, y) => {
  const img = nativeImage.createFromPath(file)
  const { width } = img.getSize()
  const bmp = img.toBitmap() // BGRA
  const i = (y * width + x) * 4
  return [bmp[i + 2], bmp[i + 1], bmp[i]]
}
const near = (a, b, tol = 2) => a.every((v, i) => Math.abs(v - b[i]) <= tol)

app.whenReady().then(async () => {
  try {
    await run()
  } catch (e) {
    check('script ran to the end', false, e && e.stack ? e.stack.split('\n').slice(0, 3).join(' | ') : String(e))
  }
  writeFileSync(join(outDir, 'checks.json'), JSON.stringify({ theme, stress, results }, null, 2))
  const failed = results.filter((r) => !r.ok).length
  console.log(`\n${results.length - failed}/${results.length} checks passed (${theme}${stress ? ', stress' : ''})`)
  app.exit(failed ? 1 : 0)
})

async function run() {
  await sleep(500)
  const win = BrowserWindow.getAllWindows()[0]
  win.setSize(1440, 900)
  // :focus-visible only matches in a window that has the OS focus; a capture started in the background would not have it.
  win.focus()
  win.webContents.focus()
  // Anything the page reports as an error ends up in the log.
  win.webContents.on('console-message', (e) => {
    const level = e.level ?? e
    if (level === 'error' || level === 3) console.log('page error:', String(e.message ?? '').slice(0, 300))
  })
  const js =(code) => win.webContents.executeJavaScript(code)
  const shot = async (name, wait = 600, rect) => {
    await sleep(wait)
    const img = await win.webContents.capturePage(rect)
    writeFileSync(join(outDir, `${name}.png`), img.toPNG())
    console.log('saved', name)
  }
  const key = async (keyCode) => {
    win.webContents.sendInputEvent({ type: 'keyDown', keyCode })
    // A button is activated by the character Enter produces, not by the key going down.
    if (keyCode === 'Return') win.webContents.sendInputEvent({ type: 'char', keyCode: '\r' })
    win.webContents.sendInputEvent({ type: 'keyUp', keyCode })
    await sleep(250)
  }
  const tab = (name) => js(`[...document.querySelectorAll('.tabs button')].find(b => b.textContent.startsWith(${JSON.stringify(name)})).click()`)
  const status = () => js(`document.querySelector('.dash-bar [role="status"]')?.textContent ?? null`)
  const isPaper = () => js(`document.querySelector('.dashboard').classList.contains('paper')`)
  const menuBusy = () => js(`(() => { const b = document.querySelector('.dash-bar .export-menu > button'); return !b || b.disabled })()`)
  const waitIdle = async () => {
    await sleep(500)
    // An export that has not finished in two minutes is a failure of the export, not a reason to wait on.
    const until = Date.now() + 120_000
    while (Date.now() < until && (await menuBusy())) await sleep(250)
    if (Date.now() >= until) throw new Error('the export did not finish within 2 minutes')
    await sleep(300)
  }
  const focusExport = async () => {
    // Keyboard focus: from the button before it, one Tab.
    await js(`[...document.querySelectorAll('.dash-bar button')].find(b => b.textContent === 'Add text').focus()`)
    await key('Tab')
  }
  /** Export through the menu with the keyboard: Tab to the button, Return opens it, Tab to the item, Return picks it. */
  const exportByKeyboard = async (label, path) => {
    answer = path
    await focusExport()
    await key('Return')
    const labels = await js(`[...document.querySelectorAll('.export-item')].map(b => b.querySelector('span').textContent)`)
    const at = labels.indexOf(label)
    for (let i = 0; i <= at; i++) await key('Tab')
    const focused = await js(`document.activeElement.querySelector('span')?.textContent`)
    if (focused !== label) throw new Error(`keyboard focus is on ${focused}, expected ${label}`)
    await key('Return')
    await waitIdle()
  }

  await sleep(2500)
  const dataPath = await js(`document.querySelector('.ds-main').title`)
  const spec = (chart, x, y, extra = {}) => ({ chart, x, y, timeBin: 'month', agg: 'sum', filters: [], limit: 30, ...extra })
  const hostile = 'Sales <b>by</b> category & "region" </title><script>alert(1)</script>'
  const card = (id, title, s, layout) => ({ id, title, path: dataPath, spec: s, layout })
  const textBlock = (id, style, text, layout) => ({ id, kind: 'text', style, text, layout })
  let pins
  if (stress) {
    pins = Array.from({ length: 36 }, (_, i) => card(`s${i}`, `Chart ${i + 1}`, spec('bar', i % 2 ? 'region' : 'category', 'sales'), { w: 'full', h: 'tall' }))
  } else {
    pins = [
      textBlock('t1', 'heading', 'Regional overview <&> "quoted"', { w: 'full' }),
      card('p1', hostile, spec('bar', 'category', 'sales'), { w: 'half', h: 'normal' }),
      card('p2', 'Sales over time', spec('line', 'order_date', 'sales'), { w: 'full', h: 'normal' }),
      card('p3', 'Profit by region', spec('bar', 'region', 'profit'), { w: 'half', h: 'tall' }),
      // Dragged heights (px) replace the Normal / Tall presets; one is shorter than Normal and one beside a Normal card.
      card('p4', 'Quantity distribution', spec('histogram', 'quantity'), { w: 'half', px: 260 }),
      textBlock('t2', 'text', 'Profit is concentrated in two regions.\nThe quantity distribution is flat, so volume is not the driver.\n</script><img src=x onerror=alert(1)>', { w: 'full' }),
      card('p5', 'Sales by region', spec('pie', 'region', 'sales'), { w: 'half', h: 'normal' }),
      card('p6', 'Sales by segment', spec('bar', 'segment', 'sales'), { w: 'half', px: 900 }),
      card('p7', 'Profit over time', spec('line', 'order_date', 'profit'), { w: 'full', h: 'tall' }),
      card('p8', 'Discount by category', spec('bar', 'category', 'discount', { agg: 'avg' }), { w: 'half', h: 'normal' }),
      card('p9', 'Ship days', spec('histogram', 'ship_days'), { w: 'half', h: 'normal' })
    ]
  }
  const filtersOn = [{ field: 'region', op: 'in', values: ['West', 'East'] }]
  await js(`localStorage.setItem('sightline.pins', ${JSON.stringify(JSON.stringify(pins))})`)
  await js(`localStorage.setItem('sightline.sharedFilters', ${JSON.stringify(JSON.stringify({ [dataPath]: filtersOn }))})`)
  await js(`localStorage.setItem('sightline.appearance', ${JSON.stringify(JSON.stringify({ mode: theme }))})`)
  win.webContents.reload()
  await sleep(6500)
  await tab('Dashboard')
  await sleep(2500)
  await shot('1-dashboard-screen')
  const windowHeight = await js('window.innerHeight')
  const dashHeight = await js(`document.querySelector('.dash-grid').getBoundingClientRect().height`)
  check('the dashboard is taller than the window (a full-height PNG is needed)', dashHeight > windowHeight, `grid ${Math.round(dashHeight)}px vs window ${windowHeight}px`)

  // The live paper layout: what the PDF is printed from. The exports must put every card where it is.
  const rects = () =>
    js(`(() => { const grid = document.querySelector('.dash-grid').getBoundingClientRect(); return { width: grid.width, height: grid.height, cards: [...document.querySelectorAll('.dash-grid > .dash-item')].filter((e) => getComputedStyle(e).display !== 'none').map((e) => { const r = e.getBoundingClientRect(); return { title: e.querySelector('.title-input')?.value ?? e.querySelector('.text-input')?.value ?? '', x: r.left - grid.left, y: r.top - grid.top, w: r.width, h: r.height } }) } })()`)
  await js('window.__sightlinePrepare(true)')
  const paperLayout = await rects()
  const paperFilterLine = await js(`document.querySelector('.shared-print')?.textContent ?? null`)
  const paperTheme = await js(`getComputedStyle(document.querySelector('.dashboard')).backgroundColor`)
  await shot('2-paper-layout-live', 300)
  await js('window.__sightlinePrepare(false)')
  writeFileSync(join(outDir, 'paper-layout.json'), JSON.stringify({ paperLayout, paperFilterLine }, null, 2))
  check('paper mode is switched off again after the probe', !(await isPaper()))
  check('paper mode is light whatever the app theme', paperTheme === 'rgb(249, 249, 247)', paperTheme)
  check("paper mode shows the 'Dashboard filters:' line", /^Dashboard filters: /.test(paperFilterLine ?? ''), paperFilterLine ?? 'none')
  if (!stress) {
    // A page of the PDF holds 186 mm (A4 landscape less 12 mm margins): a card dragged taller than that on screen must still fit on one.
    const page = Math.floor((186 / 25.4) * 96)
    const tallest = Math.max(...paperLayout.cards.map((c) => c.h))
    check('paper layout: no card is taller than a PDF page, whatever height it was dragged to', tallest <= page, `tallest card ${Math.round(tallest)}px, page ${page}px`)
  }

  // ---- keyboard: focus ring on the export control, the open menu -------------------------------------------------------
  // Focus arrives a moment after the key event, and only while the window is focused: wait for it, and try again once the window is focused again.
  const exportShowsRing = () => js(`document.activeElement.closest('.export-menu') !== null && document.activeElement.matches(':focus-visible')`)
  let focusedIsExport = false
  for (let attempt = 0; attempt < 3 && !focusedIsExport; attempt++) {
    win.focus()
    win.webContents.focus()
    await focusExport()
    for (let i = 0; i < 10 && !focusedIsExport; i++) {
      focusedIsExport = await exportShowsRing()
      if (!focusedIsExport) await sleep(100)
    }
  }
  const barBox = await js(`(() => { const r = document.querySelector('.dash-bar').getBoundingClientRect(); return { x: 0, y: Math.max(0, Math.floor(r.top) - 6), width: window.innerWidth, height: Math.ceil(r.height) + 12 } })()`)
  check('the Export control takes keyboard focus and shows the focus ring', focusedIsExport)
  await shot('3-export-control-focus', 300)
  await shot('3-export-control-focus-bar', 100, barBox)
  await key('Return')
  const items = await js(`[...document.querySelectorAll('.export-item')].map(b => b.querySelector('span').textContent)`)
  check('the menu offers PDF, PNG and HTML', JSON.stringify(items) === JSON.stringify(['PDF document', 'PNG image', 'HTML page']), items.join(' | '))
  await key('Tab')
  await key('Tab')
  await shot('4-export-menu-open', 200)
  await key('Escape')

  const pngFile = join(exportsDir, 'dashboard.png')
  const htmlFile = join(exportsDir, 'dashboard.html')
  const pdfFile = join(exportsDir, 'dashboard.pdf')

  // ---- PNG --------------------------------------------------------------------------------------------------------------
  const t0 = Date.now()
  await exportByKeyboard('PNG image', pngFile)
  const pngMs = Date.now() - t0
  const pngStatus = await status()
  await shot('5-status-after-png', 200)
  check('PNG: status text says where the file went', typeof pngStatus === 'string' && pngStatus.startsWith(`Saved ${pngFile}`), pngStatus ?? 'none')
  check('PNG: the dialog was offered a .png default name', /^Sightline dashboard \d{4}-\d{2}-\d{2}\.png$/.test(dialogCalls[dialogCalls.length - 1]?.defaultPath ?? ''), dialogCalls[dialogCalls.length - 1]?.defaultPath)
  check('PNG: dashboard is back to the screen layout afterwards', !(await isPaper()))
  const png = pngInfo(pngFile)
  const FRAME = 16
  const paperPx = Math.round((273 / 25.4) * 96)
  const wantW = (paperPx + FRAME * 2) * 2
  console.log('png', JSON.stringify(png), `${pngMs} ms`)
  check('PNG: valid PNG file', png.valid, `${png.bytes} bytes`)
  if (stress) {
    check('PNG (stress): scaled down to stay within 16384 px and says so', png.height <= 16384 && /instead of 2x/.test(pngStatus ?? ''), `${png.width}x${png.height}; ${pngStatus}`)
    return
  }
  check('PNG: width is the paper width plus its frame at 2x', png.width === wantW, `${png.width} vs ${wantW}`)
  const wantH = Math.ceil(paperLayout.height + (paperFilterLine ? 14 + 17.4 : 0) + FRAME * 2) * 2
  check('PNG: as tall as the whole dashboard, not the window', png.height > windowHeight * 2 && Math.abs(png.height - wantH) <= 8, `${png.height} vs ~${wantH} (window ${windowHeight * 2})`)
  check('PNG: light theme (page and card backgrounds)', near(pixel(pngFile, 4, 4), [249, 249, 247]) && near(pixel(pngFile, FRAME * 2 + 40, FRAME * 2 + 40 + (paperFilterLine ? 60 : 0)), [252, 252, 251], 60))

  // ---- HTML -------------------------------------------------------------------------------------------------------------
  await exportByKeyboard('HTML page', htmlFile)
  const htmlStatus = await status()
  await shot('6-status-after-html', 200)
  check('HTML: status text says where the file went', typeof htmlStatus === 'string' && htmlStatus.startsWith(`Saved ${htmlFile}`), htmlStatus ?? 'none')
  const html = readFileSync(htmlFile, 'utf8')
  const tagList = [...html.matchAll(/<([a-zA-Z][\w-]*)((?:\s+[^\s=>/]+(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s"'>][^\s>]*))?)*)\s*\/?>/g)].map((m) => ({ name: m[1].toLowerCase(), attrs: m[2] }))
  const external = tagList.filter((t) => /\b(href|src|srcset|action|poster|data)\s*=/i.test(t.attrs) && !(t.name === 'img' && /\bsrc\s*=\s*"data:image\/png;base64,/.test(t.attrs)))
  check('HTML: one file with inline CSS, no <script>, no link/iframe/form', tagList.filter((t) => t.name === 'style').length === 1 && !tagList.some((t) => ['script', 'link', 'iframe', 'form', 'object', 'embed', 'base'].includes(t.name)), `${html.length} chars`)
  check('HTML: every picture is a data: image and nothing else references a URL', external.length === 0 && tagList.filter((t) => t.name === 'img').length === paperLayout.cards.filter((c) => !/^(Regional overview|Profit is)/.test(c.title)).length, `${tagList.filter((t) => t.name === 'img').length} images`)
  check('HTML: no editing controls', !tagList.some((t) => ['button', 'input', 'textarea', 'select'].includes(t.name)))
  check("HTML: includes the 'Dashboard filters:' line", html.includes('<p class="filters">Dashboard filters: ') && html.includes(paperFilterLine ?? '\u0000'))
  check('HTML: hostile title and text are escaped, not markup', html.includes('Sales &lt;b&gt;by&lt;/b&gt; category &amp; &quot;region&quot; &lt;/title&gt;&lt;script&gt;alert(1)&lt;/script&gt;') && !html.includes('<script') && !/<img[^>]*onerror/i.test(html))

  // Open the file in a window with the network blocked: it must draw by itself, and its cards must sit where the paper layout puts them.
  const view = new BrowserWindow({ show: false, width: 1064, height: 900, useContentSize: true, webPreferences: { sandbox: true, contextIsolation: true, backgroundThrottling: false } })
  const requests = []
  view.webContents.session.webRequest.onBeforeRequest((d, cb) => {
    requests.push(d.url.slice(0, 80))
    cb({ cancel: !d.url.startsWith('file:') && !d.url.startsWith('data:') })
  })
  await view.loadFile(htmlFile)
  // A viewport taller than the page: a window shorter than it would lose 15px of width to a scroll bar.
  view.webContents.debugger.attach('1.3')
  await view.webContents.debugger.sendCommand('Emulation.setDeviceMetricsOverride', { width: 1064, height: 32768, deviceScaleFactor: 1, mobile: false })
  await sleep(500)
  const opened = await view.webContents.executeJavaScript(`(() => { const grid = document.querySelector('.grid').getBoundingClientRect(); return { width: grid.width, height: grid.height, pageHeight: Math.ceil(document.body.getBoundingClientRect().height), broken: [...document.images].filter((i) => !i.complete || i.naturalWidth === 0).length, cards: [...document.querySelectorAll('.grid > .item')].map((e) => { const r = e.getBoundingClientRect(); return { title: e.querySelector('h2,h3,p')?.textContent ?? '', x: r.left - grid.left, y: r.top - grid.top, w: r.width, h: r.height } }) } })()`)
  check('HTML: opens offline, every picture decodes, loads nothing but itself', opened.broken === 0 && requests.every((u) => u.startsWith('file:')), `requests: ${requests.join(', ')}`)
  check('HTML: same number of cards as the live dashboard', opened.cards.length === paperLayout.cards.length, `${opened.cards.length} vs ${paperLayout.cards.length}`)
  let worst = 0
  let worstAt = ''
  opened.cards.forEach((c, i) => {
    const p = paperLayout.cards[i]
    for (const k of ['x', 'y', 'w', 'h']) {
      const d = Math.abs(c[k] - p[k])
      if (d > worst) {
        worst = d
        worstAt = `card ${i + 1} (${p.title.slice(0, 20)}) ${k}: html ${c[k].toFixed(1)} vs live ${p[k].toFixed(1)}`
      }
    }
  })
  writeFileSync(join(outDir, 'html-layout.json'), JSON.stringify({ opened, worst, worstAt }, null, 2))
  check('HTML: card order, x, y, width and height match the live paper layout within 3px', worst <= 3, `largest difference ${worst.toFixed(2)}px ${worstAt}`)
  check('HTML: page width matches the paper layout', Math.abs(opened.width - paperLayout.width) <= 1, `${opened.width.toFixed(1)} vs ${paperLayout.width.toFixed(1)}`)
  check('PNG height equals the opened HTML page at 2x', Math.abs(png.height - opened.pageHeight * 2) <= 4, `${png.height} vs ${opened.pageHeight * 2}`)
  // A screenshot of the opened file, whole page (the same way the PNG export takes it, but at 1x).
  await view.webContents.debugger.sendCommand('Emulation.setDeviceMetricsOverride', { width: 1064, height: opened.pageHeight, deviceScaleFactor: 1, mobile: false })
  await sleep(400)
  // A hidden window now and then fails to produce a frame, so this step has a deadline (and a retry) instead of hanging the run.
  let opened1x = null
  for (let attempt = 0; attempt < 3 && !opened1x; attempt++) {
    opened1x = await Promise.race([view.webContents.debugger.sendCommand('Page.captureScreenshot', { format: 'png', fromSurface: true }), sleep(15_000).then(() => null)])
  }
  check('HTML: the opened file can be photographed whole', opened1x !== null)
  if (opened1x) {
    writeFileSync(join(outDir, '7-html-opened.png'), Buffer.from(opened1x.data, 'base64'))
    console.log('saved 7-html-opened')
  }
  view.webContents.debugger.detach()
  view.destroy()

  // ---- PDF (regression) -------------------------------------------------------------------------------------------------
  await exportByKeyboard('PDF document', pdfFile)
  const pdfStatus = await status()
  const pdf = existsSync(pdfFile) ? readFileSync(pdfFile) : Buffer.alloc(0)
  await shot('8-status-after-pdf', 200)
  check('PDF: still exports a valid PDF through the menu', pdf.subarray(0, 5).toString('latin1') === '%PDF-' && pdf.length > 20_000 && (pdfStatus ?? '').startsWith(`Saved ${pdfFile}`), `${pdf.length} bytes, ${(pdf.toString('latin1').match(/\/Type\s*\/Page\b/g) || []).length} pages; ${pdfStatus}`)
  check('PDF: dashboard is back to the screen layout afterwards', !(await isPaper()))

  // ---- cancel and failure -----------------------------------------------------------------------------------------------
  const before = readdirSync(exportsDir).sort().join()
  const callsBefore = dialogCalls.length
  await exportByKeyboard('HTML page', null)
  const after = readdirSync(exportsDir).sort().join()
  check('Cancelling the save dialog writes nothing and says nothing', dialogCalls.length === callsBefore + 1 && before === after && (await status()) === null && !(await isPaper()), `status: ${await status()}`)
  await js(`window.__realSnapshot = window.__sightlineSnapshot; window.__sightlineSnapshot = async () => { throw new Error('snapshot exploded') }; 0`)
  const failFile = join(exportsDir, 'failed.html')
  await exportByKeyboard('HTML page', failFile)
  const failStatus = await status()
  check('A failing snapshot is reported, writes nothing and still restores the screen layout', /^Export failed: snapshot exploded/.test(failStatus ?? '') && !existsSync(failFile) && !(await isPaper()), failStatus ?? 'none')
  await js(`window.__sightlineSnapshot = window.__realSnapshot; 0`)
  check('No temporary files are left in the export folder', readdirSync(exportsDir).every((f) => !f.endsWith('.part')), readdirSync(exportsDir).join(', '))

  // ---- no dashboard filters: the line is omitted ------------------------------------------------------------------------
  await js(`localStorage.setItem('sightline.sharedFilters', '{}')`)
  win.webContents.reload()
  await sleep(6500)
  await tab('Dashboard')
  await sleep(2500)
  await js('window.__sightlinePrepare(true)')
  const bare = await rects()
  const bareLine = await js(`document.querySelector('.shared-print')?.textContent ?? null`)
  await js('window.__sightlinePrepare(false)')
  check('Without dashboard filters the live paper layout has no filter line', bareLine === null, String(bareLine))
  const png2 = join(exportsDir, 'dashboard-no-filters.png')
  const html2 = join(exportsDir, 'dashboard-no-filters.html')
  await exportByKeyboard('HTML page', html2)
  await exportByKeyboard('PNG image', png2)
  const htmlBare = readFileSync(html2, 'utf8')
  check("HTML without filters has no 'Dashboard filters' line", !/Dashboard filters/.test(htmlBare) && !htmlBare.includes('class="filters"'))
  const info2 = pngInfo(png2)
  // With no dashboard filters the filter line and the per-card "Dashboard: ..." notes go, so the page is shorter: it must be as tall as the live paper layout.
  const wantH2 = Math.ceil(bare.height + FRAME * 2) * 2
  check('PNG without filters is as tall as the live paper layout without filters', Math.abs(info2.height - wantH2) <= 8 && info2.height < png.height, `${png.height} -> ${info2.height} (live layout says ~${wantH2})`)
  check('PNG without filters keeps the same width', info2.width === png.width)
  void bare
  await shot('9-dashboard-no-filters', 300)
  console.log('exports:', readdirSync(exportsDir).map((f) => `${f} ${statSync(join(exportsDir, f)).size}`).join(', '))
}
