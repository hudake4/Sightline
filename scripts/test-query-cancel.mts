// Stale chart queries: a newer request on the same channel interrupts the older one instead of queueing behind it.
// node --experimental-strip-types scripts/test-query-cancel.mts      (SIGHTLINE_TEST_ROWS=n to pick the table size)
import assert from 'node:assert/strict'
import { register } from 'node:module'
import type { ChartResult, ChartSpec } from '../src/shared/types.ts'

register(
  'data:text/javascript,' +
    encodeURIComponent(`export async function resolve(s, c, next) {
      try { return await next(s, c) } catch (e) { if (s.startsWith('.')) return next(s + '.ts', c); throw e }
    }`)
)
const db = await import('../src/main/db.ts')
const channels = await import('../src/main/queryChannels.ts')
const { isSuperseded } = await import('../src/shared/queryChannel.ts')
const { setCalculatedFields } = await import('../src/main/calcFields.ts')

const ok = (label: string): void => console.log('ok  ', label)
const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))
const now = (): number => performance.now()

interface Outcome<T> {
  value?: T
  error?: Error
  ms: number
  /** When it settled, on the same clock as now(). */
  at: number
}
/** Starts `f` now; the promise never rejects, so nothing is left unhandled while the test waits on something else. */
function start<T>(f: () => Promise<T>): Promise<Outcome<T>> {
  const t0 = now()
  return f().then(
    (value) => ({ value, ms: now() - t0, at: now() }),
    (error: Error) => ({ error, ms: now() - t0, at: now() })
  )
}
const superseded = (o: Outcome<unknown>): boolean => !!o.error && isSuperseded(o.error)

// --- Data: big enough that a chart query takes a noticeable time ------------------------------------------------------
const select = (n: number): string =>
  `SELECT i AS id, (i % 1000)::INTEGER AS g, random() AS r, 'k' || (i % 5000) AS s, DATE '2020-01-01' + (i % 1500)::INTEGER AS d FROM range(${n}) t(i)`
const heavy = (datasetId: string, gMin = 0, gMax = 999): ChartSpec => ({
  datasetId,
  chart: 'bar',
  x: 's',
  y: 'r',
  agg: 'median',
  timeBin: 'month',
  limit: 30,
  filters: [{ field: 'g', op: 'range', min: gMin, max: gMax }]
})

// Calibrate: time one chart on 8M rows and scale the table so a query takes about 400 ms (never more than 60M rows).
const probe = await db.materialize(select(8_000_000), 'probe', 'probe')
await db.chart(heavy(probe.id)) // warm up
const t0 = now()
await db.chart(heavy(probe.id))
const probeMs = now() - t0
await db.closeDataset(probe.id)
const requested = Number(process.env['SIGHTLINE_TEST_ROWS'])
const rows = requested > 0 ? requested : Math.min(60_000_000, Math.max(8_000_000, Math.round((8_000_000 * 400) / Math.max(probeMs, 1))))
const big = await db.materialize(select(rows), 'big', 'big')
assert.equal(big.rowCount, rows)
await db.chart(heavy(big.id)) // warm up
const base = await start(() => db.chart(heavy(big.id)))
assert.ok(base.value, 'baseline chart works')
const T1 = base.ms
console.log(`table: ${rows.toLocaleString()} rows; one uncancelled chart query takes ${T1.toFixed(0)} ms`)
if (T1 < 150) console.log('note: queries are fast on this machine, so the timing assertions are loose; raise SIGHTLINE_TEST_ROWS')
const settleBudget = Math.max(250, T1 * 0.5)

const expected = (spec: ChartSpec): Promise<ChartResult> => db.chart(spec) // the reference answer, no channel involved

