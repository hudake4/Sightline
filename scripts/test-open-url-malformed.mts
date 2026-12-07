// Open data from a URL (#49): a server that answers badly must never crash the app or leave an import stuck.
// A raw TCP server writes the bytes itself (status 999, 101, 1xx, a cut-off answer, garbage, ...)
// and every case must: settle within a short bound, give a readable UrlImportError, leave no temp file and no dataset behind,
// raise no uncaught exception, and leave the next normal download working.
// node --experimental-strip-types scripts/test-open-url-malformed.mts
import assert from 'node:assert/strict'
import { createServer as createTcpServer, type AddressInfo, type Socket } from 'node:net'
import { mkdir, mkdtemp, readdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import * as db from '../src/main/db.ts'
import * as channels from '../src/main/queryChannels.ts'
import { openUrlDataset, urlCleanupsSettled, UrlImportError, type OpenUrlOptions } from '../src/main/openUrl.ts'
import { isImportCanceled } from '../src/shared/import.ts'

const ok = (label: string): void => console.log('ok  ', label)
const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))

const root = await mkdtemp(join(tmpdir(), 'sl-open-url-bad-'))
const scratch = join(root, 'tmp')
await mkdir(scratch)
for (const v of ['TEMP', 'TMP', 'TMPDIR']) process.env[v] = scratch
assert.equal(tmpdir(), scratch)

// Anything that escapes a callback lands here. The process would otherwise die (or, in Electron, show its error dialog).
const uncaught: string[] = []
process.on('uncaughtException', (e) => uncaught.push(`uncaughtException: ${String(e)}`))
process.on('unhandledRejection', (e) => uncaught.push(`unhandledRejection: ${String(e)}`))

const CSV = 'a,b\n' + '1,x\n'.repeat(50)
/** Settling bound for every case. The real timers are 60 s; cases that need a timer shorten it. */
const BOUND_MS = 3000

