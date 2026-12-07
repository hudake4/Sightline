// Smoke test for the auto-update (issue #52) in a PACKAGED build, against a local update feed. Nothing is published,
// downloaded from GitHub, or installed: the script temporarily points the build's resources/app-update.yml at a feed
// on 127.0.0.1 (the original is restored afterwards), launches the exe, and drives the renderer over the Chrome
// DevTools protocol. It never clicks "Restart now" and ends the app with a hard kill, so the fake installer never runs.
//   A  installed build, newer version in the feed  -> downloads it, offers "Update ready"; "Later" dismisses it
//   B  portable build (PORTABLE_EXECUTABLE_FILE set like the portable launcher does) -> only a release-page link, no download
//   C  feed without latest.yml (a release whose assets are not uploaded yet) -> silent: no prompt, app still works
//   D  feed that cannot be reached -> silent as well
// Usage: node scripts/smoke-update-packaged.mjs [exe] [out-dir]   (default release/win-unpacked/Sightline.exe, release/smoke-update)
// Build first with `npm run dist` (or `npx electron-builder --win --dir`); Windows only.
import { spawn, spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { createServer } from 'node:http'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'

const exe = resolve(process.argv[2] ?? 'release/win-unpacked/Sightline.exe')
const outDir = resolve(process.argv[3] ?? 'release/smoke-update')
mkdirSync(outDir, { recursive: true })
const configFile = join(dirname(exe), 'resources', 'app-update.yml')
if (!existsSync(configFile)) throw new Error(`No ${configFile}: build with a publish config first`)

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
let failures = 0
const check = (ok, msg) => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${msg}`)
  if (!ok) failures++
}

const current = JSON.parse(readFileSync('package.json', 'utf8')).version
const [maj, min, pat] = current.split('.').map(Number)
const NEXT = `${maj}.${min}.${pat + 1}`
const INSTALLER = Buffer.from('MZ-not-a-real-installer-'.repeat(4000))
const sha512 = createHash('sha512').update(INSTALLER).digest('base64')
const latestYml = [`version: ${NEXT}`, 'files:', `  - url: Sightline-Setup-${NEXT}.exe`, `    sha512: ${sha512}`, `    size: ${INSTALLER.length}`, `path: Sightline-Setup-${NEXT}.exe`, `sha512: ${sha512}`, `releaseDate: '2026-12-06T00:00:00.000Z'`, ''].join('\n')

async function startFeed(serveLatest) {
  const hits = []
  const server = createServer((req, res) => {
    const path = decodeURIComponent((req.url ?? '').split('?')[0])
    hits.push(path)
    if (path === '/latest.yml' && serveLatest) {
      res.writeHead(200, { 'content-type': 'text/yaml' })
      res.end(latestYml)
    } else if (path.endsWith('.exe')) {
      res.writeHead(200, { 'content-type': 'application/octet-stream', 'content-length': INSTALLER.length })
      res.end(INSTALLER)
    } else {
      res.writeHead(404)
      res.end('Not Found')
    }
  })
  await new Promise((r) => server.listen(0, '127.0.0.1', r))
  return { hits, port: server.address().port, close: () => new Promise((r) => server.close(r)) }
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
  const pages = async () => (await (await fetch(`http://127.0.0.1:${port}/json`)).json()).filter((t) => t.type === 'page').length
  return { send, evaluate, pages, close: () => ws.close() }
}

async function waitFor(fn, ms) {
  const end = Date.now() + ms
  while (Date.now() < end) {
    if (await fn()) return true
    await sleep(500)
  }
  return false
}

const promptOf = (page) =>
  page.evaluate(`(() => { const p = document.querySelector('.update-prompt'); return p ? { role: p.getAttribute('role'), text: p.querySelector('span').textContent, buttons: [...p.querySelectorAll('button')].map(b => b.textContent.trim()) } : null })()`)

/** Runs the exe against a feed and calls `body` with the page, the user-data folder and the cache root. */
async function scenario(name, { portable = false, serveLatest = true, unreachable = false }, body) {
  console.log(`\n== ${name}`)
  const feed = await startFeed(serveLatest)
  const port = unreachable ? 1 : feed.port // port 1: nothing listens there
  writeFileSync(configFile, `provider: generic\nurl: http://127.0.0.1:${port}\nupdaterCacheDirName: sightline-updater\n`)
  const userData = mkdtempSync(join(tmpdir(), 'sightline-upd-user-'))
  const localAppData = mkdtempSync(join(tmpdir(), 'sightline-upd-cache-')) // electron-updater caches under %LOCALAPPDATA%
  const env = { ...process.env, LOCALAPPDATA: localAppData }
  delete env.ELECTRON_RUN_AS_NODE
  delete env.PORTABLE_EXECUTABLE_FILE
  if (portable) env.PORTABLE_EXECUTABLE_FILE = exe // what the portable launcher sets (see electron-builder's portable.nsi)
  const debugPort = 9400 + Math.floor(Math.random() * 400)
  const app = spawn(exe, [`--remote-debugging-port=${debugPort}`, `--user-data-dir=${userData}`], { env, stdio: 'ignore' })
  const exited = new Promise((r) => app.once('exit', r))
  try {
    const page = await cdp(debugPort)
    check(await waitFor(() => page.evaluate(`!!document.querySelector('.tabs')`), 30000), `${name}: the app is up`)
    await body({ page, feed, userData, localAppData })
    page.close()
  } catch (e) {
    check(false, `${name}: ${e instanceof Error ? e.message : e}`)
  } finally {
    // A hard kill: a normal quit would install a downloaded update (autoInstallOnAppQuit), here a fake installer.
    spawnSync('taskkill', ['/pid', String(app.pid), '/T', '/F'], { stdio: 'ignore' })
    await exited
    await feed.close()
    await sleep(500)
    for (const dir of [userData, localAppData]) rmSync(dir, { recursive: true, force: true })
  }
}

