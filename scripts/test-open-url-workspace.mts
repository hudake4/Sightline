// Open data from a URL (#49) and the workspace: a `url` dataset source is saved verbatim, reopens by downloading again,
// shares pins / shared filters / joins with files, stays in "Not loaded" with a reason when the download fails, and a build
// from before this feature keeps the entry untouched. Loopback server and real DuckDB.
// node --experimental-strip-types --no-warnings scripts/test-open-url-workspace.mts
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { mkdtemp, rm } from 'node:fs/promises'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { register } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

// The sources import each other without extensions (bundler style); teach plain node to find the .ts files.
register(
  'data:text/javascript,' +
    encodeURIComponent(`export async function resolve(s, c, next) {
      try { return await next(s, c) } catch (e) { if (s.startsWith('.')) return next(s + '.ts', c); throw e }
    }`)
)

const repo = fileURLToPath(new URL('..', import.meta.url))
const sample = join(repo, 'sample-data', 'retail-orders.csv')
const root = await mkdtemp(join(tmpdir(), 'sl-open-url-ws-'))
const scratch = join(root, 'tmp')
mkdirSync(scratch)
for (const v of ['TEMP', 'TMP', 'TMPDIR']) process.env[v] = scratch

const ws = await import('../src/shared/workspace.ts')
const files = await import('../src/main/workspaceFile.ts')
const db = await import('../src/main/db.ts')
const joins = await import('../src/main/join.ts')
const jk = await import('../src/shared/join.ts')
const sf = await import('../src/renderer/src/lib/sharedFilters.ts')
const st = await import('../src/renderer/src/lib/workspaceState.ts')
const { defaultSpec, pinMatches, pinSource } = await import('../src/renderer/src/lib/state.ts')
const { openUrlDataset, urlCleanupsSettled } = await import('../src/main/openUrl.ts')

let checks = 0
const ok = async (name: string, fn: () => void | Promise<void>): Promise<void> => {
  await fn()
  checks++
  console.log('ok  ', name)
}

// ---- a loopback server with two small files that can be switched off ----
const ORDERS = 'order_id,region,sales\n' + Array.from({ length: 30 }, (_, i) => `${i + 1},${['West', 'East'][i % 2]},${i + 10}`).join('\n') + '\n'
const CUSTOMERS = 'order_id,customer\n' + Array.from({ length: 30 }, (_, i) => `${i + 1},c${i % 5}`).join('\n') + '\n'
let down = false
let requests: string[] = []
const server = createServer((req, res) => {
  requests.push(req.url ?? '')
  const path = (req.url ?? '').split('?')[0]
  const body = path === '/orders.csv' ? ORDERS : path === '/customers.csv' ? CUSTOMERS : null
  if (down || body === null) {
    res.writeHead(404, { 'Content-Type': 'text/plain' })
    return res.end('no')
  }
  res.writeHead(200, { 'Content-Type': 'text/csv', 'Content-Length': String(Buffer.byteLength(body)) })
  res.end(body)
})
await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
const policy = { allowLoopbackHttp: true }
const loadUrl = (url: string) => openUrlDataset(url, policy)
// Query string, upper case and a fragment: all of it must survive untouched.
const ORDERS_URL = `${base}/orders.csv?Token=AbC123&sig=a%2Fb#Top`
const CUSTOMERS_URL = `${base}/customers.csv`

const spec = { chart: 'bar', x: 'region', y: 'sales', timeBin: 'month', agg: 'sum', filters: [{ field: 'region', op: 'in', values: ['West'] }], limit: 30 }
const wsDir = join(root, 'ws')
mkdirSync(wsDir)
const file = join(wsDir, 'saved.sightline')
const source = {
  format: 'sightline-workspace',
  version: 1,
  futureTopLevel: { keep: true },
  activeDataset: 'd2',
  datasets: [
    { id: 'd1', source: { kind: 'file', path: sample }, spec },
    { id: 'd2', source: { kind: 'url', url: ORDERS_URL, futureOption: 'Q2' }, spec, label: 'Orders (web)' },
    { id: 'd3', source: { kind: 'url', url: CUSTOMERS_URL } }
  ],
  pins: [
    { id: 'p1', title: 'Sales by region (web)', dataset: 'd2', spec },
    { id: 'p2', title: 'Local', dataset: 'd1', spec }
  ]
}

async function openFile(path: string, loader = loadUrl) {
  const { workspace, warnings, found } = await files.loadWorkspaceFile(path)
  const entries = await files.loadEntries(workspace, found, undefined, loader)
  return { file: path, restored: false, workspace, warnings, entries }
}

