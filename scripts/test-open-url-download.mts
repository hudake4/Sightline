// Open data from a URL (#49) against a loopback HTTP server and real DuckDB: CSV and Parquet import, every way a download can
// fail (404, refused, timeout, redirects, web page, over-size, ...) leaving nothing behind, and what the request carries.
// Only a server on 127.0.0.1 is ever contacted. node --experimental-strip-types scripts/test-open-url-download.mts
import assert from 'node:assert/strict'
import { createServer, type IncomingHttpHeaders, type IncomingMessage, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { mkdir, mkdtemp, readdir, rm, utimes, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { gzipSync } from 'node:zlib'
import * as db from '../src/main/db.ts'
import * as channels from '../src/main/queryChannels.ts'
import { isBlockedHostError, resolveVetted, vettedLookup, type ResolveHost } from '../src/main/hostGuard.ts'
import { openUrlDataset, sweepStaleDownloads, TEMP_PREFIX, UrlImportError, urlCleanupsSettled, type OpenUrlOptions } from '../src/main/openUrl.ts'
import { isImportCanceled, type ImportProgress } from '../src/shared/import.ts'

const ok = (label: string): void => console.log('ok  ', label)
const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))
const sql = (p: string): string => p.replace(/\\/g, '/')

// Downloads use os.tmpdir(); point it at a private folder so "no temp file left behind" can be asserted exactly.
const root = await mkdtemp(join(tmpdir(), 'sl-open-url-'))
const scratch = join(root, 'tmp')
await mkdir(scratch)
for (const v of ['TEMP', 'TMP', 'TMPDIR']) process.env[v] = scratch
assert.equal(tmpdir(), scratch)

const CSV = 'order_id,region,sales,order_date\n' + Array.from({ length: 200 }, (_, i) => `${i + 1},${['West', 'East', 'North'][i % 3]},${(i * 7) % 100 + 0.5},2024-0${(i % 9) + 1}-1${i % 9}`).join('\n') + '\n'
const parquetFile = join(root, 'orders.parquet')
await db.run(`COPY (SELECT i AS order_id, ['West','East','North'][1 + i % 3] AS region, (i * 7 % 100)::DOUBLE AS sales FROM range(500) t(i)) TO '${sql(parquetFile)}' (FORMAT parquet)`)
const { readFile } = await import('node:fs/promises')
const PARQUET = await readFile(parquetFile)

