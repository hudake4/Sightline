// Smoke test for a packaged build: launches the exe the way "Open with Sightline" does (data file as
// argv), then drives the renderer over the Chrome DevTools protocol to check that the file loaded
// through the bundled DuckDB / exceljs and that the profile queries run. Saves screenshots.
// (PDF export goes through a native save dialog, so it is not covered here.)
// Usage: node scripts/smoke-packaged.mjs [exe] [out-dir] [data-file ...]
// Defaults: release/win-unpacked/Sightline.exe, release/smoke, sample-data/retail-orders.csv + a generated .xlsx
import { spawn, spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import ExcelJS from 'exceljs'

const exe = resolve(process.argv[2] ?? 'release/win-unpacked/Sightline.exe')
const outDir = resolve(process.argv[3] ?? 'release/smoke')
let files = process.argv.slice(4).map((f) => resolve(f))
mkdirSync(outDir, { recursive: true })

if (files.length === 0) {
  const xlsx = join(outDir, 'smoke.xlsx')
  const wb = new ExcelJS.Workbook()
  const ws = wb.addWorksheet('Sales')
  ws.addRow(['region', 'product', 'units', 'revenue', 'day'])
  const regions = ['North', 'South', 'East', 'West']
  for (let i = 0; i < 120; i++) ws.addRow([regions[i % 4], `P${i % 7}`, 1 + (i % 9), 10 + ((i * 37) % 200), new Date(Date.UTC(2025, i % 12, 1 + (i % 27)))])
  await wb.xlsx.writeFile(xlsx)
  files = [resolve('sample-data/retail-orders.csv'), xlsx]
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const env = { ...process.env }
delete env.ELECTRON_RUN_AS_NODE

let failures = 0
const check = (ok, msg) => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${msg}`)
  if (!ok) failures++
}

async function cdp(port) {
  let target
  for (let i = 0; i < 60 && !target; i++) {
    try {
      const list = await (await fetch(`http://127.0.0.1:${port}/json`)).json()
      target = list.find((t) => t.type === 'page')
    } catch { /* app not up yet */ }
    if (!target) await sleep(500)
  }
  if (!target) throw new Error('no page target')
  const ws = new WebSocket(target.webSocketDebuggerUrl)
  await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej })
  let id = 0
  const pending = new Map()
  ws.onmessage = (m) => {
    const msg = JSON.parse(m.data)
    if (msg.id && pending.has(msg.id)) {
      const { res, rej } = pending.get(msg.id)
      pending.delete(msg.id)
      if (msg.error) rej(new Error(msg.error.message))
      else res(msg.result)
    }
  }
  const send = (method, params = {}) => new Promise((res, rej) => { pending.set(++id, { res, rej }); ws.send(JSON.stringify({ id, method, params })) })
  const evaluate = async (expression) => {
    const r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true })
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? 'evaluate failed')
    return r.result.value
  }
  return { send, evaluate, close: () => ws.close() }
}

async function waitFor(evaluate, expression, ms = 30000) {
  const end = Date.now() + ms
  while (Date.now() < end) {
    if (await evaluate(expression)) return true
    await sleep(300)
  }
  return false
}

async function run(file, n) {
  const label = file.split(/[\\/]/).pop()
  console.log(`\n== ${label}`)
  const port = 9300 + n
  const userData = mkdtempSync(join(tmpdir(), 'sightline-smoke-'))
  const app = spawn(exe, [`--remote-debugging-port=${port}`, `--user-data-dir=${userData}`, file], { env, stdio: 'ignore' })
  const exited = new Promise((r) => app.once('exit', r))
  try {
    const page = await cdp(port)
    const launch = await page.evaluate('window.sightline.launchPaths()')
    check(launch.length === 1 && launch[0].toLowerCase() === file.toLowerCase(), `launch-paths read the file from argv: ${JSON.stringify(launch)}`)
    const loaded = await waitFor(page.evaluate, `/\\d[\\d,]* rows \\u00b7 \\d+ cols/.test(document.body.innerText)`)
    const summary = await page.evaluate(`(document.body.innerText.match(/[\\d,]+ rows \\u00b7 \\d+ cols/) || [''])[0]`)
    check(loaded, `dataset loaded in the UI (${summary})`)
    const shot = async (name) => writeFileSync(join(outDir, `${label}-${name}.png`), Buffer.from((await page.send('Page.captureScreenshot', { format: 'png' })).data, 'base64'))
    // Profile is the landing tab: its cards come from DuckDB profiling queries.
    const profiled = await waitFor(page.evaluate, `/distinct/i.test(document.body.innerText) && document.querySelectorAll('button').length > 5`)
    check(profiled, 'Profile tab rendered (DuckDB profiling queries ran)')
    await sleep(800)
    await shot('profile')
    // A card's Explore button jumps to a chart, which runs an aggregate query.
    await page.evaluate(`[...document.querySelectorAll('button')].filter(b => b.textContent.trim() === 'Explore')[1]?.click()`)
    const charted = await waitFor(page.evaluate, `document.querySelectorAll('canvas').length > 0`)
    check(charted, 'Explore tab drew a chart (DuckDB chart query ran)')
    await sleep(800)
    await shot('explore')
    page.close()
  } catch (e) {
    check(false, `${label}: ${e instanceof Error ? e.message : e}`)
  } finally {
    // /T also ends the child the portable exe's launcher starts
    spawnSync('taskkill', ['/pid', String(app.pid), '/T', '/F'], { stdio: 'ignore' })
    await exited
  }
}

for (const [i, f] of files.entries()) await run(f, i)
console.log(failures ? `\n${failures} check(s) failed` : '\nAll checks passed')
process.exit(failures ? 1 : 0)