const original = readFileSync(configFile)
try {
  await scenario('A installed build, newer release', {}, async ({ page, feed, userData, localAppData }) => {
    check(await promptOf(page) === null, 'A: no prompt at launch (the check waits a few seconds)')
    const ready = await waitFor(async () => (await page.evaluate('window.sightline.updateState()')).status === 'ready', 90000)
    const state = await page.evaluate('window.sightline.updateState()')
    check(ready && state.version === NEXT, `A: update downloaded, state ${JSON.stringify(state)}`)
    check(await waitFor(async () => (await promptOf(page)) !== null, 5000), 'A: the prompt appeared in the UI')
    const p = await promptOf(page)
    check(p?.role === 'status' && p.text === `Update ready: Sightline ${NEXT}. It installs when you restart.` && p.buttons.join('|') === 'Restart now|Later', `A: prompt ${JSON.stringify(p)}`)
    writeFileSync(join(outDir, 'packaged-installed-ready.png'), Buffer.from((await page.send('Page.captureScreenshot', { format: 'png' })).data, 'base64'))
    const cached = join(localAppData, 'sightline-updater', 'pending', `Sightline-Setup-${NEXT}.exe`)
    check(existsSync(cached) && readFileSync(cached).equals(INSTALLER), 'A: installer in the update cache, byte for byte')
    check(feed.hits.includes('/latest.yml') && feed.hits.includes(`/Sightline-Setup-${NEXT}.exe`), `A: feed requests ${feed.hits.join(' ')}`)
    check((await page.pages()) === 1, 'A: no extra window or dialog')
    await page.evaluate(`[...document.querySelectorAll('.update-prompt button')].find(b => b.textContent.trim() === 'Later').click()`)
    await sleep(300)
    check((await promptOf(page)) === null, 'A: Later dismisses the prompt')
    const log = existsSync(join(userData, 'updater.log')) ? readFileSync(join(userData, 'updater.log'), 'utf8') : ''
    check(/state: ready /.test(log), 'A: updater.log records the ready state')
  })

  await scenario('B portable build', { portable: true }, async ({ page, feed, localAppData }) => {
    const found = await waitFor(async () => (await page.evaluate('window.sightline.updateState()')).status === 'portable', 60000)
    check(found, 'B: the newer release was found')
    await sleep(500)
    const p = await promptOf(page)
    check(p?.role === 'status' && p.text === `Sightline ${NEXT} is available. The portable version cannot update itself.` && p.buttons.join('|') === 'Open release page|Dismiss', `B: prompt ${JSON.stringify(p)}`)
    writeFileSync(join(outDir, 'packaged-portable-link.png'), Buffer.from((await page.send('Page.captureScreenshot', { format: 'png' })).data, 'base64'))
    check(!feed.hits.some((h) => h.endsWith('.exe')), `B: nothing downloaded (${feed.hits.join(' ')})`)
    check(!existsSync(join(localAppData, 'sightline-updater')), 'B: no update cache created')
  })

  await scenario('C release without latest.yml', { serveLatest: false }, async ({ page, feed, userData }) => {
    const errored = await waitFor(async () => (await page.evaluate('window.sightline.updateState()')).status === 'error', 60000)
    check(errored, 'C: the failed check ended in the silent "error" state')
    await sleep(500)
    check((await promptOf(page)) === null, 'C: no prompt')
    check((await page.pages()) === 1 && (await page.evaluate(`!!document.querySelector('.tabs') && !document.querySelector('.notice.error')`)), 'C: no dialog, no error notice, the app is fine')
    check(feed.hits.length === 1 && feed.hits[0] === '/latest.yml', `C: one request (${feed.hits.join(' ')})`)
    const log = existsSync(join(userData, 'updater.log')) ? readFileSync(join(userData, 'updater.log'), 'utf8') : ''
    check(/error: /.test(log), 'C: the failure is in updater.log')
  })

  await scenario('D unreachable feed', { unreachable: true }, async ({ page }) => {
    const errored = await waitFor(async () => (await page.evaluate('window.sightline.updateState()')).status === 'error', 60000)
    check(errored, 'D: the failed check ended in the silent "error" state')
    check((await promptOf(page)) === null && (await page.pages()) === 1, 'D: no prompt, no dialog')
  })
} finally {
  writeFileSync(configFile, original) // put the real app-update.yml back
  check(readFileSync(configFile).equals(original), 'app-update.yml restored')
}
console.log(failures ? `\n${failures} check(s) failed` : '\nAll checks passed')
process.exit(failures ? 1 : 0)