let seen: IncomingHttpHeaders[] = []
const sockets = new Set<import('node:net').Socket>()
const server = createServer((req: IncomingMessage, res: ServerResponse) => {
  seen.push(req.headers)
  const url = new URL(req.url ?? '/', 'http://x')
  const send = (status: number, type: string | null, body: string | Buffer, extra: Record<string, string> = {}): void => {
    res.writeHead(status, { ...(type ? { 'Content-Type': type } : {}), 'Content-Length': String(Buffer.byteLength(body)), ...extra })
    res.end(body)
  }
  switch (url.pathname) {
    case '/orders.csv':
      return send(200, 'text/csv', CSV)
    case '/Sales%20Report.csv':
    case '/Sales Report.csv':
      return send(200, 'text/csv', CSV)
    case '/orders.parquet':
      return send(200, 'application/octet-stream', PARQUET)
    case '/export': // no extension, type from Content-Type
      return send(200, 'text/csv; charset=utf-8', CSV)
    case '/api/data': // json
      return send(200, 'application/json', JSON.stringify([{ a: 1, b: 'x' }, { a: 2, b: 'y' }]))
    case '/plain': // vague type and no extension
      return send(200, 'text/plain', CSV)
    case '/missing.csv':
      return send(404, 'text/html', '<html>Not found</html>')
    case '/private.csv':
      return send(403, 'text/plain', 'no')
    case '/boom.csv':
      return send(503, 'text/plain', 'down')
    case '/page.csv': // 200 but a web page: Content-Type says so
      return send(200, 'text/html; charset=utf-8', '<!doctype html><html><body>Please sign in</body></html>')
    case '/sneaky.csv': // 200, honest-looking type, but the body is a web page
      return send(200, 'text/csv', '<!DOCTYPE html>\n<html><head><title>Login</title></head><body>' + 'x'.repeat(600) + '</body></html>')
    case '/fake.parquet':
      return send(200, 'application/octet-stream', 'this is not parquet at all, just some text that goes on and on for a while to pass the sniff size ' + 'z'.repeat(500))
    case '/corrupt.parquet': // starts like Parquet, DuckDB cannot read it
      return send(200, 'application/octet-stream', Buffer.concat([Buffer.from('PAR1'), Buffer.from('garbage'.repeat(100))]))
    case '/packed.csv':
      return send(200, 'text/csv', Buffer.from([0x1f, 0x8b, 8, 0, 0, 0, 0, 0, 0, 3, 1, 2, 3, 4]))
    case '/binary.csv':
      return send(200, 'text/csv', Buffer.from(Array.from({ length: 700 }, (_, i) => (i % 7 === 0 ? 0 : 65 + (i % 20)))))
    case '/empty.csv':
      return send(200, 'text/csv', '')
    case '/book': // an Excel workbook behind an extensionless link
      return send(200, 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'PK')
    case '/large.csv': // announces more than the test limit
      return send(200, 'text/csv', 'a,b\n' + '1,2\n'.repeat(2000))
    case '/chunked-large.csv': { // no Content-Length: the limit is found while streaming
      res.writeHead(200, { 'Content-Type': 'text/csv' })
      res.write('a,b\n')
      const t = setInterval(() => (res.destroyed ? clearInterval(t) : res.write('1,2\n'.repeat(500))), 10)
      res.on('close', () => clearInterval(t))
      return
    }
    case '/redirect': // relative redirect to a good file
      return send(302, null, '', { Location: '/orders.csv' })
    case '/redirect-chain': // two hops, the file type is learned at the end
      return send(301, null, '', { Location: '/redirect2' })
    case '/redirect2':
      return send(307, null, '', { Location: '/export' })
    case '/to-http':
      return send(302, null, '', { Location: 'http://example.com/data.csv' })
    case '/to-ftp':
      return send(302, null, '', { Location: 'ftp://example.com/data.csv' })
    case '/to-js':
      return send(302, null, '', { Location: 'javascript:alert(1)' })
    case '/to-creds':
      return send(302, null, '', { Location: `http://user:pw@127.0.0.1:${(server.address() as AddressInfo).port}/orders.csv` })
    case '/to-private-name': // a name that the test's stub DNS resolves to 10.0.0.5
      return send(302, null, '', { Location: `http://inside.localhost:${(server.address() as AddressInfo).port}/orders.csv` })
    case '/encoded.csv': // the server applies a Content-Encoding although we asked for identity: it is undone
      return send(200, 'text/csv', gzipSync(CSV), { 'Content-Encoding': 'gzip' })
    case '/bomb.csv': // 800 KB of text in a few KB: the limit counts decoded bytes
      return send(200, 'text/csv', gzipSync('a,b\n' + '1,2\n'.repeat(200_000)), { 'Content-Encoding': 'gzip' })
    case '/to-nowhere':
      return send(302, null, '')
    case '/loop':
      return send(302, null, '', { Location: '/loop' })
    case '/hang-headers': // accepts the connection and never answers
      return
    case '/hang-body': { // sends headers and a first piece, then stalls
      res.writeHead(200, { 'Content-Type': 'text/csv' })
      res.write('a,b\n1,2\n'.repeat(80))
      return
    }
    case '/slow.csv': { // 40 KB in 80 pieces, announced length: progress with a percentage and a window to cancel in
      const body = 'a,b\n' + '1,2\n'.repeat(10_000)
      res.writeHead(200, { 'Content-Type': 'text/csv', 'Content-Length': String(Buffer.byteLength(body)) })
      let at = 0
      const t = setInterval(() => {
        if (res.destroyed || at >= body.length) return clearInterval(t), res.end()
        res.write(body.slice(at, at + 500))
        at += 500
      }, 25)
      res.on('close', () => clearInterval(t))
      return
    }
    case '/slow-unknown.csv': { // the same without Content-Length: progress stays indeterminate
      res.writeHead(200, { 'Content-Type': 'text/csv' })
      const body = 'a,b\n' + '1,2\n'.repeat(10_000)
      let at = 0
      const t = setInterval(() => {
        if (res.destroyed || at >= body.length) return clearInterval(t), res.end()
        res.write(body.slice(at, at + 500))
        at += 500
      }, 25)
      res.on('close', () => clearInterval(t))
      return
    }
    default:
      return send(404, 'text/plain', 'nope')
  }
})
server.on('connection', (s) => {
  sockets.add(s)
  s.on('close', () => sockets.delete(s))
})
await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
const policy = { allowLoopbackHttp: true }
const open = (path: string, extra: Partial<OpenUrlOptions> = {}, replaceId?: string) => openUrlDataset(`${base}${path}`, { ...policy, ...extra }, replaceId)

