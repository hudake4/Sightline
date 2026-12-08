// Data cleaning (#65): DuckDB syntax the engine relies on, then every step kind against a planted dataset.
// Usage: node --experimental-strip-types scripts/test-cleaning.mts
import { registerHooks } from 'node:module'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

registerHooks({
  resolve(spec, ctx, next) {
    try {
      return next(spec, ctx)
    } catch (e) {
      if (spec.startsWith('.') && !/\.[cm]?[jt]s$/.test(spec)) return next(`${spec}.ts`, ctx)
      throw e
    }
  }
})
const db = await import('../src/main/db.ts')
const calc = await import('../src/main/calcFields.ts')
const cleaning = await import('../src/main/cleaning.ts')
const { insights } = await import('../src/main/insights.ts')
const { ImportCanceledError } = await import('../src/shared/import.ts')
type Step = import('../src/shared/cleaning.ts').CleaningStep

let failures = 0
const check = (ok: unknown, label: string, detail?: unknown): void => {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${label}${detail === undefined ? '' : `  ${typeof detail === 'string' ? detail : JSON.stringify(detail)}`}`)
  if (!ok) failures++
}
const tryRun = async (sql: string): Promise<Record<string, unknown>[] | Error> => {
  try {
    return await db.run(sql)
  } catch (e) {
    return e as Error
  }
}
const show = (v: unknown): unknown => (v instanceof Error ? v.message : v)

// ---------------------------------------------------------------------------
// DuckDB features the engine relies on (risk 14 of the design)
// ---------------------------------------------------------------------------

await db.run(`CREATE TABLE probe AS SELECT * FROM (VALUES (3, 'b', '1,5'), (1, 'a', 'x'), (3, 'b', '1,5'), (2, NULL, '7%')) v(k, s, t)`)
const rid = await tryRun(`SELECT rowid r, k FROM probe ORDER BY rowid`)
check(Array.isArray(rid) && rid.map((r) => Number(r.r)).join() === '0,1,2,3' && rid.map((r) => Number(r.k)).join() === '3,1,3,2', 'rowid exists on a CTAS table and follows insert order', show(rid))
const rep = await tryRun(`SELECT * REPLACE (upper(s) AS s) FROM probe ORDER BY rowid`)
check(Array.isArray(rep) && rep[0].s === 'B' && Object.keys(rep[0]).join() === 'k,s,t', 'SELECT * REPLACE keeps column order', show(rep))
const qrep = await tryRun(`SELECT p.* REPLACE (coalesce(m.u, p.s) AS s) FROM probe p LEFT JOIN (SELECT 'a' k, 'A!' u) m ON p.s = m.k ORDER BY p.rowid`)
check(Array.isArray(qrep) && qrep[1].s === 'A!' && Object.keys(qrep[0]).join() === 'k,s,t', 'a qualified p.* REPLACE over a join keeps only p columns', show(qrep))
const qual = await tryRun(`SELECT k FROM (SELECT *, rowid r FROM probe) QUALIFY row_number() OVER (PARTITION BY k, s, t ORDER BY r) = 1 ORDER BY r`)
check(Array.isArray(qual) && qual.map((r) => Number(r.k)).join() === '3,1,2', 'QUALIFY row_number() dedupes and keeps the first copy', show(qual))
const exc = await tryRun(`SELECT * EXCLUDE (k) FROM probe LIMIT 1`)
check(Array.isArray(exc) && Object.keys(exc[0]).join() === 's,t', '* EXCLUDE drops a column', show(exc))
const md = await tryRun(`SELECT mode(k) m FROM probe`)
check(Array.isArray(md) && Number(md[0].m) === 3, 'mode() gives the most common value', show(md))
const nulls = await tryRun(`SELECT count(*) n FROM (SELECT * FROM (VALUES (1, NULL), (1, NULL)) v(a, b) QUALIFY row_number() OVER (PARTITION BY a, b) = 1)`)
check(Array.isArray(nulls) && Number(nulls[0].n) === 1, 'PARTITION BY treats NULLs as equal (like DISTINCT *)', show(nulls))
const mat = await tryRun(`WITH a AS MATERIALIZED (SELECT * FROM probe) SELECT (SELECT count(*) FROM a) n`)
check(Array.isArray(mat) && Number(mat[0].n) === 4, 'WITH ... AS MATERIALIZED works', show(mat))
const firstBy = await tryRun(`SELECT first(v ORDER BY n DESC, v) w FROM (VALUES ('b', 2), ('a', 2), ('c', 1)) t(v, n)`)
check(Array.isArray(firstBy) && firstBy[0].w === 'a', 'first(v ORDER BY n DESC, v) breaks ties alphabetically', show(firstBy))
await db.run(`CREATE VIEW probe_v AS SELECT * FROM probe`)
const swap = await tryRun(`CREATE TABLE probe_next AS SELECT * FROM probe; DROP TABLE probe; ALTER TABLE probe_next RENAME TO probe; SELECT count(*) n FROM probe_v`)
check(Array.isArray(swap) && Number(swap[0].n) === 4, 'a table under a view can be dropped and replaced by a renamed one', show(swap))
await db.run('DROP VIEW probe_v; DROP TABLE probe')

// ---------------------------------------------------------------------------
// Planted dataset
// ---------------------------------------------------------------------------

const AMOUNTS = ['1,200', '$15', '30', '45.5', '1,000', '$7.25', '12', '99', '250', '8']
const BAD = new Map([[37, 'abc'], [111, 'n.a.']])
const REGIONS = ['North', 'South', 'East', 'West']
const VARIANTS = new Map([[4, 'north'], [44, 'north'], [84, 'north'], [124, 'North '], [164, 'North ']])
const DUPED = [20, 21, 60, 100, 140, 190] // each followed by an exact copy
interface Row { order_no: number; region: string; amount_text: string; units: number | null }
const base: Row[] = []
for (let i = 1; i <= 200; i++) {
  base.push({
    order_no: i,
    region: VARIANTS.get(i) ?? REGIONS[i % 4],
    amount_text: BAD.get(i) ?? AMOUNTS[i % AMOUNTS.length],
    units: i % 10 === 3 ? null : (i % 17) + 1
  })
}
const rows: Row[] = base.flatMap((r) => (DUPED.includes(r.order_no) ? [r, r] : [r]))
const csvCell = (v: string | number | null): string => (v === null ? '' : `"${String(v).replace(/"/g, '""')}"`)
const dir = mkdtempSync(join(tmpdir(), 'sightline-cleaning-'))
const file = join(dir, 'orders.csv')
writeFileSync(file, ['order_no,region,amount_text,units', ...rows.map((r) => [r.order_no, r.region, r.amount_text, r.units].map(csvCell).join(','))].join('\n'))

