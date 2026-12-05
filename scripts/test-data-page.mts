// Data tab paging: boundaries, sort (nulls last, stable ties), search, totals, hostile names and strings, calculated fields.
// Usage: node --experimental-strip-types scripts/test-data-page.mts
import { registerHooks } from 'node:module'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

// The app's sources use extensionless imports (bundler style); let Node resolve them to .ts.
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

let failures = 0
const check = (ok: unknown, label: string, detail?: unknown): void => {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${label}${detail === undefined ? '' : `  ${typeof detail === 'string' ? detail : JSON.stringify(detail)}`}`)
  if (!ok) failures++
}
const rejects = async (fn: () => Promise<unknown>, pattern: RegExp, label: string): Promise<void> => {
  try {
    await fn()
    check(false, label, 'did not throw')
  } catch (e) {
    check(pattern.test(String(e instanceof Error ? e.message : e)), label, String(e instanceof Error ? e.message : e))
  }
}

// ---------------------------------------------------------------------------
// The retail sample: 5,000-ish rows, text columns that get automatic numeric codes.
// ---------------------------------------------------------------------------
const ds = await db.importFile(fileURLToPath(new URL('../sample-data/retail-orders.csv', import.meta.url)))
const N = ds.rowCount
const shown = ds.columns.filter((c) => !c.coded).map((c) => c.name)
check(ds.columns.some((c) => c.coded), 'sample has coded twin columns to exclude', ds.columns.filter((c) => c.coded).map((c) => c.name))

const first = await db.dataPage({ datasetId: ds.id, offset: 0 })
check(first.total === N, 'total is the full row count', [first.total, N])
check(first.rows.length === 100 && first.limit === 100, 'default page is 100 rows', first.rows.length)
check(JSON.stringify(Object.keys(first.rows[0])) === JSON.stringify(shown), 'coded columns excluded, order kept', Object.keys(first.rows[0]))
const legacy = await db.preview(ds.id, 100)
check(JSON.stringify(legacy) === JSON.stringify(first.rows), 'unsorted first page equals preview()')

// Paging boundaries: pages tile the table exactly, no overlap and no gap.
const size = 300
const rowKey = (r: unknown): string => JSON.stringify(r)
const seen: string[] = []
for (let off = 0; off < N; off += size) {
  const p = await db.dataPage({ datasetId: ds.id, offset: off, limit: size })
  if (off + size <= N) check(p.rows.length === size, `page at ${off} is full`)
  seen.push(...p.rows.map(rowKey))
}
// The sample has a few exact duplicate rows, so compare whole rows as a multiset.
const everyRow = [...seen].sort()
check(seen.length === N, 'unsorted pages cover every row', [seen.length, N])
const sameRows = (got: string[]): boolean => got.length === N && JSON.stringify([...got].sort()) === JSON.stringify(everyRow)
const lastOff = Math.floor((N - 1) / size) * size
const lastPage = await db.dataPage({ datasetId: ds.id, offset: lastOff, limit: size })
check(lastPage.rows.length === N - lastOff, 'last page is short', lastPage.rows.length)
const beyond = await db.dataPage({ datasetId: ds.id, offset: N + 1000, limit: 50 })
check(beyond.rows.length === 0 && beyond.total === N, 'offset past the end gives no rows but the total')
const clamped = await db.dataPage({ datasetId: ds.id, offset: -5, limit: 100000 })
check(clamped.offset === 0 && clamped.limit === db.DATA_PAGE_MAX && clamped.rows.length === Math.min(N, db.DATA_PAGE_MAX), 'offset and limit are clamped', [clamped.offset, clamped.limit])
const junk = await db.dataPage({ datasetId: ds.id, offset: Number.NaN, limit: Number.NaN })
check(junk.offset === 0 && junk.limit === 100, 'NaN offset / limit fall back to defaults')

// Sort: ordering, direction, and pages of a sorted table are disjoint and complete even with many ties.
const asc = await db.dataPage({ datasetId: ds.id, offset: 0, limit: 500, sort: { column: 'sales', dir: 'asc' } })
const desc = await db.dataPage({ datasetId: ds.id, offset: 0, limit: 500, sort: { column: 'sales', dir: 'desc' } })
const sales = (rows: typeof asc.rows): number[] => rows.map((r) => Number(r.sales))
check(sales(asc.rows).every((v, i, a) => i === 0 || a[i - 1] <= v), 'sales ascending')
check(sales(desc.rows).every((v, i, a) => i === 0 || a[i - 1] >= v), 'sales descending')
check(asc.sort?.column === 'sales' && asc.sort.dir === 'asc', 'result echoes the sort')
for (const column of ['region', 'ship_days', 'order_date']) {
  const ids: string[] = []
  for (let off = 0; off < N; off += 250) {
    const p = await db.dataPage({ datasetId: ds.id, offset: off, limit: 250, sort: { column, dir: 'desc' } })
    ids.push(...p.rows.map(rowKey))
  }
  check(sameRows(ids), `sorted by ${column} (many ties): pages never overlap or skip`, ids.length)
  const again = await db.dataPage({ datasetId: ds.id, offset: 250, limit: 250, sort: { column, dir: 'desc' } })
  check(JSON.stringify(again.rows.map(rowKey)) === JSON.stringify(ids.slice(250, 500)), `sorted by ${column}: repeating a page gives the same rows`)
}

// Search: case-insensitive, any column, count matches paging.
const lower = await db.dataPage({ datasetId: ds.id, offset: 0, limit: 500, search: 'home office' })
const upper = await db.dataPage({ datasetId: ds.id, offset: 0, limit: 500, search: 'HOME OFFICE' })
const [{ n: expectHome }] = await db.run(`SELECT count(*)::DOUBLE n FROM ${db.get(ds.id).table} WHERE segment = 'Home Office'`)
check(lower.total === Number(expectHome) && lower.total === upper.total && lower.total > 0, 'search ignores case and counts matches', [lower.total, upper.total, expectHome])
check(lower.rows.every((r) => r.segment === 'Home Office'), 'every returned row matches')
const byNumber = await db.dataPage({ datasetId: ds.id, offset: 0, limit: 500, search: 'ORD-10001' })
check(byNumber.total === 1 && byNumber.rows[0].order_id === 'ORD-10001', 'search finds one id', byNumber.total)
const byDate = await db.dataPage({ datasetId: ds.id, offset: 0, limit: 500, search: '2022-10-04' })
check(byDate.total > 0 && byDate.rows.every((r) => String(r.order_date).includes('2022-10-04')), 'search matches dates cast to text', byDate.total)
const padded = await db.dataPage({ datasetId: ds.id, offset: 0, search: '  home office  ' })
check(padded.total === lower.total && padded.search === 'home office', 'search is trimmed')
const none = await db.dataPage({ datasetId: ds.id, offset: 0, search: 'no-such-value-zzz' })
check(none.total === 0 && none.rows.length === 0, 'no match: empty rows, total 0')
const blank = await db.dataPage({ datasetId: ds.id, offset: 0, search: '   ' })
check(blank.total === N, 'blank search means no search')
const codeSearch = await db.dataPage({ datasetId: ds.id, offset: 0, search: ds.columns.find((c) => c.coded)?.name ?? '#' })
check(codeSearch.total === 0, 'the name of a coded column matches nothing (codes are not searched)')
// Search plus sort plus paging together.
const combo: string[] = []
for (let off = 0; off < lower.total; off += 200) {
  const p = await db.dataPage({ datasetId: ds.id, offset: off, limit: 200, search: 'home office', sort: { column: 'profit', dir: 'asc' } })
  combo.push(...p.rows.map(rowKey))
}
const homeRows: string[] = []
for (let off = 0; off < lower.total; off += 500) homeRows.push(...(await db.dataPage({ datasetId: ds.id, offset: off, limit: 500, search: 'home office' })).rows.map(rowKey))
homeRows.sort()
check(combo.length === lower.total && JSON.stringify([...combo].sort()) === JSON.stringify(homeRows), 'search + sort pages tile the matches', [combo.length, lower.total])

// Unknown or coded columns are refused, never pasted into SQL.
await rejects(() => db.dataPage({ datasetId: ds.id, offset: 0, sort: { column: 'nope', dir: 'asc' } }), /Unknown sort field/, 'unknown sort column refused')
await rejects(() => db.dataPage({ datasetId: ds.id, offset: 0, sort: { column: 'sales" ; DROP TABLE t_1; --', dir: 'asc' } }), /Unknown sort field/, 'hostile sort column refused')
const coded = ds.columns.find((c) => c.coded)
if (coded) await rejects(() => db.dataPage({ datasetId: ds.id, offset: 0, sort: { column: coded.name, dir: 'asc' } }), /Unknown sort field/, 'coded column cannot be sorted by')
await rejects(() => db.dataPage({ datasetId: 'ds-missing', offset: 0 }), /no longer loaded/, 'unknown dataset refused')
const weirdDir = await db.dataPage({ datasetId: ds.id, offset: 0, sort: { column: 'sales', dir: 'desc; DROP TABLE x' as 'desc' } })
check(weirdDir.sort?.dir === 'asc', 'an unexpected direction is not pasted into SQL (falls back to asc)')

// ---------------------------------------------------------------------------
// Nulls, hostile column names, hostile search strings.
// ---------------------------------------------------------------------------
const dir = await mkdtemp(join(tmpdir(), 'sightline-page-'))
try {
  const csv = [
    // Column names with a double quote, a space, a percent sign, a backslash and a quote of the other kind.
    ['id', 'we"ird', '50% off', 'back\\slash', "it's", 'amount'].map((h) => `"${h.replace(/"/g, '""')}"`).join(','),
    '1,"say ""hi""",100%,C:\\temp\\a,"o\'neil",5',
    '2,plain,50 percent,C:\\temp\\b,"O\'NEIL",',
    '3,,,,,10',
    '4,UPPER,under_score,x,y,2',
    '5,Zeta,,x,y,',
    '6,alpha,,x,y,7',
    '7,Beta,,x,y,7',
    '8,%,%,\\,\',7'
  ].join('\n')
  const file = join(dir, 'hostile.csv')
  await writeFile(file, csv)
  const h = await db.importFile(file)
  check(h.rowCount === 8, 'hostile file imported', h.rowCount)

  const all = await db.dataPage({ datasetId: h.id, offset: 0 })
  check(all.total === 8 && all.rows.length === 8, 'all rows come back with odd column names')
  check(all.rows[0]['we"ird'] === 'say "hi"' && all.rows[0]['back\\slash'] === 'C:\\temp\\a', 'values under odd names are intact')

  // Nulls last in both directions.
  for (const d of ['asc', 'desc'] as const) {
    const p = await db.dataPage({ datasetId: h.id, offset: 0, sort: { column: 'amount', dir: d } })
    const a = p.rows.map((r) => r.amount)
    const nonNull = a.filter((v) => v !== null).map(Number)
    const sorted = [...nonNull].sort((x, y) => (d === 'asc' ? x - y : y - x))
    const nullsAtEnd = a.slice(nonNull.length).every((v) => v === null) && a.slice(0, nonNull.length).every((v) => v !== null)
    check(nullsAtEnd && JSON.stringify(nonNull) === JSON.stringify(sorted), `amount ${d}: values ordered, nulls last`, a)
  }
  // Ties on amount (7, 7, 7) always come out in the same order, with or without paging.
  const tieOrder = async (limit: number): Promise<string[]> => {
    const out: string[] = []
    for (let off = 0; off < 8; off += limit) out.push(...(await db.dataPage({ datasetId: h.id, offset: off, limit, sort: { column: 'amount', dir: 'asc' } })).rows.map((r) => String(r.id)))
    return out
  }
  const whole = await tieOrder(8)
  check(JSON.stringify(whole) === JSON.stringify(await tieOrder(3)) && JSON.stringify(whole) === JSON.stringify(await tieOrder(1)), 'ties keep one order whatever the page size', whole)
  // Text sorts ignore case: alpha, Beta, plain, UPPER, Zeta; null last.
  const text = await db.dataPage({ datasetId: h.id, offset: 0, sort: { column: 'we"ird', dir: 'asc' } })
  const names = text.rows.map((r) => r['we"ird'])
  check(JSON.stringify(names.slice(0, 5)) === JSON.stringify(['%', 'alpha', 'Beta', 'plain', 'say "hi"']), 'text sort is case-insensitive', names)
  check(names[names.length - 1] === null, 'text sort puts null last')

  // Hostile search strings are literal text.
  const find = async (search: string): Promise<number[]> => (await db.dataPage({ datasetId: h.id, offset: 0, search })).rows.map((r) => Number(r.id)).sort((a, b) => a - b)
  check(JSON.stringify(await find('%')) === JSON.stringify([1, 8]), 'search "%" matches only a literal percent sign', await find('%'))
  check(JSON.stringify(await find('_')) === JSON.stringify([4]), 'search "_" is not a wildcard', await find('_'))
  check(JSON.stringify(await find('\\')) === JSON.stringify([1, 2, 8]), 'search with a backslash is literal', await find('\\'))
  check(JSON.stringify(await find('C:\\temp\\a')) === JSON.stringify([1]), 'path with backslashes found', await find('C:\\temp\\a'))
  check(JSON.stringify(await find("o'neil")) === JSON.stringify([1, 2]), 'single quote is escaped; case folded', await find("o'neil"))
  check(JSON.stringify(await find('say "hi"')) === JSON.stringify([1]), 'double quote in the search', await find('say "hi"'))
  check((await find("'; DROP TABLE " + db.get(h.id).table + "; --")).length === 0, 'injection attempt matches nothing')
  check((await find("' OR 1=1 --")).length === 0, "OR 1=1 does not match everything")
  check((await find('%%')).length === 0 && (await find('%_')).length === 0, 'wildcard sequences are literal')
  check((await db.dataPage({ datasetId: h.id, offset: 0 })).total === 8, 'table intact after hostile searches')
  check((await find('x'.repeat(5000))).length === 0, 'very long search is accepted (truncated), matches nothing')
  check((await db.dataPage({ datasetId: h.id, offset: 0, search: 'x'.repeat(5000) })).search.length === db.DATA_SEARCH_MAX, 'search is capped in length')

  // Hostile sort column names that exist are quoted correctly.
  for (const column of ['we"ird', '50% off', 'back\\slash', "it's"]) {
    const p = await db.dataPage({ datasetId: h.id, offset: 0, sort: { column, dir: 'desc' } })
    check(p.rows.length === 8 && p.sort?.column === column, `sort by ${JSON.stringify(column)}`)
  }

  // Calculated fields: shown, sortable, searchable, and gone again when removed.
  const set = await calc.setCalculatedFields(h.id, [
    { name: 'double "amt"', expression: '[amount] * 2' },
    { name: 'label', expression: "'row ' || TEXT([id])" }
  ])
  check(set.ok, 'calculated fields defined', set)
  if (set.ok) {
    const after = await db.dataPage({ datasetId: h.id, offset: 0, sort: { column: 'double "amt"', dir: 'desc' } })
    check(Number(after.rows[0]['double "amt"']) === 20 && Number(after.rows[0].id) === 3, 'sort by a calculated number field', after.rows.slice(0, 2))
    check(after.rows.slice(-2).every((r) => r['double "amt"'] === null), 'calculated field nulls last')
    check(Object.keys(after.rows[0]).includes('label') && Object.keys(after.rows[0]).length === 8, 'calculated columns appear, codes still excluded', Object.keys(after.rows[0]))
    const bySearch = await db.dataPage({ datasetId: h.id, offset: 0, search: 'ROW 6' })
    check(bySearch.total === 1 && Number(bySearch.rows[0].id) === 6, 'search reaches calculated text fields', bySearch.total)
    const bySort = await db.dataPage({ datasetId: h.id, offset: 0, sort: { column: 'label', dir: 'desc' } })
    check(bySort.rows[0].label === 'row 8', 'sort by a calculated text field', bySort.rows[0].label)
  }
  const removed = await calc.setCalculatedFields(h.id, [])
  check(removed.ok, 'calculated fields cleared')
  await rejects(() => db.dataPage({ datasetId: h.id, offset: 0, sort: { column: 'label', dir: 'asc' } }), /Unknown sort field/, 'a removed calculated field cannot be sorted by')

  // Coded twins on a text column: excluded from rows, search and sort.
  const codedDs = await db.importFile(fileURLToPath(new URL('../sample-data/retail-orders.csv', import.meta.url)))
  const keys = Object.keys((await db.dataPage({ datasetId: codedDs.id, offset: 0, limit: 1 })).rows[0])
  check(!keys.some((k) => k.endsWith(' #') || k.endsWith('#')), 'no "#" twin columns in a page', keys)
} finally {
  await rm(dir, { recursive: true, force: true })
}

console.log(failures === 0 ? '\nAll data-page checks passed.' : `\n${failures} data-page check(s) FAILED.`)
process.exit(failures === 0 ? 0 : 1)