const objects = async (): Promise<string[]> => [
  ...(await db.run('SELECT table_name n FROM duckdb_tables()')).map((r) => String(r.n)),
  ...(await db.run('SELECT view_name n FROM duckdb_views() WHERE NOT internal')).map((r) => String(r.n))
]
const known = { datasets: db.loadedDatasets().map((d) => d.id).sort(), objects: (await objects()).sort() }
/** AC-49.3: a failure leaves no dataset, no table and no temp folder, and no connection or channel is stuck. */
async function assertClean(label: string): Promise<void> {
  await db.importsSettled()
  await urlCleanupsSettled()
  assert.deepEqual(db.loadedDatasets().map((d) => d.id).sort(), known.datasets, `${label}: no new dataset`)
  assert.deepEqual((await objects()).sort(), known.objects, `${label}: no leftover table or view`)
  assert.deepEqual(await readdir(scratch), [], `${label}: no leftover temp file or folder`)
  assert.equal(channels.inFlight(), 0, `${label}: nothing in flight`)
  assert.equal(channels.activeChannels(), 0, `${label}: no channel left`)
}
async function rejects(label: string, p: Promise<unknown>, message: RegExp): Promise<void> {
  const e = await p.then(
    () => undefined,
    (err: unknown) => err
  )
  assert.ok(e instanceof UrlImportError, `${label}: a UrlImportError, got ${String(e)}`)
  assert.match(e.message, message, label)
  assert.ok(!e.message.includes(base), `${label}: the message does not repeat the full address`)
  await assertClean(label)
  ok(`${label} -> "${e.message}"`)
}