try {
  // ---- format ----
  await ok('AC-49.5 format: a url source is kept verbatim and everything unknown round-trips', () => {
    const r = ws.validateWorkspace(source)
    assert.equal(r.warnings.length, 0, r.warnings.join('\n'))
    assert.deepEqual(r.workspace.datasets[1].source, { kind: 'url', url: ORDERS_URL, futureOption: 'Q2' })
    assert.equal(r.workspace.datasets[1].label, 'Orders (web)')
    assert.deepEqual(r.workspace.futureTopLevel, { keep: true })
    assert.ok(ws.isUrlSource(r.workspace.datasets[1].source) && !ws.isFileSource(r.workspace.datasets[1].source))
    const again = ws.parseWorkspace(ws.serializeWorkspace(r.workspace))
    assert.deepEqual(again.workspace, r.workspace)
  })
  await ok('AC-49.5 format: a url source without an address is skipped with a warning, the rest is kept', () => {
    const r = ws.validateWorkspace({ ...source, datasets: [...source.datasets, { id: 'bad', source: { kind: 'url' } }, { id: 'bad2', source: { kind: 'url', url: '' } }] })
    assert.deepEqual(r.workspace.datasets.map((d) => d.id), ['d1', 'd2', 'd3'])
    assert.equal(r.warnings.filter((w) => /web address is missing/.test(w)).length, 2)
  })
  await ok('relativizing paths leaves a url source alone', () => {
    const r = ws.validateWorkspace(source).workspace
    const rel = files.relativizeWorkspace(r, file)
    assert.deepEqual(rel.datasets[1].source, r.datasets[1].source)
    assert.deepEqual(files.absolutizeWorkspace(rel, file).workspace.datasets[1].source, r.datasets[1].source)
    assert.deepEqual(files.absolutizeWorkspace(rel, file).found, { d1: true }, 'only files are looked for on disk')
  })

  // ---- open: the url entries are downloaded, files imported, pins and shared filters line up ----
  writeFileSync(file, JSON.stringify(source))
  requests = []
  const opened = await openFile(file)
  await ok('AC-49.5 reopen: a saved URL is downloaded again and becomes a dataset under the address', () => {
    assert.deepEqual(opened.entries.map((e) => e.status), ['loaded', 'loaded', 'loaded'])
    assert.equal(requests.length, 2, 'one download for each URL dataset: ' + requests.join(' '))
    assert.ok(requests.includes('/orders.csv?Token=AbC123&sig=a%2Fb'), 'the query string is sent, the fragment is not')
    const web = opened.entries[1].dataset!
    assert.equal(web.path, ORDERS_URL, 'the dataset path is the address as saved')
    assert.equal(web.name, 'orders.csv')
    assert.equal(web.rowCount, 30)
    assert.equal(opened.entries[2].dataset!.name, 'customers.csv')
  })
  const state = st.fromOpened(opened as never, defaultSpec).state
  await ok('AC-49.5 pins and shared filters of a URL dataset behave as for a file', () => {
    const web = state.datasets.find((d) => d.path === ORDERS_URL)!
    const local = state.datasets.find((d) => d.name === 'retail-orders.csv')!
    const pin = state.pins.find((p) => 'title' in p && p.title.startsWith('Sales'))! as { path: string; sheet?: string; title: string }
    assert.equal(pin.path, ORDERS_URL, 'a pin on a URL dataset is keyed by the address')
    assert.ok(pinMatches(pin, web), 'the pin finds its dataset')
    assert.ok(!pinMatches(pin, local))
    assert.ok(!pinMatches({ path: ORDERS_URL.toLowerCase() }, web), 'addresses are compared exactly')
    assert.equal(sf.sharedKey(web), ORDERS_URL, 'shared filters are keyed by the address')
    assert.equal(jk.sourceKey(web), ORDERS_URL)
    assert.equal(pinSource(pin), 'orders.csv', 'the label of a pin that needs the dataset is the file part, not the whole address')
    assert.equal(jk.sourceLabel(ORDERS_URL), 'orders.csv', 'a #fragment is not mistaken for an Excel sheet')
    assert.equal(st.samePath(ORDERS_URL, ORDERS_URL), true)
    assert.equal(st.samePath(ORDERS_URL, ORDERS_URL.toUpperCase()), false)
    assert.equal(st.samePath('https://x.org/a\\b.csv', 'https://x.org/a/b.csv'), false)
    assert.equal(state.specs[web.id].filters[0].field, 'region')
  })
  const resaved = join(wsDir, 'resaved.sightline')
  await ok('AC-49.5 save: the address is written verbatim, never made relative or absolute', async () => {
    const out = st.toWorkspace(state)
    await files.saveWorkspaceFile(out, resaved)
    const json = JSON.parse(readFileSync(resaved, 'utf8'))
    const d2 = json.datasets.find((d: { id: string }) => d.id === 'd2')
    assert.deepEqual(d2.source, { kind: 'url', url: ORDERS_URL, futureOption: 'Q2' }, 'same address, same unknown fields')
    assert.equal(d2.label, 'Orders (web)')
    assert.equal(json.datasets.find((d: { id: string }) => d.id === 'd3').source.url, CUSTOMERS_URL)
    const local = json.datasets.find((d: { id: string }) => d.id === 'd1')
    assert.equal(local.source.kind, 'file')
    assert.ok(!('absolutePath' in d2.source), 'no absolutePath on a URL')
    assert.equal(json.pins.find((p: { id: string }) => p.id === 'p1').dataset, 'd2')
    assert.deepEqual(json.futureTopLevel, { keep: true })
    // The autosave form keeps it too.
    const session = join(wsDir, 'session.sightline')
    await files.saveSessionFile({ ...out, session: { file: null } }, session)
    assert.equal(JSON.parse(readFileSync(session, 'utf8')).datasets[1].source.url, ORDERS_URL)
  })
  await ok('AC-49.5 a dataset opened from the dialog (no workspace yet) is saved as a url source', async () => {
    const fresh = await loadUrl(CUSTOMERS_URL)
    const out = st.toWorkspace({ datasets: [fresh], specs: { [fresh.id]: defaultSpec(fresh) }, calcs: {}, pins: [{ id: 'q', title: 'T', path: CUSTOMERS_URL, spec }], unresolved: [], tab: 'explore', activeId: fresh.id, base: null })
    assert.deepEqual(out.datasets[0].source, { kind: 'url', url: CUSTOMERS_URL })
    assert.equal(out.pins[0] && 'dataset' in out.pins[0] ? out.pins[0].dataset : null, out.datasets[0].id)
    // Pins whose dataset is not open are kept against a bare url source, not a file path.
    const bare = st.toWorkspace({ datasets: [], specs: {}, calcs: {}, pins: [{ id: 'q', title: 'T', path: CUSTOMERS_URL, spec }], unresolved: [], tab: 'dashboard', activeId: null, base: null })
    assert.deepEqual(bare.datasets[0].source, { kind: 'url', url: CUSTOMERS_URL })
    await db.closeDataset(fresh.id)
  })

  // ---- joins on URL datasets ----
  await ok('a join of two URL datasets is rebuilt by address, like one of files', async () => {
    const a = state.datasets.find((d) => d.path === ORDERS_URL)!
    const b = state.datasets.find((d) => d.path === CUSTOMERS_URL)!
    const j = await joins.createJoin({ type: 'inner', left: jk.sourceKey(a), right: jk.sourceKey(b), keys: [{ left: 'order_id', right: 'order_id' }] })
    assert.equal(j.rowCount, 30)
    assert.equal(j.name, 'orders + customers (inner join)')
    await db.closeDataset(j.id)
  })

  // ---- a failing download leaves the entry under "Not loaded" with the reason ----
  down = true
  const failed = await openFile(file)
  const failedState = st.fromOpened(failed as never, defaultSpec).state
  await ok('AC-49.5 failed download: the entry stays in the workspace as not loaded, with a clear reason; the rest opens', () => {
    assert.deepEqual(failed.entries.map((e) => e.status), ['loaded', 'error', 'error'])
    assert.match(failed.entries[1].message!, /not found \(404\)/)
    assert.equal(failedState.datasets.length, 1, 'the local file is open')
    assert.equal(failedState.unresolved.length, 2)
    const u = failedState.unresolved.find((x) => st.refOf(x.entry) === ORDERS_URL)!
    assert.equal(u.status, 'error')
    assert.ok(ws.isUrlSource(u.entry.source) && !ws.isFileSource(u.entry.source), 'nothing to Locate: a URL is not a file')
    assert.deepEqual(u.entry.source, { kind: 'url', url: ORDERS_URL, futureOption: 'Q2' })
  })
  await ok('AC-49.5 saving while not loaded keeps the URL entry and its pin untouched', () => {
    const out = st.toWorkspace(failedState)
    assert.deepEqual(out.datasets.find((d) => d.id === 'd2')!.source, { kind: 'url', url: ORDERS_URL, futureOption: 'Q2' })
    assert.equal(out.datasets.find((d) => d.id === 'd2')!.label, 'Orders (web)')
    assert.equal(out.pins.find((p) => p.id === 'p1')!['dataset'], 'd2')
    const pin = failedState.pins.find((p) => 'title' in p && p.title.startsWith('Sales'))! as { path: string }
    assert.equal(pin.path, ORDERS_URL, 'the pin still names the address, so the dashboard can say what it needs')
  })
  down = false
  await ok('AC-49.5 "Try again": the same address loaded later is adopted by its waiting entry (chart and pins come back)', async () => {
    const ds = await loadUrl(ORDERS_URL)
    const waiting = failedState.unresolved.find((x) => st.refOf(x.entry) === ORDERS_URL)!
    assert.equal(st.findWaiting(ds, failedState.unresolved), waiting, 'found without being told which entry')
    const a = st.adopt(ds, failedState.unresolved, failedState.pins, failedState.base, defaultSpec)
    assert.equal(a.unresolved.length, 1, 'the entry is no longer waiting')
    assert.equal(a.spec.x, 'region', 'its saved chart came back')
    assert.deepEqual(a.spec.filters, [{ field: 'region', op: 'in', values: ['West'] }])
    const out = st.toWorkspace({ ...failedState, datasets: [...failedState.datasets, ds], specs: { ...failedState.specs, [ds.id]: a.spec }, unresolved: a.unresolved, pins: a.pins, base: a.base })
    assert.equal(out.datasets.filter((d) => d.source.kind === 'url' && d.source['url'] === ORDERS_URL).length, 1, 'one entry for the address, not two')
    assert.equal(out.datasets.find((d) => d.id === 'd2')!.source['futureOption'], 'Q2')
    await db.closeDataset(ds.id)
  })

  // ---- a build from before this feature (base commit) ----
  const OLD = '65515853d5119ba1d15af701c08cde29be6df390'
  const git = (args: string[], input?: Buffer) => spawnSync('git', args, { cwd: repo, maxBuffer: 1 << 28, input })
  const haveOld = git(['cat-file', '-e', `${OLD}^{commit}`]).status === 0
  if (!haveOld) {
    console.log(`skip  old-build check: commit ${OLD.slice(0, 7)} is not in this clone (shallow checkout?) or git is not available`)
  } else {
    // Run the real code of that commit on a workspace file that holds a url dataset.
    // Inside the repo (so DuckDB resolves from node_modules) but not under node_modules, where node will not strip types; out/ is ignored.
    const dest = join(repo, 'out', `oldbuild-${process.pid}`)
    rmSync(dest, { recursive: true, force: true })
    mkdirSync(dest, { recursive: true })
    const tar = git(['archive', '--format=tar', OLD, 'src/shared', 'src/main', 'src/renderer/src/lib'])
    assert.equal(tar.status, 0, String(tar.stderr))
    const x = spawnSync('tar', ['-xf', '-', '-C', dest], { input: tar.stdout })
    assert.equal(x.status, 0, String(x.stderr))
    try {
      const oldWs = await import(pathToFileURL(join(dest, 'src/shared/workspace.ts')).href)
      const oldFiles = await import(pathToFileURL(join(dest, 'src/main/workspaceFile.ts')).href)
      const oldSt = await import(pathToFileURL(join(dest, 'src/renderer/src/lib/workspaceState.ts')).href)
      await ok('AC-49.5 old build: a workspace with a URL dataset opens; the entry is "unsupported" (Not loaded), the rest loads', async () => {
        const loaded = await oldFiles.loadWorkspaceFile(file)
        assert.equal(loaded.workspace.datasets.length, 3, 'the file is not rejected')
        const entries = await oldFiles.loadEntries(loaded.workspace, loaded.found)
        assert.deepEqual(entries.map((e: { status: string }) => e.status), ['loaded', 'unsupported', 'unsupported'])
        assert.match(entries[1].message, /Needs a newer version of Sightline \(dataset source "url"\)/)
        const oldState = oldSt.fromOpened({ file, restored: false, workspace: loaded.workspace, entries, warnings: [] }, defaultSpec).state
        assert.equal(oldState.datasets.length, 1)
        assert.equal(oldState.unresolved.length, 2)
        // Saving from the old build writes the entries back exactly as they were (so nothing is lost by saving there).
        const out = oldSt.toWorkspace(oldState)
        const keep = (id: string) => out.datasets.find((d: { id: string }) => d.id === id)
        assert.deepEqual(keep('d2').source, { kind: 'url', url: ORDERS_URL, futureOption: 'Q2' })
        assert.deepEqual(keep('d3').source, { kind: 'url', url: CUSTOMERS_URL })
        assert.equal(keep('d2').label, 'Orders (web)')
        assert.ok(out.pins.some((p: { id: string; dataset: string }) => p.id === 'p1' && p.dataset === 'd2'), 'the pin on the URL dataset is kept')
        assert.deepEqual(out.futureTopLevel, { keep: true })
        // And the new build reads what the old build wrote.
        const back = ws.validateWorkspace(JSON.parse(oldWs.serializeWorkspace(out)))
        assert.equal(back.warnings.length, 0)
        assert.equal(back.workspace.datasets[1].source['url'], ORDERS_URL)
      })
    } finally {
      rmSync(dest, { recursive: true, force: true })
    }
  }

  await urlCleanupsSettled()
  assert.deepEqual(readdirSync(scratch), [], 'no temp download is left behind')
  console.log(`\n${checks} checks passed`)
} finally {
  await new Promise((r) => server.close(r))
  await rm(root, { recursive: true, force: true })
}
process.exit(0)