// --- the raw server: one behaviour per request path, written byte by byte ------------------------------------------------------
const sockets = new Set<Socket>()
let closedByUs = 0 // how many connections the server saw closed by the client (cancel / timeout / our own refusal)
const closedPaths: string[] = []
const behaviours: Record<string, (s: Socket) => void> = {
  '/ok.csv': (s) => s.end(`HTTP/1.1 200 OK\r\nContent-Type: text/csv\r\nContent-Length: ${CSV.length}\r\nConnection: close\r\n\r\n${CSV}`),
  '/early-hints.csv': (s) => s.end(`HTTP/1.1 103 Early Hints\r\nLink: </x>; rel=preload\r\n\r\nHTTP/1.1 200 OK\r\nContent-Type: text/csv\r\nContent-Length: ${CSV.length}\r\nConnection: close\r\n\r\n${CSV}`),
  '/to-private-https.csv': (s) => s.end('HTTP/1.1 302 Found\r\nLocation: https://10.0.0.7/a.csv\r\nContent-Length: 0\r\nConnection: close\r\n\r\n'),
  '/to-private-http.csv': (s) => s.end('HTTP/1.1 302 Found\r\nLocation: http://192.168.1.1/a.csv\r\nContent-Length: 0\r\nConnection: close\r\n\r\n'),
  '/to-metadata.csv': (s) => s.end('HTTP/1.1 302 Found\r\nLocation: https://169.254.169.254/latest/meta-data\r\nContent-Length: 0\r\nConnection: close\r\n\r\n'),
  '/status-999.csv': (s) => s.write('HTTP/1.1 999 Teapot\r\nContent-Length: 0\r\n\r\n'),
  '/status-600.csv': (s) => s.write('HTTP/1.1 600 Odd\r\nContent-Type: text/csv\r\nContent-Length: 3\r\n\r\na,b'),
  '/status-099.csv': (s) => s.write('HTTP/1.1 099 Odd\r\nContent-Length: 0\r\n\r\n'),
  '/status-101.csv': (s) => s.write('HTTP/1.1 101 Switching Protocols\r\nConnection: Upgrade\r\nUpgrade: websocket\r\n\r\n'),
  '/status-101-then-data.csv': (s) => s.write('HTTP/1.1 101 Switching Protocols\r\nConnection: Upgrade\r\nUpgrade: websocket\r\n\r\n' + CSV),
  '/info-then-close.csv': (s) => s.end('HTTP/1.1 199 Odd\r\n\r\n'),
  '/info-then-hang.csv': (s) => s.write('HTTP/1.1 102 Processing\r\n\r\n'),
  '/continue-then-hang.csv': (s) => s.write('HTTP/1.1 100 Continue\r\n\r\n'),
  '/close-mid-headers.csv': (s) => s.end('HTTP/1.1 200 OK\r\nContent-Ty'),
  '/close-mid-status.csv': (s) => s.end('HTTP/1.'),
  '/close-at-once.csv': (s) => s.destroy(),
  '/close-after-headers.csv': (s) => s.end('HTTP/1.1 200 OK\r\nContent-Type: text/csv\r\nContent-Length: 100\r\n\r\n'),
  '/garbage.csv': (s) => s.write('\u0000\u0001\u0002 this is not http at all \r\n\r\n'),
  '/garbage-binary.csv': (s) => s.write(Buffer.from([0x16, 0x03, 0x01, 0x02, 0x00, 0x01, 0x00, 0x01, 0xfc, 0x03, 0x03, 0xff, 0xfe])),
  '/hang.csv': () => undefined
}
const tcp = createTcpServer((s) => {
  sockets.add(s)
  s.on('error', () => undefined)
  let path: string | null = null
  s.on('close', () => {
    sockets.delete(s)
    closedByUs++
    if (path) closedPaths.push(path)
  })
  let buf = ''
  s.on('data', (d) => {
    if (path) return
    buf += d.toString('latin1')
    if (!buf.includes('\r\n\r\n')) return
    path = /^GET (\S+) /.exec(buf)?.[1] ?? '/'
    ;(behaviours[path] ?? ((x: Socket) => x.end('HTTP/1.1 404 Not Found\r\nContent-Length: 0\r\nConnection: close\r\n\r\n')))(s)
  })
})
await new Promise<void>((r) => tcp.listen(0, '127.0.0.1', r))
const base = `http://127.0.0.1:${(tcp.address() as AddressInfo).port}`
const policy = { allowLoopbackHttp: true }
const open = (path: string, extra: Partial<OpenUrlOptions> = {}) => openUrlDataset(`${base}${path}`, { ...policy, ...extra })

// --- the assertions every case shares -------------------------------------------------------------------------------------------
const objects = async (): Promise<string[]> => [
  ...(await db.run('SELECT table_name n FROM duckdb_tables()')).map((r) => String(r.n)),
  ...(await db.run('SELECT view_name n FROM duckdb_views() WHERE NOT internal')).map((r) => String(r.n))
]
const known = { datasets: db.loadedDatasets().map((d) => d.id).sort(), objects: (await objects()).sort() }
async function assertClean(label: string): Promise<void> {
  await db.importsSettled()
  await urlCleanupsSettled()
  assert.deepEqual(db.loadedDatasets().map((d) => d.id).sort(), known.datasets, `${label}: no new dataset`)
  assert.deepEqual((await objects()).sort(), known.objects, `${label}: no leftover table or view`)
  assert.deepEqual(await readdir(scratch), [], `${label}: no leftover temp file or folder`)
  assert.equal(channels.inFlight(), 0, `${label}: nothing in flight`)
  assert.equal(channels.activeChannels(), 0, `${label}: no channel left`)
  assert.deepEqual(uncaught, [], `${label}: no uncaught exception or unhandled rejection`)
}