try {
  // --- AC-49.2: CSV and Parquet become datasets that profile() and chart() can use -----------------------------------------
  {
    const ds = await open('/orders.csv?token=abc#part')
    assert.equal(ds.name, 'orders.csv', 'name is the file part of the path')
    assert.equal(ds.path, `${base}/orders.csv?token=abc#part`, 'path is the address, verbatim')
    assert.equal(ds.rowCount, 200)
    assert.deepEqual(ds.columns.slice(0, 4).map((c) => c.name), ['order_id', 'region', 'sales', 'order_date'], 'the columns of the file (text-code columns may follow)')
    const profile = await db.profile(ds.id)
    assert.equal(profile.rowCount, 200)
    assert.ok(profile.columns.length === 4)
    const chart = await db.chart({ datasetId: ds.id, chart: 'bar', x: 'region', y: 'sales', agg: 'sum', timeBin: 'month', filters: [], limit: 30 })
    assert.equal(chart.rows.length, 3, 'one bar per region')
    await assertCleanKeeping('csv', [ds.id])
    await db.closeDataset(ds.id)
    ok('AC-49.2 CSV: imports, profile() and chart() work, name = file part, path = the address')
  }
  {
    const ds = await open('/orders.parquet')
    assert.equal(ds.name, 'orders.parquet')
    assert.equal(ds.rowCount, 500)
    const chart = await db.chart({ datasetId: ds.id, chart: 'bar', x: 'region', y: 'sales', agg: 'avg', timeBin: 'month', filters: [], limit: 30 })
    assert.equal(chart.rows.length, 3)
    assert.equal((await db.profile(ds.id)).rowCount, 500)
    await db.closeDataset(ds.id)
    ok('AC-49.2 Parquet (served as application/octet-stream): imports, profile() and chart() work')
  }
  {
    const named = await open('/Sales%20Report.csv')
    assert.equal(named.name, 'Sales Report.csv', 'a percent-encoded name is decoded')
    await db.closeDataset(named.id)
    const noExt = await open('/export?format=csv')
    assert.equal(noExt.name, 'export')
    assert.equal(noExt.rowCount, 200, 'type from Content-Type when the path has no extension')
    await db.closeDataset(noExt.id)
    const json = await open('/api/data')
    assert.equal(json.rowCount, 2)
    await db.closeDataset(json.id)
    const viaRedirect = await open('/redirect-chain')
    assert.equal(viaRedirect.rowCount, 200, 'two redirects, then Content-Type decides')
    assert.equal(viaRedirect.path, `${base}/redirect-chain`, 'the dataset keeps the address that was entered, not where it redirected')
    assert.equal(viaRedirect.name, 'redirect-chain')
    await db.closeDataset(viaRedirect.id)
    const relative = await open('/redirect')
    assert.equal(relative.rowCount, 200)
    await db.closeDataset(relative.id)
    await assertClean('variants')
    ok('AC-49.2 variants: percent-encoded name, Content-Type fallback, JSON, redirects followed (relative and chained)')
  }

  // --- AC-49.3: failures give a specific message and leave nothing behind ---------------------------------------------
  await rejects('404', open('/missing.csv'), /not found \(404\)/)
  await rejects('403', open('/private.csv'), /does not allow access \(403\).*no passwords or cookies/)
  await rejects('503', open('/boom.csv'), /had a problem \(503\)/)
  {
    // A port nobody listens on: bind and release one.
    const dead = createServer()
    await new Promise<void>((r) => dead.listen(0, '127.0.0.1', r))
    const port = (dead.address() as AddressInfo).port
    await new Promise<void>((r) => dead.close(() => r()))
    await rejects('connection refused', openUrlDataset(`http://127.0.0.1:${port}/a.csv`, policy), /refused the connection/)
  }
  await rejects('no answer in time (timeout)', open('/hang-headers', { limits: { timeoutMs: 400 } }), /did not answer within 400 ms/)
  await rejects('stalled mid-download (idle timeout)', open('/hang-body', { limits: { timeoutMs: 400 } }), /stalled: no data from .* for 400 ms/)
  await rejects('redirect to http (non-https)', open('/to-http'), /redirected to a non-https address \(http:\/\/example\.com\)/)
  await rejects('redirect to ftp', open('/to-ftp'), /redirected to a non-https address \(ftp:\/\/example\.com\)/)
  await rejects('redirect to javascript:', open('/to-js'), /redirected to a non-https address \(javascript:\)/)
  await rejects('redirect with credentials', open('/to-creds'), /redirected to an address that cannot be opened: Remove the user name and password/)
  await rejects('redirect without Location', open('/to-nowhere'), /redirected without saying where/)
  await rejects('redirect loop (hop limit)', open('/loop'), /Too many redirects \(more than 5\)/)
  await rejects('HTML page by Content-Type', open('/page.csv'), /web page instead of a data file/)
  await rejects('HTML page behind an honest-looking type', open('/sneaky.csv'), /web page instead of a data file/)
  await rejects('text that is not Parquet', open('/fake.parquet'), /not a Parquet file/)
  await rejects('Parquet that DuckDB cannot read', open('/corrupt.parquet'), /downloaded but could not be read as PARQUET/)
  await rejects('gzip data', open('/packed.csv'), /compressed \(gzip\)/)
  await rejects('binary data', open('/binary.csv'), /looks binary/)
  await rejects('empty file', open('/empty.csv'), /empty file/)
  await rejects('Excel workbook (by Content-Type)', open('/book'), /Excel workbooks cannot be opened from a web address/)
  await rejects('Excel workbook (by extension, before any request)', open('/a.xlsx'), /Excel workbooks cannot be opened/)
  await rejects('vague type and no extension', open('/plain'), /cannot tell what kind of file/)
  await rejects('over-size, announced', open('/large.csv', { limits: { maxBytes: 1000 } }), /too large: 8 KB \(the limit is 1000 B\)/)
  await rejects('over-size, found while streaming', open('/chunked-large.csv', { limits: { maxBytes: 3000 } }), /too large: more than 3 KB/)
  await rejects('http is not accepted without the test policy', openUrlDataset(`${base}/orders.csv`), /Only https/)
  await rejects('loopback https is not accepted without the test policy', openUrlDataset('https://127.0.0.1/orders.csv'), /private network/)
  await rejects('credentials in the address', openUrlDataset('http://user:pw@127.0.0.1:1/a.csv', policy), /user name and password/)

  // --- AC-49.4: what the request carries, and where it goes -----------------------------------------------------------------
  {
    seen = []
    const ds = await open('/redirect', { /* two requests: /redirect, /orders.csv */ })
    await db.closeDataset(ds.id)
    assert.equal(seen.length, 2, 'the redirect was followed with a second request')
    const allowed = new Set(['host', 'connection', 'user-agent', 'accept', 'accept-encoding', 'accept-language', 'sec-fetch-mode'])
    for (const h of seen) {
      for (const name of Object.keys(h)) assert.ok(allowed.has(name), `unexpected request header "${name}"`)
      for (const forbidden of ['cookie', 'authorization', 'proxy-authorization', 'referer', 'origin', 'x-api-key']) assert.equal(h[forbidden], undefined, forbidden)
      assert.equal(h['user-agent'], 'Sightline', 'a generic User-Agent, no version or system')
      assert.equal(h['accept-encoding'], 'identity')
    }
    // The address itself (path and query) is the only thing that is sent; nothing about this computer.
    const text = JSON.stringify(seen)
    for (const secret of [process.env['USERNAME'] ?? '\u0000', process.env['USERPROFILE'] ?? '\u0000', root, tmpdir(), process.cwd()]) assert.ok(!text.includes(secret), `request leaks ${secret}`)
    await assertClean('headers')
    ok('AC-49.4 request carries only Host/User-Agent/Accept*: no cookie, Authorization, Referer or local data')
  }
  {
    // A cookie set by the server is never sent back, and credentials in the address are refused before any request.
    seen = []
    const before = seen.length
    await assert.rejects(openUrlDataset(`http://user:pw@127.0.0.1:${(server.address() as AddressInfo).port}/orders.csv`, policy), /user name and password/)
    assert.equal(seen.length, before, 'nothing was requested')
    ok('AC-49.4 an address with credentials never reaches the network')
  }
  {
    // Redirect hop limit is configurable only in tests; the shipped limit is 5 (see the loop test above).
    seen = []
    await assert.rejects(open('/loop'), /Too many redirects/)
    assert.equal(seen.length, 6, 'the first request plus 5 redirects, then it stops')
    ok('AC-49.4 redirects are limited to 5 hops')
  }

  {
    const ds = await open('/encoded.csv')
    assert.equal(ds.rowCount, 200)
    await db.closeDataset(ds.id)
    await rejects('Content-Encoding bomb (decoded bytes are counted)', open('/bomb.csv', { limits: { maxBytes: 10_000 } }), /too large: more than 10 KB/)
    ok('a Content-Encoding the server applied anyway is undone; its decoded size is what the limit counts')
  }

  // --- D-16a: a name is judged by what it RESOLVES to (stub DNS: no real lookup, no internet), on every hop ----------------------
  {
    const port = (server.address() as AddressInfo).port
    const calls: string[] = []
    const dns = (table: Record<string, string[]>): ResolveHost => async (host) => {
      calls.push(host)
      return (table[host] ?? []).map((address) => ({ address, family: address.includes(':') ? 6 : 4 }))
    }
    const before = (): number => (seen = []).length
    const refusedBy = async (label: string, table: Record<string, string[]>, url: string): Promise<void> => {
      before()
      calls.length = 0
      await rejects(label, openUrlDataset(url, { resolve: dns(table) }), /^That address points to this computer or a private network\./)
      assert.equal(seen.length, 0, `${label}: the server was never contacted`)
      assert.deepEqual(calls, [new URL(url).hostname], `${label}: the name was resolved exactly once`)
    }
    const at = (host: string): string => `https://${host}:${port}/orders.csv`
    // Production policy (no test injection): the server below is plain http on loopback, so a connection could only ever fail with
    // "closed"/"refused"; the exact refusal message and zero server hits prove the address was vetted before connecting.
    await refusedBy('a public-looking name that resolves to 127.0.0.1', { 'data.example.org': ['127.0.0.1'] }, at('data.example.org'))
    await refusedBy('a public name with a public AND a private address', { 'mixed.example.org': ['93.184.216.34', '10.0.0.7'] }, at('mixed.example.org'))
    await refusedBy('a name that resolves to cloud metadata 169.254.169.254', { 'meta.example.org': ['169.254.169.254'] }, at('meta.example.org'))
    await refusedBy('a name that resolves to ::1', { 'six.example.org': ['::1'] }, at('six.example.org'))
    await refusedBy('a name that resolves to IPv4-mapped ::ffff:127.0.0.1', { 'mapped.example.org': ['::ffff:7f00:1'] }, at('mapped.example.org'))
    await refusedBy('a name that resolves to a ULA fd00::1', { 'ula.example.org': ['fd00::1'] }, at('ula.example.org'))
    await refusedBy('a name that resolves to 192.168.1.1', { 'lan.example.org': ['192.168.1.1'] }, at('lan.example.org'))
    await refusedBy('a name that resolves to carrier-grade NAT 100.64.0.1', { 'cgnat.example.org': ['100.64.0.1'] }, at('cgnat.example.org'))
    await refusedBy('a name that resolves to 0.0.0.0', { 'zero.example.org': ['0.0.0.0'] }, at('zero.example.org'))
    await refusedBy('a name that resolves to multicast 224.0.0.1', { 'multi.example.org': ['224.0.0.1'] }, at('multi.example.org'))
    ok('D-16a names that resolve to loopback/private/link-local/CGNAT/unspecified/multicast addresses are refused before any connection')

    // Spelling tricks never reach DNS or the network at all.
    for (const host of ['localhost.', 'LOCALHOST', '127.1', '0x7f.1', '2130706433', '[::1]', '[::ffff:127.0.0.1]', '169.254.169.254', '10.1.2.3', 'router']) {
      before()
      calls.length = 0
      await rejects(`spelling ${host}`, openUrlDataset(at(host), { resolve: dns({}) }), /^That address points to this computer or a private network\./)
      assert.equal(seen.length + calls.length, 0, `${host}: no request, no lookup`)
    }
    ok('D-16a trailing dot, case, 127.1, 0x7f.1, 2130706433, [::1], [::ffff:127.0.0.1], 169.254.169.254, 10.x and single-label names never connect')

    // A normal public answer is vetted and passed through unchanged (both address families, in order).
    const found = await resolveVetted('ok.example.org', dns({ 'ok.example.org': ['93.184.216.34', '2606:2800:220:1:248:1893:25c8:1946'] }))
    assert.deepEqual(found.map((a) => a.address), ['93.184.216.34', '2606:2800:220:1:248:1893:25c8:1946'])
    const lookup = vettedLookup(dns({ 'ok.example.org': ['93.184.216.34', '2606:2800:220:1:248:1893:25c8:1946'] }))
    const viaLookup = await new Promise<unknown>((res, rej) => lookup('ok.example.org', { all: true }, ((e: unknown, a: unknown) => (e ? rej(e) : res(a))) as never))
    assert.equal((viaLookup as { address: string }[]).length, 2, 'all vetted addresses are offered to the connection')
    const single = await new Promise<{ address: string; family: number }>((res, rej) => lookup('ok.example.org', {}, ((e: unknown, address: string, family: number) => (e ? rej(e) : res({ address, family }))) as never))
    assert.deepEqual(single, { address: '93.184.216.34', family: 4 })
    const v6only = await new Promise<{ address: string; family: number }>((res, rej) => lookup('ok.example.org', { family: 6 }, ((e: unknown, address: string, family: number) => (e ? rej(e) : res({ address, family }))) as never))
    assert.equal(v6only.family, 6)
    await assert.rejects(resolveVetted('gone.example.org', dns({})), (e: { code?: string }) => e.code === 'ENOTFOUND')
    await assert.rejects(resolveVetted('x.example.org', dns({ 'x.example.org': ['8.8.8.8', '192.168.0.9'] })), (e: unknown) => isBlockedHostError(e))
    ok('D-16a a public name with public addresses is allowed; lookups answer only with vetted addresses (family filter, ENOTFOUND, mixed refused)')

    // Test policy + stub DNS: the connection really goes to the vetted address, with the name as Host header, resolved once per hop.
    {
      const named = `http://pinned.localhost:${port}`
      before()
      calls.length = 0
      const ds = await openUrlDataset(`${named}/redirect`, { ...policy, resolve: dns({ 'pinned.localhost': ['127.0.0.1'] }) })
      await db.closeDataset(ds.id)
      assert.equal(seen.length, 2, 'the request and its redirect arrived')
      assert.ok(seen.every((h) => h.host === `pinned.localhost:${port}`), `Host is the name, not the address: ${seen.map((h) => h.host).join(', ')}`)
      assert.deepEqual(calls, ['pinned.localhost', 'pinned.localhost'], 'one lookup per hop; nothing is resolved again after the check')
      await assertClean('pinned')
      ok('D-16a the connection goes to the vetted address (Host = the name), one lookup per hop')
    }

    // Every redirect hop is vetted again: the first hop resolves to loopback (allowed only by the test policy), the second to 10.0.0.5.
    {
      before()
      calls.length = 0
      await rejects(
        'redirect from an allowed host to a name that resolves to a private address',
        openUrlDataset(`http://start.localhost:${port}/to-private-name`, { ...policy, resolve: dns({ 'start.localhost': ['127.0.0.1'], 'inside.localhost': ['10.0.0.5'] }) }),
        /^start\.localhost:\d+ redirected to an address that cannot be opened: That address points to this computer or a private network\./
      )
      assert.equal(seen.length, 1, 'only the first hop was contacted')
      assert.deepEqual(calls, ['start.localhost', 'inside.localhost'], 'the second hop was resolved and refused')
      ok('D-16a redirects are vetted per hop on their resolved address')
    }
  }

  // --- cancel: during the download and during the import, with progress ---------------------------------------------------
  {
    const reports: ImportProgress[] = []
    const ds = await open('/slow.csv', { onProgress: (p) => void reports.push(p) })
    assert.equal(ds.rowCount, 10_000)
    const dl = reports.filter((p) => p.phase === 'downloading')
    assert.ok(dl.length >= 3, `progress while downloading (${dl.length} reports)`)
    assert.equal(dl[0].bytes, 0, 'the first report is at once, before any data')
    const fractions = dl.map((p) => p.fraction).filter((f): f is number => f !== null)
    assert.ok(fractions.length >= 2 && fractions.every((f, i) => i === 0 || f >= fractions[i - 1]) && fractions.every((f) => f >= 0 && f <= 1), 'fraction is monotonic within 0..1 when the size is announced')
    const bytesSeq = dl.map((p) => p.bytes ?? 0)
    assert.ok(bytesSeq.every((b, i) => i === 0 || b >= bytesSeq[i - 1]), 'bytes never go down')
    assert.equal(dl[dl.length - 1].bytes, 40_004, 'the last report has every byte')
    assert.equal(dl[dl.length - 1].totalBytes, 40_004)
    assert.ok(reports.some((p) => p.phase === 'reading') && reports.some((p) => p.phase === 'finishing'), 'the import phases follow the download')
    await db.closeDataset(ds.id)
    const unknown: ImportProgress[] = []
    const ds2 = await open('/slow-unknown.csv', { onProgress: (p) => void unknown.push(p) })
    assert.equal(ds2.rowCount, 10_000)
    const dl2 = unknown.filter((p) => p.phase === 'downloading')
    assert.ok(dl2.length >= 3 && dl2.every((p) => p.fraction === null), 'no announced size: indeterminate, never a percentage')
    assert.ok((dl2[dl2.length - 1].bytes ?? 0) > 0)
    await db.closeDataset(ds2.id)
    await assertClean('progress')
    ok('progress: bytes and a monotonic fraction when the size is announced, indeterminate when not, then the import phases')
  }
  {
    // Cancel while the bytes are still arriving.
    const ac = new AbortController()
    const started = performance.now()
    const p = open('/slow.csv', { signal: ac.signal }).then(
      () => ({ error: undefined as unknown }),
      (error: unknown) => ({ error })
    )
    await sleep(250)
    ac.abort()
    const res = await p
    assert.ok(isImportCanceled(res.error), `canceled, got ${String(res.error)}`)
    assert.ok(performance.now() - started < 1500, 'the cancel is prompt (a full download takes 2 s)')
    await assertClean('cancel during download')
    ok('cancel during the download: ImportCanceledError at once, connection dropped, nothing left')
  }
  {
    const ac = new AbortController()
    ac.abort()
    await assert.rejects(open('/orders.csv', { signal: ac.signal }), (e: unknown) => isImportCanceled(e))
    await assertClean('pre-aborted')
    ok('a signal that is already aborted never connects')
  }
  {
    // Cancel after the download, while DuckDB is reading (the temp file is removed once DuckDB lets go).
    const ac = new AbortController()
    const big = 'a,b\n' + '1,x\n'.repeat(5000)
    const bigServer = createServer((_req, res) => {
      res.writeHead(200, { 'Content-Type': 'text/csv', 'Content-Length': String(big.length) })
      res.end(big)
    })
    await new Promise<void>((r) => bigServer.listen(0, '127.0.0.1', r))
    const url = `http://127.0.0.1:${(bigServer.address() as AddressInfo).port}/d.csv`
    const reports: string[] = []
    const p = openUrlDataset(url, {
      ...policy,
      signal: ac.signal,
      onProgress: (e) => {
        reports.push(e.phase)
        if (e.phase === 'reading') ac.abort()
      }
    }).then(
      () => ({ error: undefined as unknown }),
      (error: unknown) => ({ error })
    )
    const res = await p
    assert.ok(isImportCanceled(res.error), `canceled while reading, got ${String(res.error)}`)
    await assertClean('cancel during import')
    await new Promise((r) => bigServer.close(r))
    ok('cancel during the import: ImportCanceledError, then the temp folder is removed once DuckDB stopped, no table left')
  }

  // --- the seam for Refresh (#50): same function, existing dataset id ----------------------------------------------------------
  {
    const first = await open('/orders.csv')
    const again = await open('/orders.csv', {}, first.id)
    assert.equal(again.id, first.id, 'the dataset id is kept')
    assert.equal(again.path, first.path)
    assert.equal(db.loadedDatasets().filter((d) => d.id === first.id).length, 1)
    await assert.rejects(open('/missing.csv', {}, first.id), /not found \(404\)/)
    assert.equal((await db.profile(first.id)).rowCount, 200, 'the old data is intact after a failed refresh')
    await db.closeDataset(first.id)
    await assertClean('refresh')
    ok('replaceId: re-downloading into an existing dataset id keeps the id and the old data when it fails')
  }

  // --- stale temp folders from a crash --------------------------------------------------------------------------------------
  {
    const stale = join(scratch, `${TEMP_PREFIX}old`)
    const fresh = join(scratch, `${TEMP_PREFIX}fresh`)
    const other = join(scratch, 'someone-elses-folder')
    for (const d of [stale, fresh, other]) {
      await mkdir(d)
      await writeFile(join(d, 'x'), 'x')
    }
    const old = new Date(Date.now() - 3 * 24 * 3600 * 1000)
    await utimes(stale, old, old)
    assert.equal(await sweepStaleDownloads(), 1)
    assert.deepEqual((await readdir(scratch)).sort(), [`${TEMP_PREFIX}fresh`, 'someone-elses-folder'].sort(), 'only our own, old folders are swept')
    await rm(fresh, { recursive: true })
    await rm(other, { recursive: true })
    ok('stale download folders (ours, older than a day) are swept; other folders and fresh ones are left')
  }
} finally {
  for (const s of sockets) s.destroy()
  await new Promise((r) => server.close(r))
  await rm(root, { recursive: true, force: true })
}

/** While a dataset is open, only its table may exist; the temp folder must already be gone. */
async function assertCleanKeeping(label: string, ids: string[]): Promise<void> {
  await db.importsSettled()
  assert.deepEqual(db.loadedDatasets().map((d) => d.id).sort(), [...known.datasets, ...ids].sort(), `${label}: only the new dataset`)
  assert.deepEqual(await readdir(scratch), [], `${label}: the downloaded file is already removed`)
}
console.log('\nall open-url download checks passed')
process.exit(0)
