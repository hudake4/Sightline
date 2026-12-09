// Refresh meets Open from URL (#50 + #49) and chart sort (#48): a dataset opened from a web address is downloaded again
// into the same id (progress and cancel through the import path), and a bar chart's sort survives a refresh.
// Real DuckDB and a loopback HTTP server on 127.0.0.1 only.   node --experimental-strip-types scripts/test-refresh-integration.mts
import assert from 'node:assert/strict'
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { mkdir, mkdtemp, readdir, rm } from 'node:fs/promises'
import { register } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

// The sources import each other without extensions (bundler style); teach plain node to find the .ts files.
register(
  'data:text/javascript,' +
    encodeURIComponent(`export async function resolve(s, c, next) {
      try { return await next(s, c) } catch (e) { if (s.startsWith('.')) return next(s + '.ts', c); throw e }
    }`)
)

// Downloads use os.tmpdir(); a private folder makes "no temp file left behind" exact.
const root = await mkdtemp(join(tmpdir(), 'sl-refresh-int-'))
const scratch = join(root, 'tmp')
await mkdir(scratch)
for (const v of ['TEMP', 'TMP', 'TMPDIR']) process.env[v] = scratch

const db = await import('../src/main/db.ts')
const calc = await import('../src/main/calcFields.ts')
const { refreshDataset } = await import('../src/main/refresh.ts')
const { openUrlDataset, urlCleanupsSettled } = await import('../src/main/openUrl.ts')
const cleaning = await import('../src/main/cleaning.ts')
const { canRefresh, cleaningIssues, fitSpecToColumns, refreshSource, summarizeRefresh } = await import('../src/shared/refresh.ts')
type ChartSpec = import('../src/shared/types.ts').ChartSpec
type RefreshResult = import('../src/shared/types.ts').RefreshResult
type ImportProgress = import('../src/shared/import.ts').ImportProgress

let checks = 0
const ok = (name: string): void => {
  checks++
  console.log('ok  ', name)
}
const good = (r: RefreshResult): Extract<RefreshResult, { ok: true }> => {
  assert.ok(r.ok, r.ok ? '' : `refresh failed: ${r.error}`)
  return r
}
const bad = (r: RefreshResult): Extract<RefreshResult, { ok: false }> => {
  assert.ok(!r.ok, 'refresh should have failed')
  return r as Extract<RefreshResult, { ok: false }>
}
const csv = (rows: string[][]): string => rows.map((r) => r.join(',')).join('\n') + '\n'
const HEAD = ['region', 'sales', 'cost']
const FIRST = [HEAD, ['West', '100', '60'], ['East', '200', '120'], ['Mid', '30', '10'], ['West', '50', '20']]
const SECOND = [...FIRST, ['Zulu', '5', '1'], ['Alpha', '400', '100'], ['Alpha', '1', '1']]