const unitsNull = (rs: Row[]): number => rs.filter((r) => r.units === null).length
const northVariants = (rs: Row[]): number => rs.filter((r) => r.region === 'north' || r.region === 'North ').length
const badAmounts = (rs: Row[]): number => rs.filter((r) => [...BAD.values()].includes(r.amount_text)).length

/** Every table and view (user objects only), for "nothing changed" and "nothing left behind". */
const objects = async (): Promise<string[]> =>
  (await db.run(`SELECT table_name n FROM duckdb_tables() UNION ALL SELECT view_name FROM duckdb_views() WHERE NOT internal ORDER BY 1`)).map((r) => String(r.n))

try {
  const info = await db.importFile(file)
  const id = info.id
  const ds = () => db.get(id)
  const raw = ds().base ?? ds().table
  check(raw === 't_1' && ds().table === 't_1_calc', 'after import the code view sits on the raw table', { table: ds().table, base: ds().base })
  check(info.rowCount === 206, 'planted CSV imported with 206 rows (200 + 6 copies)', info.rowCount)
  const distinctRegions = await db.run(`SELECT count(DISTINCT region)::DOUBLE n FROM ${raw}`)
  check(Number(distinctRegions[0].n) === 6, 'region has 4 values plus 2 variant spellings ("north", "North ")', distinctRegions)
  const calcRes = await calc.setCalculatedFields(id, [{ name: 'units2', expression: '[units] * 2' }])
  check(calcRes.ok, 'calculated field units2 = [units] * 2 applies', calcRes)
  check(ds().columns.some((c) => c.name === 'amount_text #') && ds().columns.some((c) => c.name === 'region #'), 'amount_text and region get code columns')

  const before = await insights(id)
  const ids0 = new Set(before.insights.map((x) => x.id))
  check(ids0.has('dupes') && ids0.has('textparse-amount_text') && ids0.has('variants-region'), 'item 11 (setup): Insights reports dupes, textparse-amount_text and variants-region on the raw data', [...ids0].filter((x) => /dupes|textparse|variants|missing/.test(x)))

  // ---- 1. Previews: exact counts, nothing in DuckDB changes -----------------
  const snapObjects = await objects()
  const snapDescribe = JSON.stringify(await db.run(`DESCRIBE ${ds().table}`))
  const snapCount = Number((await db.run(`SELECT count(*)::DOUBLE n FROM ${ds().table}`))[0].n)
  const snapTable = ds().table
  const pv = async (draft: object) => cleaning.previewCleaningStep(id, draft as never)

  const pDedupe = await pv({ kind: 'removeDuplicates' })
  check(pDedupe.ok && pDedupe.rowsBefore === 206 && pDedupe.rowsAfter === 200 && pDedupe.cellsChanged === 0, 'item 1: preview removeDuplicates 206 → 200, 0 cells', pDedupe)
  check(pDedupe.ok && pDedupe.examples.length > 0 && pDedupe.examples.every((e) => e.rows === 1 && e.after === '(removed)'), 'item 1: dedupe preview shows removed sample rows', pDedupe.ok && pDedupe.examples)
  const pConvert = await pv({ kind: 'convertType', column: 'amount_text', to: 'number' })
  check(pConvert.ok && pConvert.rowsBefore === 206 && pConvert.rowsAfter === 206 && pConvert.cellsChanged === 206, 'item 1: preview convertType: 206 rows kept, all 206 cells rewritten', pConvert)
  check(pConvert.ok && pConvert.examples[0].after === '(empty)' && pConvert.examples.filter((e) => e.after === '(empty)').length === 2, 'item 1: convert preview lists the 2 values that become empty first', pConvert.ok && pConvert.examples)
  check(pConvert.ok && pConvert.warnings.some((w) => w.startsWith(`${badAmounts(rows)} values do not read as numbers`)), 'item 1: convert preview warns how many become empty', pConvert.ok && pConvert.warnings)
  const pMerge = await pv({ kind: 'mergeVariants', column: 'region' })
  check(pMerge.ok && pMerge.rowsAfter === 206 && pMerge.cellsChanged === northVariants(rows), `item 1: preview mergeVariants changes ${northVariants(rows)} cells`, pMerge)
  check(pMerge.ok && pMerge.examples.some((e) => e.before === 'north' && e.after === 'North' && e.rows === 3) && pMerge.examples.some((e) => e.before === 'North ' && e.after === 'North' && e.rows === 2), 'item 1: merge preview shows "north" → "North" (3) and "North " → "North" (2)', pMerge.ok && pMerge.examples)
  const pFill = await pv({ kind: 'fillMissing', column: 'units', with: 'median' })
  check(pFill.ok && pFill.rowsAfter === 206 && pFill.cellsChanged === unitsNull(rows), `item 1: preview fillMissing fills ${unitsNull(rows)} cells`, pFill)
  check(pFill.ok && pFill.examples.length === 1 && pFill.examples[0].before === '(empty)' && pFill.examples[0].rows === unitsNull(rows), 'item 1: fill preview shows the fill value and how many rows', pFill.ok && pFill.examples)
  const pMean = await pv({ kind: 'fillMissing', column: 'units', with: 'mean' })
  check(pMean.ok && pMean.warnings.some((w) => /rounded/.test(w)), 'item 5 (preview): filling a whole-number column with the average warns it is rounded', pMean.ok && pMean.warnings)
  const pDrop = await pv({ kind: 'dropMissing', column: 'units' })
  check(pDrop.ok && pDrop.rowsBefore === 206 && pDrop.rowsAfter === 206 - unitsNull(rows) && pDrop.cellsChanged === 0, `item 1: preview dropMissing 206 → ${206 - unitsNull(rows)}`, pDrop)
  check(pDrop.ok && pDrop.examples[0]?.before.startsWith('units = empty'), 'item 1: drop preview samples start with the emptied column', pDrop.ok && pDrop.examples)
  const pBadValue = await pv({ kind: 'fillMissing', column: 'units', with: 'value', value: 'lots' })
  check(!pBadValue.ok && /not a valid value/.test(pBadValue.error), 'preview: a fill value that does not fit the column is an error', pBadValue)
  const pMissing = await pv({ kind: 'dropMissing', column: 'nope' })
  check(!pMissing.ok && /no longer in the data/.test(pMissing.error), 'preview: a missing column is an error', pMissing)
  const pNoop = await pv({ kind: 'convertType', column: 'units', to: 'number' })
  check(pNoop.ok && pNoop.cellsChanged === 0 && pNoop.warnings.some((w) => /already holds numbers/.test(w)), 'preview: converting a numeric column is a no-op', pNoop)
  const pJunk = await pv({ kind: 'explode' })
  check(!pJunk.ok, 'preview: an unknown kind is refused', pJunk)
  check(
    JSON.stringify(await objects()) === JSON.stringify(snapObjects) &&
      JSON.stringify(await db.run(`DESCRIBE ${ds().table}`)) === snapDescribe &&
      Number((await db.run(`SELECT count(*)::DOUBLE n FROM ${ds().table}`))[0].n) === snapCount &&
      ds().table === snapTable &&
      ds().rowCount === 206,
    'item 1: previews change nothing in DuckDB (objects, DESCRIBE, counts, dataset)'
  )

  // ---- 2. Dedupe ------------------------------------------------------------
  const dedupe: Step = { id: 's1', kind: 'removeDuplicates' }
  let res = await cleaning.setCleaningSteps(id, [dedupe])
  check(res.ok && res.dataset.rowCount === 200 && ds().rowCount === 200, 'item 2: dedupe drops rowCount by the 6 planted copies', res.ok ? res.dataset.rowCount : res)
  check(res.ok && res.status[0].state === 'applied' && res.status[0].rowsBefore === 206 && res.status[0].rowsAfter === 200, 'item 2: dedupe status 206 → 200', res.ok && res.status)
  const order = (await db.run(`SELECT order_no FROM ${ds().table}`)).map((r) => Number(r.order_no))
  check(order.length === 200 && order.every((v, i) => v === i + 1), 'item 2: the original row order is kept')
  check(ds().table === `${raw}_calc` && ds().base === raw, 'the calc view keeps the raw name and ds.base is the raw table', { table: ds().table, base: ds().base })
  check((await objects()).includes(`${raw}_clean`) && (await objects()).includes(raw), 'the raw table is kept next to the cleaned copy')
  check(Number((await db.run(`SELECT count(*)::DOUBLE n FROM ${raw}`))[0].n) === 206, 'the raw table is never modified')
  check((await db.profile(id)).duplicateRows === 0 && (await db.profile(id)).rowCount === 200, 'profile sees 200 rows and no duplicates')
  let found = new Set((await insights(id)).insights.map((x) => x.id))
  check(!found.has('dupes') && found.has('textparse-amount_text'), 'item 11: Insights re-runs after dedupe and no longer reports dupes', [...found].filter((x) => /dupes|textparse|variants/.test(x)))

  // ---- 3. Convert -----------------------------------------------------------
  const convert: Step = { id: 's2', kind: 'convertType', column: 'amount_text', to: 'number' }
  res = await cleaning.setCleaningSteps(id, [dedupe, convert])
  const amount = ds().columns.find((c) => c.name === 'amount_text')
  check(res.ok && amount?.type === 'DOUBLE' && amount.kind === 'numeric', 'item 3: amount_text is DOUBLE', amount)
  const amountNulls = Number((await db.run(`SELECT count(*)::DOUBLE n FROM ${ds().table} WHERE amount_text IS NULL`))[0].n)
  check(amountNulls === 2, 'item 3: the 2 bad values are NULL', amountNulls)
  const amountSum = Number((await db.run(`SELECT sum(amount_text) s FROM ${ds().table} WHERE order_no = 1`))[0].s)
  check(amountSum === 15, 'item 3: "$15" became 15', amountSum)
  check(!ds().columns.some((c) => c.name === 'amount_text #') && ds().columns.some((c) => c.name === 'region #'), 'item 3: the "amount_text #" code column is gone, "region #" stays')
  check(res.ok && res.status[1].cellsChanged === 200 && res.status[1].rowsBefore === 200, 'item 3: convert status counts 200 cells after dedupe', res.ok && res.status)
  found = new Set((await insights(id)).insights.map((x) => x.id))
  check(!found.has('dupes') && !found.has('textparse-amount_text') && found.has('variants-region'), 'item 11: after convert Insights no longer reports textparse-amount_text', [...found].filter((x) => /dupes|textparse|variants/.test(x)))

  // ---- 4. Merge -------------------------------------------------------------
  const merge: Step = { id: 's3', kind: 'mergeVariants', column: 'region' }
  res = await cleaning.setCleaningSteps(id, [dedupe, convert, merge])
  const regionCode = ds().columns.find((c) => c.name === 'region #')
  check(res.ok && JSON.stringify(regionCode?.coded?.labels) === JSON.stringify(['East', 'North', 'South', 'West']), 'item 4: the "region #" labels are merged', regionCode?.coded)
  check(res.ok && res.status[2].cellsChanged === northVariants(base), `item 4: merge changed ${northVariants(base)} cells`, res.ok && res.status[2])
  found = new Set((await insights(id)).insights.map((x) => x.id))
  check(!found.has('variants-region') && !found.has('dupes') && !found.has('textparse-amount_text'), 'item 11: after merge Insights no longer reports variants-region', [...found].filter((x) => /dupes|textparse|variants/.test(x)))

  // ---- 5. Fill and drop -----------------------------------------------------
  const nullsAfterDedupe = unitsNull(base)
  const fill: Step = { id: 's4', kind: 'fillMissing', column: 'units', with: 'mean' }
  res = await cleaning.setCleaningSteps(id, [dedupe, convert, merge, fill])
  const units = ds().columns.find((c) => c.name === 'units')
  const known = base.filter((r) => r.units !== null).map((r) => r.units as number)
  const mean = Math.round(known.reduce((s, v) => s + v, 0) / known.length)
  const filled = await db.run(`SELECT DISTINCT units, units2 FROM ${ds().table} WHERE order_no % 10 = 3`)
  check(res.ok && res.status[3].cellsChanged === nullsAfterDedupe && ds().rowCount === 200, `item 5: fill changed ${nullsAfterDedupe} cells, rows unchanged`, res.ok && res.status[3])
  check(units?.type === 'BIGINT' && units.kind === 'numeric', 'item 5: fill keeps the integer type', units)
  check(filled.length === 1 && Number(filled[0].units) === mean && Number(filled[0].units2) === mean * 2, `item 5: empty units filled with the rounded average ${mean}; units2 follows`, filled)
  const drop: Step = { id: 's5', kind: 'dropMissing', column: 'units' }
  res = await cleaning.setCleaningSteps(id, [dedupe, convert, merge, drop])
  check(res.ok && ds().rowCount === 200 - nullsAfterDedupe && res.status[3].rowsBefore === 200 && res.status[3].rowsAfter === 200 - nullsAfterDedupe, `item 5: drop removes ${nullsAfterDedupe} rows`, res.ok && res.status[3])
  check(Number((await db.run(`SELECT count(*)::DOUBLE n FROM ${ds().table}`))[0].n) === 200 - nullsAfterDedupe, 'item 5: the table has the dropped count')

  // Preview over existing steps reads the current cleaned copy.
  const pAgain = await pv({ kind: 'removeDuplicates' })
  check(pAgain.ok && pAgain.rowsBefore === 200 - nullsAfterDedupe && pAgain.rowsAfter === pAgain.rowsBefore, 'preview on top of applied steps starts from the cleaned copy', pAgain)
  check(cleaning.cleaningStepsOf(ds()).map((s) => s.id).join() === 's1,s2,s3,s5', 'cleaningStepsOf keeps the list as applied')

  // ---- 6. Remove all steps --------------------------------------------------
  res = await cleaning.setCleaningSteps(id, [])
  const objs = await objects()
  check(res.ok && ds().rowCount === 206 && res.dataset.rowCount === 206, 'item 6: back to the raw count 206', res.ok && res.dataset.rowCount)
  check(!objs.includes(`${raw}_clean`) && !objs.includes(`${raw}_clean_next`), 'item 6: t_N_clean is gone (duckdb_tables)', objs)
  check(ds().table === `${raw}_calc` && ds().base === raw && ds().columns.some((c) => c.name === 'amount_text #') && ds().columns.find((c) => c.name === 'amount_text')?.type === 'VARCHAR', 'item 6: the view is back on the raw table with its codes')
  check((await db.profile(id)).duplicateRows === 6, 'item 6: profile sees the 6 duplicates again')

  // Off, failed, noop and unsupported steps never block the rest.
  res = await cleaning.setCleaningSteps(id, [
    { id: 'm1', kind: 'convertType', column: 'gone', to: 'number' },
    { ...dedupe, enabled: false },
    { id: 'm2', kind: 'convertType', column: 'units', to: 'number' },
    { id: 'm3', kind: 'shuffle' } as unknown as Step,
    { id: 'm4', kind: 'dropMissing', column: 'units' }
  ])
  const states = res.ok ? res.status.map((s) => s.state).join() : ''
  check(res.ok && states === 'failed,off,noop,unsupported,applied', 'item 8: failed, off, noop and unsupported steps are reported', res.ok ? res.status : res)
  check(res.ok && /gone is no longer in the data/.test(res.status[0].error ?? ''), 'item 8: a missing column says so', res.ok && res.status[0])
  check(res.ok && ds().rowCount === 206 - unitsNull(rows) && res.status[4].rowsBefore === 206, 'item 8: the step after the failed one still applies', ds().rowCount)
  check(cleaning.cleaningStepsOf(ds()).length === 5, 'item 8: failed and unsupported steps stay in the list')

  // ---- 7. Strict and restore --------------------------------------------------
  await cleaning.setCleaningSteps(id, [dedupe])
  const calc2 = await calc.setCalculatedFields(id, [
    { name: 'units2', expression: '[units] * 2' },
    { name: 'code1', expression: '[amount_text #] + 1' }
  ])
  check(calc2.ok, 'a calculated field reading the "amount_text #" code applies', calc2)
  const keepColumns = JSON.stringify(ds().columns)
  const keepObjects = JSON.stringify(await objects())
  res = await cleaning.setCleaningSteps(id, [dedupe, convert])
  check(!res.ok && /code1/.test(res.error) && /Edit or delete it first/.test(res.error), 'item 7: strict mode refuses a step that breaks code1', res)
  check(JSON.stringify(ds().columns) === keepColumns && ds().rowCount === 200 && JSON.stringify(await objects()) === keepObjects && cleaning.cleaningStepsOf(ds()).length === 1, 'item 7: and leaves the state unchanged (no _clean_next left)')
  res = await cleaning.setCleaningSteps(id, [dedupe, convert], 'restore')
  check(res.ok && res.calcFailures.length === 1 && res.calcFailures[0].name === 'code1', 'item 7: restore mode applies and reports code1', res.ok ? res.calcFailures : res)
  check(ds().columns.some((c) => c.name === 'units2') && !ds().columns.some((c) => c.name === 'code1') && calc.calculatedFieldsOf(ds()).length === 1, 'item 7: units2 survives, code1 is left out')

  // ---- 9. Closing leaves nothing behind -----------------------------------------
  await db.closeDataset(id)
  const left = (await objects()).filter((n) => n === raw || n.startsWith(`${raw}_`))
  check(left.length === 0, 'item 9: closeDataset leaves no t_N* table or view', left)

  // ---- 10. Refresh prepare: cancelled or failing leaves no _clean / _clean_next ----
  const other = await db.importFile(file)
  await cleaning.setCleaningSteps(other.id, [dedupe])
  const steps = cleaning.cleaningStepsOf(db.get(other.id))
  let staged = ''
  let restored: Awaited<ReturnType<typeof cleaning.restoreCleaningSteps>> | null = null
  const failing = await db
    .importFile(file, undefined, {
      replaceId: other.id,
      prepare: async (fresh) => {
        staged = fresh.base ?? fresh.table
        restored = await cleaning.restoreCleaningSteps(fresh, steps)
        throw new Error('prepare failed')
      }
    })
    .then(() => 'resolved', (e: Error) => e.message)
  const restoredStatus = (restored as { status: { state: string }[] } | null)?.status
  check(failing === 'prepare failed' && restoredStatus?.[0]?.state === 'applied', 'item 10: restoreCleaningSteps ran inside prepare', { failing, restored })
  let after = await objects()
  check(staged !== '' && !after.some((n) => n === staged || n.startsWith(`${staged}_`)), 'item 10: a failing prepare leaves no _clean or _clean_next', after)
  const ctl = new AbortController()
  const cancelled = await db
    .importFile(file, undefined, {
      replaceId: other.id,
      signal: ctl.signal,
      prepare: async (fresh) => {
        staged = fresh.base ?? fresh.table
        await cleaning.restoreCleaningSteps(fresh, steps)
        ctl.abort()
      }
    })
    .then(() => 'resolved', (e: unknown) => (e instanceof ImportCanceledError ? 'canceled' : String(e)))
  await db.importsSettled()
  after = await objects()
  check(cancelled === 'canceled' && !after.some((n) => n === staged || n.startsWith(`${staged}_`)), 'item 10: a cancelled refresh leaves no _clean or _clean_next', { cancelled, after })
  const oldRaw = db.get(other.id).base ?? db.get(other.id).table
  check(after.includes(`${oldRaw}_clean`) && db.get(other.id).rowCount === 200, 'item 10: the dataset being refreshed keeps its cleaned data')
  // And a refresh that goes through re-applies the steps and retires the old tables.
  let refreshed: { status: { state: string }[]; calcFailures: unknown[] } | null = null
  await db.importFile(file, undefined, {
    replaceId: other.id,
    prepare: async (fresh) => {
      refreshed = await cleaning.restoreCleaningSteps(fresh, cleaning.cleaningStepsOf(db.get(other.id)))
    }
  })
  after = await objects()
  check(
    (refreshed as { status: { state: string }[] } | null)?.status[0].state === 'applied' && Array.isArray((refreshed as { calcFailures: unknown[] } | null)?.calcFailures) && db.get(other.id).rowCount === 200 && !after.some((n) => n === oldRaw || n.startsWith(`${oldRaw}_`)),
    'a completed refresh re-applies the steps ({ status, calcFailures }) and drops the old tables',
    { refreshed, after }
  )
  check(cleaning.cleaningStepsOf(db.get(other.id)).length === 1, 'the refreshed dataset remembers its steps')
  await db.closeDataset(other.id)

  // ---- Column names that collide with the hidden row column ----
  const odd = join(dir, 'odd.csv')
  writeFileSync(odd, ['rowid,__sl_row,v', '3,a,x', '1,b,y', '3,a,x', '2,c,z'].join('\n'))
  const oddInfo = await db.importFile(odd)
  res = await cleaning.setCleaningSteps(oddInfo.id, [dedupe])
  const oddRows = await db.run(`SELECT * FROM ${db.get(oddInfo.id).table}`)
  check(res.ok && oddRows.map((r) => `${r.rowid}${r.__sl_row}`).join() === '3a,1b,2c' && Object.keys(oddRows[0]).join() === 'rowid,__sl_row,v', 'columns named rowid and __sl_row survive dedupe in file order', oddRows)
  await db.closeDataset(oddInfo.id)

  check((await objects()).length === 0, 'nothing is left in DuckDB at the end', await objects())
} finally {
  rmSync(dir, { recursive: true, force: true })
}

console.log(failures ? `\n${failures} check(s) failed` : '\nall checks passed')
process.exit(failures ? 1 : 0)
