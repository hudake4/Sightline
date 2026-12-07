// Progress and cancel for large imports (#51), against real DuckDB. Sits next to test-query-cancel.mts, which covers the
// same interrupt mechanism for chart queries. node --experimental-strip-types scripts/test-import-cancel.mts
// (SIGHTLINE_TEST_ROWS=n picks the size of the generated CSV; default 6M rows, about 300 MB)
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readdir, rm, writeFile } from 'node:fs/promises'
import { register } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import ExcelJS from 'exceljs'
import * as db from '../src/main/db.ts'
import * as channels from '../src/main/queryChannels.ts'
import { isImportCanceled, type ImportProgress } from '../src/shared/import.ts'
import type { DatasetInfo } from '../src/shared/types.ts'

const ok = (label: string): void => console.log('ok  ', label)
const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))
const now = (): number => performance.now()
const sql = (p: string): string => p.replace(/\\/g, '/')

// The system temp folder is shared with other tests (and other processes), so look for leftovers in a private one:
// importFile makes its Excel temp folders with os.tmpdir(), which follows TEMP / TMP / TMPDIR at the time it is called.
const root = await mkdtemp(join(tmpdir(), 'sl-import-cancel-'))
const dir = join(root, 'data')
const scratch = join(root, 'tmp')
await mkdir(dir)
await mkdir(scratch)
for (const v of ['TEMP', 'TMP', 'TMPDIR']) process.env[v] = scratch
assert.equal(tmpdir(), scratch, 'importFile will use the private temp folder')
const rows = Number(process.env['SIGHTLINE_TEST_ROWS']) > 0 ? Number(process.env['SIGHTLINE_TEST_ROWS']) : 6_000_000

/** What is in the database right now: table and view names. */
const objects = async (): Promise<string[]> => [
  ...(await db.run('SELECT table_name n FROM duckdb_tables()')).map((r) => String(r.n)),
  ...(await db.run('SELECT view_name n FROM duckdb_views() WHERE NOT internal')).map((r) => String(r.n))
]
const tempDirs = async (): Promise<string[]> => (await readdir(scratch)).sort()

/** The state every cancel must leave behind (AC-51.2). `known` is what existed before the import started. */
async function assertClean(label: string, known: { datasets: string[]; objects: string[]; temp: string[] }): Promise<void> {
  await db.importsSettled()
  assert.deepEqual(db.loadedDatasets().map((d) => d.id).sort(), known.datasets, `${label}: no new dataset`)
  assert.deepEqual((await objects()).sort(), known.objects, `${label}: no leftover table or view`)
  assert.deepEqual(await tempDirs(), known.temp, `${label}: no leftover temp folder`)
  assert.equal(channels.inFlight(), 0, `${label}: nothing in flight`)
  assert.equal(channels.activeChannels(), 0, `${label}: no channel registered`)
}
const snapshot = async (): Promise<{ datasets: string[]; objects: string[]; temp: string[] }> => ({
  datasets: db.loadedDatasets().map((d) => d.id).sort(),
  objects: (await objects()).sort(),
  temp: await tempDirs()
})