// --- 1. A newer request on the same channel replaces the older one ------------------------------------------------------
{
  const specB = heavy(big.id, 100, 600)
  const first = start(() => db.cancellable('c1', () => db.chart(heavy(big.id, 0, 400))))
  await sleep(40)
  const tB = now()
  const second = start(() => db.cancellable('c1', () => db.chart(specB)))
  const a = await first
  assert.ok(superseded(a), `first request settles as superseded, got ${a.error?.message ?? 'a result'}`)
  assert.ok(a.at - tB < settleBudget, `superseded request settled ${(a.at - tB).toFixed(0)} ms after the new one started (budget ${settleBudget.toFixed(0)})`)
  assert.ok(a.ms < T1 + 100, `superseded request did not run to completion (${a.ms.toFixed(0)} ms vs ${T1.toFixed(0)} ms for a full query)`)
  ok(`superseded request settles ${(a.at - tB).toFixed(0)} ms after its replacement starts (full query: ${T1.toFixed(0)} ms)`)

  const b = await second
  assert.ok(b.value, `second request succeeds: ${b.error?.message}`)
  assert.deepEqual(b.value, await expected(specB), 'second request returns the same data as an uncancelled run')
  assert.notDeepEqual(b.value?.rows, a.value?.rows)
  ok('second request returns correct data')

  assert.equal(channels.inFlight(), 0, 'no request left in flight')
  assert.equal(channels.activeChannels(), 0, 'no channel left registered')
  assert.ok(channels.idleConnections() <= 4, 'pool stays bounded')
  assert.deepEqual((await db.run('SELECT 41 + 1 AS v'))[0], { v: 42 }, 'shared connection still works')
  const again = await start(() => db.cancellable('c1', () => db.chart(specB)))
  assert.deepEqual(again.value, b.value, 'the channel is usable again')
  ok('connections are still usable afterwards; no leaked in-flight entries')
}

// --- 2. An interrupted connection goes back to the pool in a good state ---------------------------------------------------
{
  for (let i = 0; i < 6; i++) {
    const p = start(() => db.cancellable('churn', () => db.chart(heavy(big.id, i, 900))))
    await sleep(25)
    channels.cancelChannel('churn')
    assert.ok(superseded(await p), `round ${i}: cancelled request settles as superseded`)
  }
  const spec = heavy(big.id, 7, 70)
  const after = await start(() => db.cancellable('churn', () => db.chart(spec)))
  assert.deepEqual(after.value, await expected(spec), 'a pooled connection that was interrupted answers correctly')
  assert.equal(channels.inFlight(), 0)
  assert.equal(channels.activeChannels(), 0)
  ok('cancelChannel (view unmounted) settles quietly and pooled connections stay healthy')
}

// --- 3. Interrupting one channel never touches other work ---------------------------------------------------------------
{
  const shared = start(() => db.chart(heavy(big.id, 0, 500))) // no channel: the shared connection
  const other = start(() => db.cancellable('other', () => db.chart(heavy(big.id, 10, 800))))
  const victim = start(() => db.cancellable('victim', () => db.chart(heavy(big.id, 0, 300))))
  await sleep(40)
  channels.cancelChannel('victim')
  const [s, o, v] = [await shared, await other, await victim]
  assert.ok(superseded(v), 'victim is superseded')
  assert.ok(s.value, `unchannelled query on the shared connection is unaffected: ${s.error?.message}`)
  assert.ok(o.value, `query on another channel is unaffected: ${o.error?.message}`)
  assert.deepEqual(o.value, await expected(heavy(big.id, 10, 800)))
  ok('a cancelled chart does not disturb the shared connection or other channels')
}

// --- 4. Two requests sent back to back (the first has not even got a connection yet) ----------------------------------------
{
  const specB = heavy(big.id, 200, 300)
  const a = start(() => db.cancellable('burst', () => db.chart(heavy(big.id, 0, 100))))
  const b = start(() => db.cancellable('burst', () => db.chart(specB)))
  assert.ok(superseded(await a), 'the first of two back-to-back requests is superseded')
  assert.deepEqual((await b).value, await expected(specB))
  assert.equal(channels.inFlight(), 0)
  ok('back-to-back requests: only the last one answers')
}

// --- 5. Real errors still surface; a superseded request never reports one --------------------------------------------------
{
  const bad = await start(() => db.cancellable('err', () => db.chart({ ...heavy(big.id), x: 'no_such_field' })))
  assert.ok(bad.error && !isSuperseded(bad.error), `a real error is not mistaken for supersession: ${bad.error?.message}`)
  assert.match(bad.error.message, /Unknown X field/)
  // A request interrupted mid-query fails inside DuckDB, but must look superseded, not broken.
  const slow = start(() => db.cancellable('err', () => db.chart(heavy(big.id, 0, 700))))
  await sleep(30)
  const good = start(() => db.cancellable('err', () => db.chart(heavy(big.id, 0, 10))))
  assert.ok(superseded(await slow))
  assert.ok((await good).value)
  assert.equal(channels.inFlight(), 0)
  ok('real errors pass through unchanged; superseded requests never report an error')
}