const HUNG = Symbol('hung')
/** Runs a download, bounded: a promise that never settles is reported as HUNG instead of hanging the test. */
async function settle(p: Promise<unknown>, bound = BOUND_MS): Promise<{ elapsed: number; error: unknown }> {
  const t0 = performance.now()
  const timer: { id?: ReturnType<typeof setTimeout> } = {}
  const guard = new Promise<typeof HUNG>((r) => (timer.id = setTimeout(() => r(HUNG), bound)))
  const out = await Promise.race([
    p.then(
      () => ({ error: undefined as unknown }),
      (error: unknown) => ({ error })
    ),
    guard
  ])
  clearTimeout(timer.id)
  const elapsed = performance.now() - t0
  if (out === HUNG) return { elapsed, error: HUNG }
  return { elapsed, error: out.error }
}

const failures: string[] = []
/** A case: must reject with a UrlImportError matching `message`, within the bound, leaving everything clean. */
async function refused(label: string, path: string, message: RegExp, extra: Partial<OpenUrlOptions> = {}): Promise<void> {
  try {
    const { elapsed, error } = await settle(open(path, extra))
    assert.notEqual(error, HUNG, `${label}: the download never settled (HUNG after ${BOUND_MS} ms)`)
    assert.ok(error instanceof UrlImportError, `${label}: a UrlImportError, got ${String(error)}`)
    assert.match(error.message, message, `${label}: got "${error.message}"`)
    assert.ok(elapsed < BOUND_MS, `${label}: settled within ${BOUND_MS} ms (took ${Math.round(elapsed)})`)
    await assertClean(label)
    ok(`${label} -> "${error.message}" (${Math.round(elapsed)} ms)`)
  } catch (e) {
    failures.push(label)
    console.log('FAIL', label, '-', e instanceof Error ? e.message : String(e), uncaught.length ? `\n       ${uncaught.join('\n       ')}` : '')
    uncaught.length = 0
    for (const f of await readdir(scratch)) await rm(join(scratch, f), { recursive: true, force: true })
    for (const s of sockets) s.destroy()
  }
}
/** A normal download right after: the app is not stuck busy and the connection layer works. */
async function stillWorks(label: string): Promise<void> {
  try {
    const { error } = await settle(open('/ok.csv').then((ds) => db.closeDataset(ds.id)))
    assert.equal(error, undefined, `${label}: a normal download works afterwards, got ${String(error)}`)
    await assertClean(`${label} (follow-up)`)
  } catch (e) {
    failures.push(`${label}: follow-up`)
    console.log('FAIL', `${label}: follow-up -`, e instanceof Error ? e.message : String(e))
  }
}

const UNEXPECTED = /^The server sent an unexpected response\.$/
const CLOSED = /^The connection to 127\.0\.0\.1:\d+ was closed before the file arrived\.$/