// What the server answers; the tests change it between refreshes.
let body = csv(FIRST)
let mode: 'ok' | 'missing' | 'slow' = 'ok'
const hits: string[] = []
const server = createServer((req: IncomingMessage, res: ServerResponse) => {
  hits.push(`${req.method} ${req.url}`)
  if (mode === 'missing') {
    res.writeHead(404, { 'Content-Type': 'text/html' })
    return void res.end('<html>Not found</html>')
  }
  if (mode === 'slow') {
    const big = 'a,b\n' + '1,2\n'.repeat(20_000)
    res.writeHead(200, { 'Content-Type': 'text/csv', 'Content-Length': String(Buffer.byteLength(big)) })
    let at = 0
    const t = setInterval(() => {
      if (res.destroyed || at >= big.length) return clearInterval(t), void res.end()
      res.write(big.slice(at, at + 1000))
      at += 1000
    }, 25)
    res.on('close', () => clearInterval(t))
    return
  }
  res.writeHead(200, { 'Content-Type': 'text/csv', 'Content-Length': String(Buffer.byteLength(body)) })
  res.end(body)
})
await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/orders.csv`
const policy = { allowLoopbackHttp: true }
const bar = (id: string, over: Partial<ChartSpec>): ChartSpec => ({ datasetId: id, chart: 'bar', x: 'region', y: 'sales', agg: 'sum', timeBin: 'month', filters: [], limit: 30, ...over })
const order = async (spec: ChartSpec): Promise<string[]> => [...new Set((await db.chart(spec)).rows.map((r) => String(r.x)))]

try {
  // --- the dataset: opened from the address, with a calculated field and a sorted bar chart -----------------------------
  const first = await openUrlDataset(url, policy)
  const id = first.id
  assert.equal(first.path, url)
  assert.equal(first.rowCount, 4)
  assert.equal(refreshSource(first).ok, true)
  assert.deepEqual(refreshSource(first), { ok: true, path: url, url: true })
  assert.equal(canRefresh(first), true, 'the sidebar offers Refresh for a dataset opened from an address')
  assert.equal(canRefresh({ ...first, path: 's3://bucket/orders.csv' }), false, 'other schemes still cannot be refreshed')
  assert.ok((await calc.setCalculatedFields(id, [{ name: 'margin', expression: 'sales - cost' }])).ok)
  const oldTable = db.get(id).table

  // --- AC glue (a): Refresh downloads again into the same id, with progress and the calculated field --------------------------
  body = csv(SECOND)
  const seen: ImportProgress[] = []
  const r1 = good(await refreshDataset(id, undefined, { ...policy, onProgress: (p) => seen.push(p) }))
  assert.equal(r1.dataset.id, id, 'same dataset id')
  assert.equal(r1.dataset.rowCount, 7, 'the new rows')
  assert.equal(r1.dataset.path, url, 'still the address')
  assert.equal(r1.dataset.name, 'orders.csv')
  assert.deepEqual(r1.changes, { added: [], removed: [], retyped: [] })
  assert.deepEqual(r1.calcFields.map((f) => f.name), ['margin'])
  assert.deepEqual(r1.calcFailures, [])
  assert.deepEqual(db.loadedDatasets().map((d) => d.id), [id], 'no second dataset')
  assert.notEqual(db.get(id).table, oldTable)
  assert.ok(seen.some((p) => p.phase === 'downloading'), 'the download reported progress')
  assert.ok(seen.some((p) => p.phase !== 'downloading'), 'the import reported progress too')
  assert.equal((await db.profile(id)).rowCount, 7, 'the cached profile was reset')
  const margin = await db.chart(bar(id, { y: 'margin' }))
  assert.ok(margin.rows.length >= 4, 'the calculated field evaluates on the new data')
  ok('Refresh of a URL dataset: downloads again into the same id, new rows, calculated field kept, progress reported')

  // --- AC glue (b): the bar sort survives the refresh (reconcile keeps it, and the new category is in the new order) ---------
  for (const [sort, expected] of [
    ['alpha', ['Alpha', 'East', 'Mid', 'West', 'Zulu']],
    ['value-asc', ['Zulu', 'Mid', 'West', 'East', 'Alpha']],
    ['value-desc', ['Alpha', 'East', 'West', 'Mid', 'Zulu']]
  ] as const) {
    const saved = bar(id, { sort }) // what the Explore chart and a pin hold from before the refresh
    const fit = fitSpecToColumns(saved, r1.dataset.columns)
    assert.deepEqual(fit.removed, [])
    assert.equal(fit.spec.sort, sort, `${sort} is kept by the refresh reconciliation`)
    assert.deepEqual(await order(fit.spec), [...expected], `${sort}: the refreshed data is drawn in the chosen order`)
  }
  const gone = fitSpecToColumns(bar(id, { sort: 'alpha' }), r1.dataset.columns.filter((c) => c.name !== 'region'))
  assert.deepEqual(gone.removed, ['region'])
  assert.equal(gone.spec.sort, 'alpha', 'the choice is kept when its field is gone (it comes back with the column)')
  await db.chart(gone.spec) // a sort without an X field is ignored by the query, not an error
  ok('Chart sort survives refresh reconciliation: kept by fitSpecToColumns, applied to the refreshed rows (alpha, low to high, high to low)')

  // --- a failing download leaves the old data in place -------------------------------------------------------------------
  const before = db.get(id)
  const table = before.table
  mode = 'missing'
  const miss = bad(await refreshDataset(id, undefined, policy))
  assert.equal(miss.canceled, false)
  assert.match(miss.error, /^Could not refresh orders\.csv: .*404.*\. The data on screen is unchanged\.$/s)
  assert.doesNotMatch(miss.error, /\.\./, 'no doubled full stop')
  assert.equal(db.get(id), before)
  assert.equal(db.get(id).table, table)
  assert.equal(db.get(id).rowCount, 7)
  assert.equal((await db.profile(id)).rowCount, 7)
  ok(`a failing download keeps the old data: ${miss.error}`)

  // --- Cancel during the download leaves the old data in place ------------------------------------------------------------------
  mode = 'slow'
  const ac = new AbortController()
  const slow = refreshDataset(id, undefined, { ...policy, signal: ac.signal, onProgress: (p) => p.phase === 'downloading' && p.bytes && ac.abort() })
  const canceled = bad(await slow)
  assert.equal(canceled.canceled, true)
  assert.match(canceled.error, /^Refresh of orders\.csv was canceled\. The data on screen is unchanged\.$/)
  assert.equal(db.get(id), before)
  assert.equal(db.get(id).rowCount, 7)
  ok('Cancel while downloading keeps the old data')

  // --- a joined dataset still cannot be refreshed; an address that policy refuses is reported, not downloaded -------------------
  mode = 'ok'
  const requests = hits.length
  const refused = bad(await refreshDataset(id)) // production policy: loopback http is not allowed
  assert.match(refused.error, /^Could not refresh orders\.csv: .*\. The data on screen is unchanged\.$/s)
  assert.equal(db.get(id), before)
  assert.equal(hits.length, requests, 'the refused address was never contacted')
  ok(`an address the policy refuses is reported and not downloaded: ${refused.error}`)

  // --- a second refresh after the failures still works, nothing is left behind -----------------------------------------------------
  body = csv([...SECOND, ['Nine', '9', '9']])
  const r2 = good(await refreshDataset(id, undefined, policy))
  assert.equal(r2.dataset.rowCount, 8)
  await db.importsSettled()
  await urlCleanupsSettled()
  assert.deepEqual(await readdir(scratch), [], 'no leftover download folder')
  ok('a later refresh works and no download folder is left behind')

  // --- cleaning steps (#65): re-applied on the new file contents, before the calculated fields ---------------------------------
  await db.closeDataset(id)
  const DUP = ['West', '100', '60']
  body = csv([HEAD, DUP, DUP, ['East', '200', '120'], ['Mid', '30', ''], ['Mid', '30', '']])
  const cleaned = await openUrlDataset(url, policy)
  const cid = cleaned.id
  assert.equal(cleaned.rowCount, 5)
  const steps = [
    { id: 'c1', kind: 'removeDuplicates' as const },
    { id: 'c2', kind: 'dropMissing' as const, column: 'cost' },
    { id: 'c3', kind: 'dropMissing' as const, column: 'nope' } // a column this file never had: reported, not fatal
  ]
  const applied = await cleaning.setCleaningSteps(cid, steps, 'strict')
  assert.ok(applied.ok, JSON.stringify(applied))
  assert.equal(db.get(cid).rowCount, 2, 'West and East remain')
  assert.ok((await calc.setCalculatedFields(cid, [{ name: 'margin', expression: '[sales] - [cost]' }])).ok)

  body = csv([HEAD, DUP, DUP, ['East', '200', '120'], ['East', '200', '120'], ['Zulu', '5', '1'], ['Mid', '30', ''], ['Alpha', '4', '']])
  const c1 = good(await refreshDataset(cid, undefined, policy))
  assert.equal(c1.dataset.id, cid)
  assert.equal(c1.dataset.rowCount, 3, 'duplicates and rows without a cost are removed again: West, East, Zulu')
  assert.equal((await db.profile(cid)).rowCount, 3, 'the profile counts the cleaned rows')
  assert.deepEqual(c1.calcFailures, [])
  assert.deepEqual(c1.calcFields.map((f) => f.name), ['margin'], 'the calculated field is applied on top of the cleaned data')
  assert.ok(c1.cleaningStatus, 'the result reports the status of the steps')
  const by = Object.fromEntries(c1.cleaningStatus.map((s) => [s.id, s]))
  assert.deepEqual(c1.cleaningStatus.map((s) => s.id), ['c1', 'c2', 'c3'], 'in order, one per step')
  assert.equal(by.c1.state, 'applied')
  assert.equal(by.c2.state, 'applied')
  assert.equal(by.c3.state, 'failed')
  assert.match(by.c3.error ?? '', /nope/)
  assert.deepEqual(cleaning.cleaningStepsOf(db.get(cid)).map((s) => s.id), ['c1', 'c2', 'c3'], 'the dataset keeps every step, failed ones included, for the next refresh')
  const marginRows = (await db.chart(bar(cid, { y: 'margin' }))).rows
  assert.equal(marginRows.reduce((t, r) => t + (r.y ?? 0), 0), 40 + 80 + 4, 'margin = sales - cost over the three cleaned rows')
  const quiet = summarizeRefresh({ name: 'orders.csv', rowsBefore: 2, rowsAfter: 3, changes: c1.changes, calcFailures: c1.calcFailures, uses: [], ignoredFilters: [], staleJoins: [], fromUrl: true })
  assert.deepEqual(quiet.length, 1, 'no cleaning issues, no extra line')
  const issues = cleaningIssues(steps, c1.cleaningStatus)
  assert.deepEqual(issues.map((i) => i.step), ['Drop rows where nope is empty'])
  const lines = summarizeRefresh({ name: 'orders.csv', rowsBefore: 2, rowsAfter: 3, changes: c1.changes, calcFailures: c1.calcFailures, cleaningIssues: issues, uses: [], ignoredFilters: [], staleJoins: [], fromUrl: true })
  assert.equal(lines.length, 2)
  assert.match(lines[1], /^Cleaning step "Drop rows where nope is empty" no longer applies to the new data and was skipped: .*nope.*\. It stays in the cleaning steps/)
  ok('Refresh re-applies the cleaning steps to the new file contents (before the calculated fields), reports their status, and keeps failed steps')

  // The file loses the column a step and a calculated field read: both are reported, the other steps still apply.
  body = csv([['region', 'sales'], ['West', '1'], ['West', '1'], ['East', '2']])
  const c2 = good(await refreshDataset(cid, undefined, policy))
  assert.equal(c2.dataset.rowCount, 2, 'the duplicate is still removed; the step on the vanished column is skipped')
  assert.deepEqual(c2.changes.removed, ['cost'])
  assert.deepEqual(c2.calcFailures.map((f) => f.name), ['margin'])
  assert.deepEqual(c2.cleaningStatus?.map((s) => [s.id, s.state]), [['c1', 'applied'], ['c2', 'failed'], ['c3', 'failed']])
  assert.match(c2.cleaningStatus?.[1].error ?? '', /cost/)
  const lines2 = summarizeRefresh({ name: 'orders.csv', rowsBefore: 3, rowsAfter: 2, changes: c2.changes, calcFailures: c2.calcFailures, cleaningIssues: cleaningIssues(steps, c2.cleaningStatus), uses: [], ignoredFilters: [], staleJoins: [], fromUrl: true })
  assert.equal(lines2.filter((l) => l.startsWith('Cleaning step')).length, 2)
  ok('A step on a column the file lost is reported and skipped; the rest of the cleaning and the refresh still succeed')

  // A dataset without steps answers without a status (and a refresh of one never touches the cleaning engine's state).
  await db.closeDataset(cid)
  body = csv(FIRST)
  const plain = await openUrlDataset(url, policy)
  const p1 = good(await refreshDataset(plain.id, undefined, policy))
  assert.equal(p1.cleaningStatus, undefined)
  ok('A dataset without cleaning steps refreshes as before and reports no cleaning status')

  console.log(`\n${checks} checks passed`)
} finally {
  server.closeAllConnections()
  await new Promise<void>((r) => server.close(() => r()))
  await db.importsSettled()
  await rm(root, { recursive: true, force: true }).catch(() => undefined)
}