// --- 6. Drivers use the same mechanism, and the profile they need is kept ------------------------------------------------------
{
  const small = await db.materialize(select(300_000), 'small', 'small')
  const d1 = start(() => db.cancellable('drivers', () => db.drivers({ datasetId: small.id, measure: 'r', agg: 'sum', filters: [] })))
  await sleep(1)
  const d2 = start(() => db.cancellable('drivers', () => db.drivers({ datasetId: small.id, measure: 'r', agg: 'avg', filters: [] })))
  assert.ok(superseded(await d1), 'the older drivers request is superseded')
  assert.ok(Array.isArray((await d2).value), 'the newer drivers request answers')
  assert.ok(db.get(small.id).profile, 'the profile survived the cancelled request and is cached')
  assert.equal(channels.inFlight(), 0)
  await db.closeDataset(small.id)
  ok('drivers requests supersede each other too')
}

// --- 7. Dataset changes while a chart is running ------------------------------------------------------------------------------
{
  const tmp = await db.materialize(select(2_000_000), 'tmp', 'tmp')
  const run1 = start(() => db.cancellable('ddl', () => db.chart({ ...heavy(tmp.id) })))
  await sleep(5)
  const changed = await setCalculatedFields(tmp.id, [{ name: 'double_r', expression: 'r * 2' }])
  assert.ok(changed.ok, 'calculated fields can be applied while a chart query runs')
  const r1 = await run1
  assert.ok(r1.value || r1.error, 'the running chart settles (result or error, no hang)')
  const spec = { ...heavy(tmp.id), y: 'double_r', agg: 'sum' as const }
  const r2 = await start(() => db.cancellable('ddl', () => db.chart(spec)))
  assert.ok(r2.value, `a chart using the new field works: ${r2.error?.message}`)
  await db.closeDataset(tmp.id)
  assert.equal(channels.inFlight(), 0)
  ok('replacing the dataset view during a chart neither hangs nor poisons later charts')
}

// --- 8. Rapid changes (dragging a field): measurements --------------------------------------------------------------------------
{
  const K = 8
  const gap = 25 // ms between requests, like a fast drag
  const run = async (label: string, send: (i: number) => Promise<ChartResult>): Promise<{ finalAt: number; outcomes: Outcome<ChartResult>[] }> => {
    const t = now()
    const all: Promise<Outcome<ChartResult>>[] = []
    for (let i = 0; i < K; i++) {
      all.push(start(() => send(i)))
      if (i < K - 1) await sleep(gap)
    }
    const outcomes = await Promise.all(all)
    const lastSent = t + (K - 1) * gap
    const finalAt = outcomes[K - 1].at - lastSent
    console.log(`     ${label.padEnd(34)} final answer ${finalAt.toFixed(0).padStart(5)} ms after the last change; ${outcomes.filter((o) => o.value).length} of ${K} answered`)
    return { finalAt, outcomes }
  }
  const spec = (i: number): ChartSpec => heavy(big.id, i * 5, 600 + i * 40)
  console.log(`     ${K} chart changes, ${gap} ms apart, one full query = ${T1.toFixed(0)} ms:`)
  const piled = await run('before: no cancellation', (i) => db.chart(spec(i)))
  const cancelled = await run('after: channel + interrupt', (i) => db.cancellable('drag', () => db.chart(spec(i))))
  assert.ok(cancelled.outcomes.slice(0, -1).every((o) => o.value || superseded(o)), 'every older request is superseded or finished before it was replaced')
  assert.deepEqual(cancelled.outcomes[K - 1].value, await expected(spec(K - 1)), 'the last request returns the data for the last spec')
  assert.ok(cancelled.outcomes[K - 1].value, 'the last request always answers')
  if (T1 >= 150) assert.ok(cancelled.finalAt < piled.finalAt, 'cancelling beats piling up')
  assert.equal(channels.inFlight(), 0)
  assert.equal(channels.activeChannels(), 0)
  ok('rapid changes: the final answer arrives sooner and nothing leaks')

  // Would a debounce help on top of that? Send only the last request after a quiet period of `wait` ms.
  for (const wait of [0, 120]) {
    const t = now()
    const o = await start(async () => {
      await sleep(wait)
      return db.cancellable('drag-debounced', () => db.chart(spec(K - 1)))
    })
    console.log(`     only the last request, sent after a ${String(wait).padStart(3)} ms pause: answer ${(o.at - t).toFixed(0)} ms after the last change`)
  }
}

// --- Cleanup ------------------------------------------------------------------------------------------------------------------------
assert.equal(channels.inFlight(), 0, 'nothing in flight at the end')
assert.equal(channels.activeChannels(), 0, 'no channel left registered at the end')
console.log('all query-cancel checks passed')
process.exit(0)