try {
  // --- Data: a big CSV (type detection reads all of it), a Parquet file, and a small file for the shared connection -------
  const big = join(dir, 'big.csv')
  const parquet = join(dir, 'big.parquet')
  const gen = (n: number): string =>
    `SELECT i AS id, (i % 1000)::INTEGER AS g, random() AS r, 'k' || (i % 5000) AS s, DATE '2020-01-01' + (i % 1500)::INTEGER AS d FROM range(${n}) t(i)`
  await db.run(`COPY (${gen(rows)}) TO '${sql(big)}' (HEADER)`)
  // Incompressible text (hashes) makes the Parquet scan slow enough to cancel in the middle of it.
  await db.run(`COPY (SELECT i AS id, random() AS r, md5(i::VARCHAR) AS h, md5((i * 7)::VARCHAR) AS h2 FROM range(${rows * 3}) t(i)) TO '${sql(parquet)}' (FORMAT parquet)`)
  const small = join(dir, 'small.csv')
  await writeFile(small, 'a,b\n1,x\n2,y\n3,x\n')
  const t0 = now()
  const baseline = await db.importFile(big)
  const T1 = now() - t0
  assert.equal(baseline.rowCount, rows)
  console.log(`CSV: ${rows.toLocaleString()} rows; one uncancelled import takes ${T1.toFixed(0)} ms`)
  if (T1 < 400) console.log('note: imports are fast on this machine, so the cancel windows are short; raise SIGHTLINE_TEST_ROWS')
  await db.closeDataset(baseline.id)
  const smallDs = await db.importFile(small)
  const known = await snapshot()
  assert.deepEqual(known.datasets, [smallDs.id])
  const cancelDelay = Math.min(300, T1 / 4)

  // --- 1. AC-51.1: cancelling mid-statement rejects with a distinct error, quickly ---------------------------------------
  {
    const ac = new AbortController()
    const phases: string[] = []
    const started = now()
    const p = db.importFile(big, undefined, { signal: ac.signal, onProgress: (e) => void phases.push(e.phase) }).then(
      () => ({ error: undefined as unknown, at: now() }),
      (error: unknown) => ({ error, at: now() })
    )
    await sleep(cancelDelay)
    assert.ok(phases.includes('reading'), 'the import is inside DuckDB when it is cancelled')
    const tCancel = now()
    ac.abort()
    const res = await p
    assert.ok(isImportCanceled(res.error), `rejects with ImportCanceledError, got ${String(res.error)}`)
    assert.ok(!(res.error instanceof Error && /superseded|INTERRUPT/i.test(res.error.message)), 'not a leaked DuckDB / superseded message')
    assert.ok(res.at - tCancel < 250, `rejected ${(res.at - tCancel).toFixed(0)} ms after the cancel (budget 250 ms)`)
    // DuckDB itself stops later: type detection of a CSV cannot be interrupted until it has read the file (see README).
    await db.importsSettled()
    const stopped = now() - tCancel
    console.log(`     cancel -> promise rejected in ${(res.at - tCancel).toFixed(0)} ms; DuckDB stopped and cleaned up ${stopped.toFixed(0)} ms after the cancel (uncancelled import: ${T1.toFixed(0)} ms, ${(now() - started).toFixed(0)} ms since start)`)
    assert.ok(stopped < T1 * 1.5 + 500, 'stopping never takes longer than finishing would have')
    ok('AC-51.1 cancel rejects with ImportCanceledError right away')

    // --- AC-51.2 right after the same cancel ---------------------------------------------------------------------------
    await assertClean('after cancel', known)
    const t = now()
    assert.deepEqual((await db.run('SELECT 41 + 1 AS v'))[0], { v: 42 })
    assert.ok(now() - t < 200, 'the shared connection answers immediately')
    // No progress callback after the promise settled.
    const late: ImportProgress[] = []
    const ac2 = new AbortController()
    const p2 = db.importFile(big, undefined, { signal: ac2.signal, onProgress: (e) => void late.push(e) }).catch(() => undefined)
    await sleep(cancelDelay)
    ac2.abort()
    await p2
    const seen = late.length
    await db.importsSettled()
    await sleep(600)
    assert.equal(late.length, seen, 'no progress reports after the import was cancelled')
    ok('AC-51.2 no dataset, table, view or temp folder left; counters at 0; shared connection free; no late progress')
  }

  // --- 2. AC-51.3: the shared connection keeps working while a large import runs ----------------------------------------
  {
    const ac = new AbortController()
    const p = db.importFile(big, undefined, { signal: ac.signal }).catch((e: unknown) => e)
    await sleep(Math.min(200, cancelDelay))
    const t = now()
    const prof = await db.profile(smallDs.id)
    const [row] = await db.run('SELECT count(*)::INTEGER n FROM ' + db.get(smallDs.id).table)
    const took = now() - t
    assert.equal(prof.rowCount, 3)
    assert.equal(row.n, 3)
    assert.ok(took < Math.max(500, T1 / 2), `profile + query on the shared connection took ${took.toFixed(0)} ms while the import ran`)
    ac.abort()
    assert.ok(isImportCanceled(await p))
    await assertClean('after unrelated query', known)
    ok(`AC-51.3 profile and a query of another dataset completed in ${took.toFixed(0)} ms while a large import was running`)
  }

  // --- 3. AC-51.4: two imports at once do not cancel each other -----------------------------------------------------------
  {
    const a = new AbortController()
    const b = new AbortController()
    const pa = db.importFile(big, undefined, { signal: a.signal }).then(
      (v) => v,
      (e: unknown) => e
    )
    const pb = db.importFile(big, undefined, { signal: b.signal }).then(
      (v) => v,
      (e: unknown) => e
    )
    await sleep(cancelDelay)
    a.abort()
    assert.ok(isImportCanceled(await pa), 'the cancelled import is cancelled')
    const kept = (await pb) as DatasetInfo
    assert.ok(!(kept instanceof Error) && kept.rowCount === rows, `the other import finished with all rows: ${String(kept)}`)
    const expectedTables = [...known.objects, db.get(kept.id).table].sort()
    await db.importsSettled()
    assert.deepEqual((await objects()).sort(), expectedTables, 'only the surviving import has a table')
    assert.deepEqual(db.loadedDatasets().map((d) => d.id).sort(), [smallDs.id, kept.id].sort())
    assert.equal(channels.inFlight(), 0)
    assert.equal(channels.activeChannels(), 0)
    await db.closeDataset(kept.id)
    await assertClean('after two imports', known)
    ok('AC-51.4 cancelling one of two concurrent imports leaves the other complete')
  }

  // --- 4. AC-51.5: progress ----------------------------------------------------------------------------------------------
  {
    const monotonic = (events: ImportProgress[]): void => {
      let last = -1
      let at = -1
      for (const e of events) {
        assert.ok(e.elapsedMs >= at, 'elapsed time never goes back')
        at = e.elapsedMs
        if (e.fraction === null) continue
        assert.ok(e.fraction >= 0 && e.fraction <= 1, `fraction in 0..1, got ${e.fraction}`)
        assert.ok(e.fraction >= last, `fraction never decreases (${last} -> ${e.fraction})`)
        last = e.fraction
      }
    }
    const order = ['preparing', 'reading', 'finishing']
    const inOrder = (events: ImportProgress[]): void => {
      const idx = events.map((e) => order.indexOf(e.phase))
      assert.ok(idx.every((v, i) => v >= 0 && (i === 0 || v >= idx[i - 1])), 'phases only move forward')
    }

    const csvEvents: ImportProgress[] = []
    const csv = await db.importFile(big, undefined, { onProgress: (e) => void csvEvents.push(e) })
    monotonic(csvEvents)
    inOrder(csvEvents)
    assert.ok(csvEvents.some((e) => e.phase === 'reading'), 'reports the reading phase')
    assert.equal(csvEvents[csvEvents.length - 1].phase, 'finishing')
    const reported = csvEvents.filter((e) => e.phase === 'reading' && e.fraction !== null)
    const finishing = csvEvents.filter((e) => e.phase === 'finishing')
    console.log(`     CSV: ${csvEvents.length} reports; ${reported.length} of them in 'reading' carried a DuckDB percentage ${reported.length ? `(last ${(reported[reported.length - 1].fraction! * 100).toFixed(0)}%)` : '(DuckDB reports none during CSV type detection: indeterminate)'}`)
    assert.ok(finishing.every((e) => e.fraction === (reported.length ? 1 : null)), 'finishing is 100% only if a percentage was ever known')
    await db.closeDataset(csv.id)

    const pqEvents: ImportProgress[] = []
    const pq = await db.importFile(parquet, undefined, { onProgress: (e) => void pqEvents.push(e) })
    assert.equal(pq.rowCount, rows * 3)
    monotonic(pqEvents)
    inOrder(pqEvents)
    const pqReported = pqEvents.filter((e) => e.phase === 'reading' && e.fraction !== null)
    console.log(`     Parquet: ${rows * 3} rows; ${pqEvents.length} reports, ${pqReported.length} with a percentage${pqReported.length ? ` (${pqReported.map((e) => (e.fraction! * 100).toFixed(0)).join(', ')} %)` : ''}`)
    await db.closeDataset(pq.id)
    await assertClean('after progress runs', known)

    // Cancelling inside a scan (not CSV type detection) really interrupts DuckDB: it stops long before it would have finished.
    const Tpq = pqEvents[pqEvents.length - 1].elapsedMs
    if (Tpq >= 500) {
      const ac = new AbortController()
      const p = db.importFile(parquet, undefined, { signal: ac.signal }).catch((e: unknown) => e)
      await sleep(Tpq * 0.25)
      const tc = now()
      ac.abort()
      assert.ok(isImportCanceled(await p))
      await db.importsSettled()
      const stopped = now() - tc
      console.log(`     Parquet: full import ${Tpq.toFixed(0)} ms; cancelled at ${(Tpq * 0.25).toFixed(0)} ms, DuckDB stopped ${stopped.toFixed(0)} ms later`)
      assert.ok(stopped < Tpq * 0.5, `an interrupted scan stops quickly (${stopped.toFixed(0)} ms vs ${(Tpq * 0.75).toFixed(0)} ms left)`)
      await assertClean('after parquet cancel', known)
    } else console.log(`note: the Parquet import takes only ${Tpq.toFixed(0)} ms here, so the interrupt-latency check is skipped`)
    ok('AC-51.5 progress is monotonic, phases advance in order; CSV is indeterminate where DuckDB reports nothing')
  }

  // --- 5. Cancel before it starts, after it is done, and real errors -------------------------------------------------------------
  {
    const ac = new AbortController()
    ac.abort()
    await assert.rejects(db.importFile(big, undefined, { signal: ac.signal }), isImportCanceled)
    await assertClean('pre-aborted', known)
    const done = new AbortController()
    const info = await db.importFile(small, undefined, { signal: done.signal })
    done.abort() // after the fact: nothing happens to the dataset
    assert.equal(db.get(info.id).rowCount, 3)
    await db.closeDataset(info.id)
    await assert.rejects(db.importFile(join(dir, 'missing.csv')), (e: unknown) => !isImportCanceled(e) && /missing\.csv/.test(String(e)))
    await assert.rejects(db.importFile(join(dir, 'x.bin')), /Unsupported file type/)
    await assertClean('real errors', known)
    ok('cancel before start / after the end behave; real errors are not mistaken for cancellation and leave nothing')
  }

  // --- 6. Excel: cancelled around the exceljs step; the temp folder goes away -------------------------------------------------
  {
    const wb = new ExcelJS.Workbook()
    const ws = wb.addWorksheet('Data')
    ws.addRow(['a', 'b'])
    for (let i = 0; i < 2000; i++) ws.addRow([i, `v${i}`])
    const xlsx = join(dir, 'book.xlsx')
    await wb.xlsx.writeFile(xlsx)
    // Cancel while exceljs is working (it cannot be interrupted): noticed as soon as it returns.
    const ac = new AbortController()
    const events: string[] = []
    const p = db.importFile(xlsx, undefined, { signal: ac.signal, onProgress: (e) => void events.push(e.phase) }).catch((e: unknown) => e)
    await sleep(0)
    ac.abort()
    assert.ok(isImportCanceled(await p))
    await assertClean('xlsx cancelled during extraction', known)
    assert.ok(!events.includes('reading') || events.indexOf('preparing') === 0, 'preparing comes first')
    // Not cancelled: it imports, and its temp folder is gone too.
    const full = await db.importFile(xlsx, { name: 'Data' })
    assert.equal(full.rowCount, 2000)
    assert.deepEqual(await tempDirs(), known.temp)
    await db.closeDataset(full.id)
    ok('xlsx: cancel is honoured after the non-interruptible extraction, and the temp folder is removed either way')
  }

  // --- 7. For Refresh (#50): re-import into the same id; failure or cancel keeps the old data --------------------------------
  {
    const file = join(dir, 'refresh.csv')
    await writeFile(file, 'k,v\na,1\nb,2\n')
    const first = await db.importFile(file)
    const oldTable = db.get(first.id).table
    await writeFile(file, 'k,v,w\na,1,x\nb,2,y\nc,3,z\n')
    const again = await db.importFile(file, undefined, { replaceId: first.id })
    assert.equal(again.id, first.id, 'same dataset id')
    assert.equal(again.rowCount, 3)
    assert.deepEqual(again.columns.map((c) => c.name), ['k', 'v', 'w'])
    assert.equal(db.loadedDatasets().filter((d) => d.id === first.id).length, 1)
    assert.ok(!(await objects()).includes(oldTable), 'the old table is dropped')
    // A failed refresh keeps what is there.
    await assert.rejects(db.importFile(join(dir, 'gone.csv'), undefined, { replaceId: first.id }))
    // A cancelled one too.
    const ac = new AbortController()
    ac.abort()
    await assert.rejects(db.importFile(file, undefined, { replaceId: first.id, signal: ac.signal }), isImportCanceled)
    const ac2 = new AbortController()
    const p = db.importFile(big, undefined, { replaceId: first.id, signal: ac2.signal }).catch((e: unknown) => e)
    await sleep(cancelDelay)
    ac2.abort()
    assert.ok(isImportCanceled(await p))
    await db.importsSettled()
    assert.equal(db.get(first.id).rowCount, 3, 'old data untouched after a cancelled refresh')
    assert.equal((await db.run(`SELECT count(*)::INTEGER n FROM ${db.get(first.id).table}`))[0].n, 3)
    await assert.rejects(db.importFile(file, undefined, { replaceId: 'nope' }), /no longer loaded/)
    await db.closeDataset(first.id)
    await assertClean('after refresh tests', known)
    ok('replaceId keeps the id, swaps the table, and leaves the old data alone when the refresh fails or is cancelled')
  }

  // --- 8. For Open from URL (#49): a temp file imported under another name --------------------------------------------------------
  {
    const tmp = join(dir, 'download-123.tmp')
    await writeFile(tmp, 'x,y\n1,2\n3,4\n')
    const info = await db.importFile(tmp, undefined, { format: '.csv', origin: { path: 'https://example.com/data/report.csv', name: 'report.csv' } })
    assert.equal(info.name, 'report.csv')
    assert.equal(info.path, 'https://example.com/data/report.csv')
    assert.equal(info.rowCount, 2)
    await db.closeDataset(info.id)
    ok('format + origin: a temp file imports as "report.csv" with the URL as its path')
  }

  // --- 9. Workspace restore: cancel leaves the files not loaded yet as "not loaded" entries, nothing half-built -----------------
  {
    // workspaceFile.ts imports its siblings without extensions (bundler style); teach plain node to find the .ts files.
    register(
      'data:text/javascript,' +
        encodeURIComponent(`export async function resolve(s, c, next) {
          try { return await next(s, c) } catch (e) { if (s.startsWith('.')) return next(s + '.ts', c); throw e }
        }`)
    )
    const { loadEntries } = await import('../src/main/workspaceFile.ts')
    const { WORKSPACE_FORMAT, WORKSPACE_VERSION } = await import('../src/shared/workspace.ts')
    const sources = [small, big, small]
    const ws = {
      format: WORKSPACE_FORMAT,
      version: WORKSPACE_VERSION,
      datasets: sources.map((path, i) => ({ id: `w${i}`, source: { kind: 'file' as const, path } })),
      pins: []
    }
    const ac = new AbortController()
    let n = 0
    const entries = await loadEntries(ws, { w0: true, w1: true, w2: true }, (path, sheet) => {
      if (++n === 2) setTimeout(() => ac.abort(), cancelDelay) // cancel while the big file is loading
      return db.importFile(path, sheet, { signal: ac.signal })
    })
    assert.deepEqual(entries.map((e) => e.status), ['loaded', 'error', 'error'], 'the file before the cancel loaded; the others are not loaded')
    assert.ok(entries[1].message === 'Import canceled' && entries[2].message === 'Import canceled', `entries say why: ${entries[1].message} / ${entries[2].message}`)
    await db.importsSettled()
    const kept = [...known.datasets, entries[0].dataset!.id].sort()
    assert.deepEqual(db.loadedDatasets().map((d) => d.id).sort(), kept, 'only the file loaded before the cancel is open')
    assert.deepEqual((await objects()).sort(), [...known.objects, db.get(entries[0].dataset!.id).table].sort())
    await db.closeDataset(entries[0].dataset!.id)
    await assertClean('after workspace cancel', known)
    ok('workspace restore: Cancel keeps what loaded, marks the rest "Import canceled" (Locate brings them back), leaves nothing half-built')
  }

  assert.equal(channels.inFlight(), 0, 'nothing in flight at the end')
  assert.equal(channels.activeChannels(), 0, 'no channel left registered at the end')
  console.log('all import-cancel checks passed')
} finally {
  await rm(root, { recursive: true, force: true }).catch(() => undefined)
}
process.exit(0)
