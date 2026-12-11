// Dev tool: screenshots and checks for Open from URL (#49), light or dark. A loopback HTTP server inside this process serves
// the data file (fast, throttled with and without a Content-Length, a 404 and a web page); the app is told to accept
// http://127.0.0.1 through SIGHTLINE_TEST_ALLOW_LOOPBACK_HTTP=1 (an unpackaged build only). Nothing leaves this machine.
// Usage: electron scripts/capture-open-url.cjs <data-file> <out-dir> [light|dark] [dialog|restore]    (build first: npm run build)
//   dialog   (default) the dialog: empty, invalid address, focus trap, downloading, Cancel, failure, success + tooltip, Esc
//   restore  the autosaved session names an address that is down at launch: "Not loaded" with the reason and Try again
// Exits 1 when a check fails.
const { app, BrowserWindow, nativeTheme } = require('electron')
const { createServer } = require('node:http')
const { mkdirSync, readFileSync, writeFileSync } = require('node:fs')
const { join, resolve } = require('node:path')
const { jsLiteral } = require('./js-literal.cjs')

const [dataFile, outDir, theme = 'light', mode = 'dialog'] = process.argv.slice(2)
mkdirSync(outDir, { recursive: true })
app.setPath('userData', join(outDir, `profile-${theme}-${mode}`))
process.env.SIGHTLINE_SESSION_DIR = join(outDir, `session-${theme}-${mode}`)
process.env.SIGHTLINE_TEST_ALLOW_LOOPBACK_HTTP = '1'
mkdirSync(process.env.SIGHTLINE_SESSION_DIR, { recursive: true })
nativeTheme.themeSource = theme
process.argv.splice(2, process.argv.length)

const body = readFileSync(resolve(dataFile))
let down = true
const requests = []
const server = createServer((req, res) => {
  const path = (req.url || '').split('?')[0]
  requests.push({ url: req.url, headers: req.headers })
  const slow = (withLength) => {
    res.writeHead(200, { 'Content-Type': 'text/csv', ...(withLength ? { 'Content-Length': String(body.length) } : {}) })
    const step = Math.ceil(body.length / 50)
    let at = 0
    const timer = setInterval(() => {
      if (res.destroyed || at >= body.length) {
        clearInterval(timer)
        return res.end()
      }
      res.write(body.subarray(at, at + step))
      at += step
    }, 100)
    res.on('close', () => clearInterval(timer))
  }
  if (path === '/retail-orders.csv') {
    res.writeHead(200, { 'Content-Type': 'text/csv', 'Content-Length': String(body.length) })
    return res.end(body)
  }
  if (path === '/slow/retail-orders.csv') return slow(true)
  if (path === '/slow-unknown/retail-orders.csv') return slow(false)
  if (path === '/flaky.csv') {
    if (down) {
      res.writeHead(503, { 'Content-Type': 'text/plain' })
      return res.end('down')
    }
    res.writeHead(200, { 'Content-Type': 'text/csv', 'Content-Length': String(body.length) })
    return res.end(body)
  }
  if (path === '/page.csv') {
    res.writeHead(200, { 'Content-Type': 'text/html' })
    return res.end('<!doctype html><html><body>Please sign in</body></html>')
  }
  res.writeHead(404, { 'Content-Type': 'text/plain' })
  res.end('not found')
})

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const failures = []
const check = (ok, what) => {
  console.log(ok ? 'ok  ' : 'FAIL', what)
  if (!ok) failures.push(what)
}