try {
  // --- a statuses fetch cannot represent, and an upgrade -----------------------------------------------------------------------
  await refused('HTTP status 999', '/status-999.csv', UNEXPECTED)
  await stillWorks('status 999')
  await refused('HTTP status 600', '/status-600.csv', UNEXPECTED)
  await refused('HTTP status 099 (below 100)', '/status-099.csv', /^The server sent an unexpected response\.$|closed before the file arrived/)
  await refused('HTTP 101 Switching Protocols', '/status-101.csv', UNEXPECTED)
  await stillWorks('status 101')
  await refused('HTTP 101 followed by data', '/status-101-then-data.csv', UNEXPECTED)

  // --- the test policy (loopback http) does not let a redirect reach a private network -------------------------------------------
  await refused('redirect to a private https address (test policy)', '/to-private-https.csv', /redirected to an address that cannot be opened: That address points to this computer or a private network/)
  await refused('redirect to a private http address (test policy)', '/to-private-http.csv', /redirected to a non-https address \(http:\/\/192\.168\.1\.1\)/)
  await refused('redirect to cloud metadata (test policy)', '/to-metadata.csv', /redirected to an address that cannot be opened: That address points to this computer or a private network/)

  // --- informational (1xx) answers are not an answer ---------------------------------------------------------------------------
  await refused('1xx then the connection closes', '/info-then-close.csv', CLOSED)
  await refused('102 Processing then silence (timer)', '/info-then-hang.csv', /^127\.0\.0\.1:\d+ did not answer within 400 ms\.$/, { limits: { timeoutMs: 400 } })
  await refused('100 Continue then silence (timer)', '/continue-then-hang.csv', /did not answer within 400 ms/, { limits: { timeoutMs: 400 } })
  {
    const ds = await open('/early-hints.csv')
    assert.equal(ds.rowCount, 50, '103 Early Hints followed by 200 is a normal answer')
    await db.closeDataset(ds.id)
    await assertClean('early hints')
    ok('103 Early Hints followed by a 200 is read as a normal download')
  }

  // --- a connection that ends or breaks before there is an answer --------------------------------------------------------------
  await refused('connection closed in the middle of the headers', '/close-mid-headers.csv', CLOSED)
  await refused('connection closed in the middle of the status line', '/close-mid-status.csv', CLOSED)
  await refused('connection closed at once', '/close-at-once.csv', CLOSED)
  await refused('headers sent, then the connection closes before the body', '/close-after-headers.csv', /closed before|interrupted|empty file|stalled/)
  await stillWorks('close mid-headers')
  await refused('garbage bytes instead of HTTP', '/garbage.csv', UNEXPECTED)
  await refused('binary bytes (a TLS hello) instead of HTTP', '/garbage-binary.csv', UNEXPECTED)
  await stillWorks('garbage')

  // --- the timers and Cancel always settle, and let go of the socket and the temp folder -----------------------------------------
  {
    closedPaths.length = 0
    await refused('no answer in time (timer)', '/hang.csv', /^127\.0\.0\.1:\d+ did not answer within 300 ms\.$/, { limits: { timeoutMs: 300 } })
    await sleep(150)
    assert.ok(closedPaths.includes('/hang.csv'), 'the timer destroyed the socket (the server saw it close)')
    ok('the timer closes the connection')
  }
  for (const [label, path] of [['no answer at all', '/hang.csv'], ['only an informational answer', '/info-then-hang.csv']] as const) {
    try {
      closedPaths.length = 0
      const ac = new AbortController()
      const t0 = performance.now()
      const p = settle(open(path, { signal: ac.signal }))
      await sleep(250)
      ac.abort()
      const { error } = await p
      assert.notEqual(error, HUNG, `Cancel (${label}): never settled`)
      assert.ok(isImportCanceled(error), `Cancel (${label}): ImportCanceledError, got ${String(error)}`)
      assert.ok(performance.now() - t0 < 1500, `Cancel (${label}): prompt`)
      await assertClean(`Cancel (${label})`)
      await sleep(150)
      assert.ok(closedPaths.includes(path), `Cancel (${label}): the socket was destroyed`)
      ok(`Cancel with ${label}: ImportCanceledError at once, connection closed, nothing left`)
    } catch (e) {
      failures.push(`Cancel (${label})`)
      console.log('FAIL', `Cancel (${label}) -`, e instanceof Error ? e.message : String(e))
    }
  }
  {
    // Cancel while a bad answer is being refused must not turn into a second error, and a pre-aborted signal never connects.
    const ac = new AbortController()
    ac.abort()
    const { error } = await settle(open('/status-999.csv', { signal: ac.signal }))
    assert.ok(isImportCanceled(error), 'a signal that is already aborted is a cancel')
    await assertClean('pre-aborted')
    ok('an already aborted signal is a cancel and never connects')
  }

  await stillWorks('final')
  assert.deepEqual(uncaught, [], 'no uncaught exception anywhere in this script')
  if (failures.length > 0) throw new Error(`${failures.length} failed: ${failures.join('; ')}`)
} catch (e) {
  // This script listens for uncaughtException itself, so a failure must end the process here (a rejected top-level await would be swallowed).
  console.error('\nFAILED:', e instanceof Error ? e.message : String(e))
  process.exitCode = 1
} finally {
  for (const s of sockets) s.destroy()
  await new Promise((r) => tcp.close(r))
  await rm(root, { recursive: true, force: true })
}
if (process.exitCode) process.exit(process.exitCode)
console.log('\nall malformed-server checks passed')
process.exit(0)