app.whenReady().then(async () => {
  await new Promise((r) => server.listen(0, '127.0.0.1', r))
  const base = `http://127.0.0.1:${server.address().port}`
  if (mode === 'restore') {
    // An autosaved session (absolute paths, as the autosave writes them) with a web dataset whose server is down.
    const spec = { chart: 'bar', x: 'region', y: 'sales', timeBin: 'month', agg: 'sum', filters: [], limit: 30 }
    const session = { format: 'sightline-workspace', version: 1, datasets: [{ id: 'a', source: { kind: 'url', url: `${base}/flaky.csv?key=secret` }, spec }], pins: [{ id: 'p', title: 'Sales by region', dataset: 'a', spec }], session: { file: null } }
    writeFileSync(join(process.env.SIGHTLINE_SESSION_DIR, 'last-session.sightline'), JSON.stringify(session))
  }
  require('../out/main/index.js')
  await sleep(1500)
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
  const key = (keyCode, modifiers = []) => {
    win.webContents.sendInputEvent({ type: 'keyDown', keyCode, modifiers })
    win.webContents.sendInputEvent({ type: 'keyUp', keyCode, modifiers })
  }
  const dom = () =>
    js(`(() => {
      const txt = (el) => (el ? el.textContent.trim().replace(/\\s+/g, ' ') : null)
      const dlg = document.querySelector('[role=dialog]')
      const bar = document.querySelector('.url-progress [role=progressbar]')
      const a = document.activeElement
      return JSON.stringify({
        dialog: !!dlg,
        dialogAttrs: dlg && { modal: dlg.getAttribute('aria-modal'), labelledby: dlg.getAttribute('aria-labelledby'), title: txt(document.getElementById(dlg.getAttribute('aria-labelledby'))) },
        input: (() => { const i = document.querySelector('.url-input'); return i && { value: i.value, invalid: i.getAttribute('aria-invalid'), described: i.getAttribute('aria-describedby'), readOnly: i.readOnly, label: txt(document.querySelector('label[for="' + i.id + '"]')) } })(),
        error: txt(document.querySelector('.url-error')),
        errorRole: document.querySelector('.url-error')?.getAttribute('role'),
        note: txt(document.querySelector('.url-info')),
        progress: !!document.querySelector('.url-progress'),
        title: txt(document.querySelector('.url-progress .import-title')),
        detail: txt(document.querySelector('.url-progress .import-detail')),
        bar: bar && { now: bar.getAttribute('aria-valuenow'), text: bar.getAttribute('aria-valuetext'), labelledby: bar.getAttribute('aria-labelledby'), indeterminate: bar.classList.contains('indeterminate') },
        live: [...document.querySelectorAll('[role=dialog] [role=status]')].map(txt),
        buttons: [...document.querySelectorAll('[role=dialog] button')].map((b) => ({ text: txt(b), disabled: b.disabled })),
        focus: a === document.body ? 'body' : (a.id || txt(a) || a.tagName),
        focusInside: !!dlg && dlg.contains(a),
        datasets: [...document.querySelectorAll('.dataset-list .ds-main')].map((b) => ({ name: txt(b.querySelector('.ds-name')), title: b.getAttribute('title') })),
        notLoaded: [...document.querySelectorAll('.missing-list li')].map((li) => ({ text: txt(li), title: li.querySelector('.ds-name')?.getAttribute('title'), buttons: [...li.querySelectorAll('button')].map(txt) })),
        notices: [...document.querySelectorAll('.notice')].map(txt),
        busy: document.getElementById('open-data').disabled
      })
    })()`).then(JSON.parse)
  const click = (sel) => js(`(() => { const b = document.querySelector(${jsLiteral(sel)}); if (!b) return 'missing'; b.click(); return 'ok' })()`)
  const clickText = (sel, text, prefix = false) => js(`(() => { const b = [...document.querySelectorAll(${jsLiteral(sel)})].find((x) => x.textContent.trim()${prefix ? '.startsWith(' : ' === '}${jsLiteral(text)}${prefix ? ')' : ''}); if (!b) return 'missing'; b.click(); return 'ok' })()`)
  const setUrl = (v) =>
    js(`(() => { const i = document.querySelector('.url-input'); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(i, ${jsLiteral(v)}); i.dispatchEvent(new Event('input', { bubbles: true })); return 'ok' })()`)
  const until = async (fn, ms, what) => {
    const t = Date.now()
    while (Date.now() - t < ms) {
      if (await fn()) return true
      await sleep(100)
    }
    console.log('timed out waiting for', what)
    return false
  }
  const finish = async () => {
    await sleep(500)
    console.log(failures.length ? `${failures.length} check(s) failed` : 'all checks passed')
    server.close()
    app.exit(failures.length ? 1 : 0)
  }

  if (mode === 'restore') {
    // 1. The session names an address that is down: the app starts, the entry waits under "Not loaded".
    check(await until(async () => !(await dom()).busy && (await dom()).notLoaded.length === 1, 15000, 'restore to finish'), 'the app starts with the web dataset not loaded')
    const first = await dom()
    console.log(JSON.stringify(first))
    await shot('r1-not-loaded')
    const entry = first.notLoaded[0]
    check(/flaky\.csv/.test(entry.text), `the entry is named by the file part of the address: ${entry.text}`)
    check(/503|had a problem/.test(entry.text), `the reason is shown: ${entry.text}`)
    check(entry.title === `${base}/flaky.csv?key=secret`, `its tooltip is the full address: ${entry.title}`)
    check(entry.buttons.includes('Try again') && !entry.buttons.includes('Locate…') && entry.buttons.includes('Skip'), `Try again and Skip, no Locate: ${JSON.stringify(entry.buttons)}`)
    check(first.datasets.length === 0, 'no dataset is open')
    // 2. The server comes back: Try again brings it in, and the saved chart and pin follow.
    down = false
    check((await clickText('.missing-list button', 'Try again')) === 'ok', 'Try again clicked')
    check(await until(async () => (await dom()).datasets.length === 1, 10000, 'dataset'), 'the dataset loads after Try again')
    await shot('r2-retried', 1200)
    const after = await dom()
    check(after.notLoaded.length === 0, 'the Not loaded entry is gone')
    check(after.datasets[0].name === 'flaky.csv' && after.datasets[0].title === `${base}/flaky.csv?key=secret`, `tooltip shows the address: ${JSON.stringify(after.datasets)}`)
    check(requests.every((r) => !r.headers.cookie && !r.headers.authorization), 'no request carried a cookie or Authorization header')
    return finish()
  }

  // ---- dialog mode ----
  await js(`document.getElementById('open-data').focus()`)
  // Open from URL… is in the menu beside Open data… (the chevron); the dialog gives focus back to the chevron.
  const openMenu = () => js(`(() => { const b = document.querySelector('.sidebar .split-toggle'); if (!b) return 'missing'; b.click(); return 'ok' })()`)
  check((await openMenu()) === 'ok', 'the sidebar has an Open data menu')
  check((await clickText('.sidebar [role=menuitem]', 'Open from URL…', true)) === 'ok', 'Open from URL… clicked')
  check(await until(async () => (await dom()).dialog, 3000, 'dialog'), 'the dialog opens')
  let s = await dom()
  await shot('1-empty')
  check(s.dialogAttrs.modal === 'true' && s.dialogAttrs.title === 'Open from URL' && !!s.dialogAttrs.labelledby, `role=dialog, aria-modal, labelled by its title: ${JSON.stringify(s.dialogAttrs)}`)
  check(s.input && s.input.label && /Web address/.test(s.input.label), `the input has a visible label: ${s.input && s.input.label}`)
  check(s.focus === s.input.value || s.focus === 'body' ? false : s.focus.length > 0 && s.input !== null && (await js(`document.activeElement === document.querySelector('.url-input')`)), 'focus starts in the address field')
  check(s.buttons.map((b) => b.text).join('|') === 'Close|Open', `buttons: ${JSON.stringify(s.buttons)}`)

  // Keyboard: Tab / Shift+Tab stay inside the dialog and wrap.
  const seen = new Set()
  for (let i = 0; i < 7; i++) {
    key('Tab')
    await sleep(60)
    const d = await dom()
    seen.add(d.focus)
    if (!d.focusInside) check(false, `Tab left the dialog (focus: ${d.focus})`)
  }
  check(seen.size === 3, `Tab cycles through the field and both buttons and wraps: ${[...seen].join(', ')}`)
  key('Tab', ['shift'])
  await sleep(60)
  check((await dom()).focusInside, 'Shift+Tab stays inside the dialog')
  await js(`document.querySelector('.url-input').focus()`)

  // Empty and invalid addresses are answered at once, without leaving the dialog.
  check((await click('.open-url button[type=submit]')) === 'ok', 'Open clicked with nothing entered')
  await sleep(200)
  s = await dom()
  check(/Enter a web address/.test(s.error ?? ''), `an empty address says what to do: ${s.error}`)
  await setUrl('http://example.com/data.csv')
  check((await click('.open-url button[type=submit]')) === 'ok', 'Open clicked with an http address')
  check(await until(async () => /https/.test((await dom()).error ?? ''), 3000, 'invalid message'), 'http:// is refused')
  s = await dom()
  await shot('2-invalid')
  check(s.errorRole === 'alert' && s.input.invalid === 'true' && (s.input.described ?? '').split(' ').length === 2, `the error is an alert and the field is aria-invalid + described by it: ${JSON.stringify(s.input)} ${s.errorRole}`)
  check(!s.progress && s.buttons.every((b) => !b.disabled), 'nothing was downloaded, the dialog is ready for another try')
  for (const [bad, expect] of [['ftp://example.com/a.csv', /Only https/], ['https://user:pw@example.com/a.csv', /user name and password/], ['https://example.com/book.xlsx', /Excel workbooks/], ['C:\\data\\a.csv', /file on this computer/]]) {
    await setUrl(bad)
    await click('.open-url button[type=submit]')
    check(await until(async () => expect.test((await dom()).error ?? ''), 3000, bad), `refused: ${bad}`)
  }

  // Downloading with a known size: progress with bytes, then Cancel.
  const startCount = requests.length
  await setUrl(`${base}/slow/retail-orders.csv`)
  await click('.open-url button[type=submit]')
  check(await until(async () => (await dom()).progress, 5000, 'progress'), 'a progress block appears while the file downloads')
  await sleep(1500)
  s = await dom()
  console.log(JSON.stringify({ title: s.title, detail: s.detail, bar: s.bar, focus: s.focus, buttons: s.buttons, live: s.live }))
  await shot('3-downloading')
  check(s.title === 'retail-orders.csv', `it names the file: ${s.title}`)
  check(/Downloading… [\d.]+ (KB|MB|B) of [\d.]+ (KB|MB) · \d+% · \d+ s/.test(s.detail ?? ''), `bytes, size and percent: ${s.detail}`)
  check(s.bar && s.bar.indeterminate === false && Number(s.bar.now) > 0 && Number(s.bar.now) < 100 && s.bar.labelledby === 'url-progress-title' && /Downloading/.test(s.bar.text), `progressbar with a value and a name: ${JSON.stringify(s.bar)}`)
  check(s.live.some((t) => /Downloading retail-orders\.csv/.test(t)), `the live region announces it: ${JSON.stringify(s.live)}`)
  check(s.focus === 'Cancel download', `focus moved to Cancel download: ${s.focus}`)
  check(s.input.readOnly && s.buttons.find((b) => b.text === 'Opening…')?.disabled, 'the address is read-only and Open says Opening…')
  check((await clickText('.open-url button', 'Cancel download')) === 'ok', 'Cancel download clicked')
  check(await until(async () => /Canceled/.test((await dom()).note ?? ''), 3000, 'cancel note'), 'the dialog says it was canceled')
  s = await dom()
  await shot('4-canceled')
  check(!s.progress && s.datasets.length === 0, 'nothing was added')
  check(s.input.value === `${base}/slow/retail-orders.csv`, 'the address is still in the field')
  check(await js(`document.activeElement === document.querySelector('.url-input')`), 'focus is back in the address field')

  // Unknown size: the bar is indeterminate. Escape cancels the download (and a second Escape closes the dialog).
  await setUrl(`${base}/slow-unknown/retail-orders.csv`)
  await click('.open-url button[type=submit]')
  check(await until(async () => (await dom()).progress, 5000, 'progress'), 'progress without a known size')
  await sleep(1200)
  s = await dom()
  await shot('3b-downloading-unknown-size')
  check(s.bar && s.bar.indeterminate === true && s.bar.now === null, `no percentage is invented: ${JSON.stringify(s.bar)}`)
  check(/^Downloading… [\d.]+ (KB|MB|B) · \d+ s$/.test(s.detail ?? ''), `bytes and time only: ${s.detail}`)
  key('Escape')
  check(await until(async () => /Canceled/.test((await dom()).note ?? ''), 3000, 'esc cancel'), 'Escape during a download cancels it')
  check((await dom()).dialog, 'the dialog is still open after that Escape')

  // Failures show their reason in the dialog.
  await setUrl(`${base}/missing.csv?token=abc`)
  await click('.open-url button[type=submit]')
  check(await until(async () => /404/.test((await dom()).error ?? ''), 5000, '404'), 'a 404 is reported')
  s = await dom()
  await shot('5-failure')
  check(/The file was not found \(404\)/.test(s.error) && !/token=abc/.test(s.error), `a clear message that does not repeat the query string: ${s.error}`)
  await setUrl(`${base}/page.csv`)
  await click('.open-url button[type=submit]')
  check(await until(async () => /web page/.test((await dom()).error ?? ''), 5000, 'html'), 'a web page instead of data is reported')
  const closed = await new Promise((r) => {
    const s = createServer()
    s.listen(0, '127.0.0.1', () => {
      const port = s.address().port
      s.close(() => r(port))
    })
  })
  await setUrl(`http://127.0.0.1:${closed}/x.csv`)
  await click('.open-url button[type=submit]')
  check(await until(async () => /refused the connection/.test((await dom()).error ?? ''), 15000, 'refused'), 'a refused connection is reported')

  // Success.
  const tokenUrl = `${base}/retail-orders.csv?token=abc#top`
  await setUrl(tokenUrl)
  await click('.open-url button[type=submit]')
  check(await until(async () => (await dom()).datasets.length === 1, 10000, 'dataset'), 'the dataset opens')
  await shot('6-dataset-in-sidebar', 800)
  s = await dom()
  check(!s.dialog, 'the dialog closed itself')
  check(s.datasets[0].name === 'retail-orders.csv', `the dataset is named by the last part of the path: ${s.datasets[0].name}`)
  check(s.datasets[0].title === tokenUrl, `its tooltip is the address, verbatim: ${s.datasets[0].title}`)
  const sent = requests[requests.length - 1]
  check(sent.url === '/retail-orders.csv?token=abc' && !sent.headers.cookie && !sent.headers.authorization && !sent.headers.referer && sent.headers['user-agent'] === 'Sightline', `the request: ${sent.url} ${JSON.stringify(Object.keys(sent.headers))}`)
  check(requests.length > startCount, 'the server saw the requests')
  check(await js(`document.activeElement && document.activeElement.classList.contains('split-toggle')`), 'focus returned to the menu button that opened the dialog')

  // Escape closes an idle dialog and gives focus back.
  await openMenu()
  await clickText('.sidebar [role=menuitem]', 'Open from URL…', true)
  check(await until(async () => (await dom()).dialog, 3000, 'dialog'), 'the dialog opens again')
  key('Escape')
  check(await until(async () => !(await dom()).dialog, 3000, 'close'), 'Escape closes the dialog')
  check(await js(`document.activeElement && document.activeElement.classList.contains('split-toggle')`), 'focus is back on the menu button')
  await finish()
})
