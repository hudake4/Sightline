// Sort control for bar charts (#48): the query orders categories by value or name and takes the top-N in that order,
// the chart draws them in the order it receives, and the choice is saved with the chart (workspace and pins).
// Runs real DuckDB, no Electron.   node --experimental-strip-types scripts/test-bar-sort.mts
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { register } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { BarSort, ChartResult, ChartSpec } from '../src/shared/types.ts'

// Some renderer sources import each other without extensions (bundler style); teach plain node to find the .ts files.
register(
  'data:text/javascript,' +
    encodeURIComponent(`export async function resolve(s, c, next) {
      try { return await next(s, c) } catch (e) { if (s.startsWith('.')) return next(s + '.ts', c); throw e }
    }`)
)
const db = await import('../src/main/db.ts')
const ex = await import('../src/main/exportData.ts')
const files = await import('../src/main/workspaceFile.ts')
const ws = await import('../src/shared/workspace.ts')
const { BAR_SORTS, fitSort, isBarSort, sortApplies } = await import('../src/shared/barSort.ts')
const { buildOption } = await import('../src/renderer/src/lib/chartOption.ts')
const { dictionariesFor, resultTableData } = await import('../src/renderer/src/lib/resultTable.ts')
const st = await import('../src/renderer/src/lib/workspaceState.ts')
const { defaultSpec } = await import('../src/renderer/src/lib/state.ts')

const dir = mkdtempSync(join(tmpdir(), 'sightline-sort-'))
let passed = 0
const test = async (name: string, fn: () => Promise<void> | void): Promise<void> => {
  try {
    await fn()
    passed++
    console.log('ok  ', name)
  } catch (e) {
    console.error('FAIL', name)
    throw e
  }
}

// Category totals of amt: Date 70, Zed 50, apple 30, Banana 30 (a tie), cherry 10, eggplant 5.
// Names mix upper and lower case on purpose: a plain byte compare would put Banana, Date and Zed before apple.
const csv = join(dir, 'sales.csv')
writeFileSync(
  csv,
  [
    'cat,region,level,amt',
    'Zed,e,Low,20', 'Zed,w,Low,30',
    'apple,e,High,10', 'apple,w,High,20',
    'Banana,e,Medium,10', 'Banana,w,Medium,20',
    'cherry,e,Low,4', 'cherry,w,Low,6',
    'Date,e,High,30', 'Date,w,High,40',
    'eggplant,e,Medium,2', 'eggplant,w,Medium,3'
  ].join('\n') + '\n'
)
const ds = await db.importFile(csv)
assert.ok(ds.columns.some((c) => c.name === 'level #' && c.coded), 'the Low/Medium/High column has a code twin')

const spec = (over: Partial<ChartSpec> = {}): ChartSpec => ({ datasetId: ds.id, chart: 'bar', x: 'cat', y: 'amt', agg: 'sum', timeBin: 'month', filters: [], limit: 30, ...over })
const xs = async (over: Partial<ChartSpec>): Promise<string[]> => [...new Set((await db.chart(spec(over))).rows.map((r) => String(r.x)))]
const OLD_ORDER = ['Date', 'Zed', 'Banana', 'apple', 'cherry', 'eggplant']

await test('AC-48.1 no sort and value-desc give today\'s order, rows and truncation', async () => {
  const plain = await db.chart(spec())
  assert.deepEqual(plain.rows.map((r) => r.x), OLD_ORDER)
  assert.deepEqual(await db.chart(spec({ sort: 'value-desc' })), plain)
  const cut = await db.chart(spec({ limit: 3 }))
  assert.deepEqual(await db.chart(spec({ limit: 3, sort: 'value-desc' })), cut)
  assert.equal(cut.truncated, true)
})

await test('AC-48.1 color split: value-desc keeps the same categories and numbers as today', async () => {
  const key = (rows: ChartResult['rows']): string[] => rows.map((r) => `${r.x}|${r.c}|${r.y}`).sort()
  const plain = await db.chart(spec({ color: 'region', limit: 3 }))
  const sorted = await db.chart(spec({ color: 'region', limit: 3, sort: 'value-desc' }))
  assert.deepEqual(key(sorted.rows), key(plain.rows))
  assert.equal(sorted.truncated, plain.truncated)
  // Today's SQL orders colored rows by name; with a sort they follow the category order (checked below).
  assert.deepEqual([...new Set(sorted.rows.map((r) => r.x))], ['Date', 'Zed', 'Banana'])
})

await test('AC-48.2 value-asc lists the smallest first and breaks the tie by name', async () => {
  assert.deepEqual(await xs({ sort: 'value-asc' }), ['eggplant', 'cherry', 'Banana', 'apple', 'Zed', 'Date'])
  const r = await db.chart(spec({ sort: 'value-asc' }))
  assert.deepEqual(r.rows.map((x) => x.y), [5, 10, 30, 30, 50, 70])
})

await test('AC-48.2 a measure with empty groups still sorts, empty ones last', async () => {
  const f = join(dir, 'gaps.csv')
  writeFileSync(f, 'k,v\na,\na,\nb,1\nb,2\nc,5\nc,9\n')
  const g = await db.importFile(f)
  const run = async (sort: BarSort): Promise<string[]> => (await db.chart({ datasetId: g.id, chart: 'bar', x: 'k', y: 'v', agg: 'avg', timeBin: 'month', filters: [], limit: 30, sort })).rows.map((r) => String(r.x))
  assert.deepEqual(await run('value-asc'), ['b', 'c', 'a'])
  assert.deepEqual(await run('value-desc'), ['c', 'b', 'a'])
  await db.closeDataset(g.id)
})

await test('AC-48.3 alpha is A to Z ignoring case, with exact text as the tie-break', async () => {
  assert.deepEqual(await xs({ sort: 'alpha' }), ['apple', 'Banana', 'cherry', 'Date', 'eggplant', 'Zed'])
  // Same name apart from case: both are kept, upper case first.
  const f = join(dir, 'case.csv')
  writeFileSync(f, 'k,v\nb,1\nB,2\na,3\nA,4\n')
  const c = await db.importFile(f)
  const r = await db.chart({ datasetId: c.id, chart: 'bar', x: 'k', y: 'v', agg: 'sum', timeBin: 'month', filters: [], limit: 30, sort: 'alpha' })
  assert.deepEqual(r.rows.map((x) => x.x), ['A', 'a', 'B', 'b'])
  await db.closeDataset(c.id)
})

await test('AC-48.4 top-N: the sort picks which categories are kept (no color split)', async () => {
  assert.deepEqual(await xs({ sort: 'value-desc', limit: 3 }), ['Date', 'Zed', 'Banana'])
  assert.deepEqual(await xs({ sort: 'value-asc', limit: 3 }), ['eggplant', 'cherry', 'Banana'])
  assert.deepEqual(await xs({ sort: 'alpha', limit: 3 }), ['apple', 'Banana', 'cherry'])
  for (const sort of BAR_SORTS) assert.equal((await db.chart(spec({ sort, limit: 3 }))).truncated, true)
  assert.equal((await db.chart(spec({ sort: 'alpha', limit: 6 }))).truncated, false)
})

await test('AC-48.4 top-N with a color split keeps the same categories, in order, each with all its series', async () => {
  const want: Record<BarSort, string[]> = { 'value-desc': ['Date', 'Zed', 'Banana'], 'value-asc': ['eggplant', 'cherry', 'Banana'], alpha: ['apple', 'Banana', 'cherry'] }
  for (const sort of BAR_SORTS) {
    const r = await db.chart(spec({ sort, limit: 3, color: 'region' }))
    assert.deepEqual([...new Set(r.rows.map((x) => x.x))], want[sort], sort)
    assert.equal(r.rows.length, 6, `${sort}: two series for each of three categories`)
    assert.equal(r.truncated, true, sort)
    // Rows of one category are together, series in name order, and every number is that category's own.
    assert.deepEqual(r.rows.map((x) => x.c), ['e', 'w', 'e', 'w', 'e', 'w'])
    const total = (cat: string): number => r.rows.filter((x) => x.x === cat).reduce((s, x) => s + (x.y ?? 0), 0)
    for (const cat of want[sort]) assert.equal(total(cat), { Date: 70, Zed: 50, Banana: 30, apple: 30, cherry: 10, eggplant: 5 }[cat])
  }
})

await test('AC-48.4 a split with a sort uses the category total, not the series order', async () => {
  // Series w is bigger than e everywhere; categories still rank by their overall value.
  const r = await db.chart(spec({ sort: 'value-asc', color: 'region', limit: 30 }))
  assert.deepEqual([...new Set(r.rows.map((x) => x.x))], ['eggplant', 'cherry', 'Banana', 'apple', 'Zed', 'Date'])
  const avg = await db.chart(spec({ sort: 'value-desc', agg: 'avg', color: 'region', limit: 2 }))
  assert.deepEqual([...new Set(avg.rows.map((x) => x.x))], ['Date', 'Zed'])
})

await test('a coded X: the chosen sort replaces the dictionary order and still takes the top-N', async () => {
  const lv = (over: Partial<ChartSpec>): Promise<string[]> => xs({ x: 'level #', ...over })
  assert.deepEqual(await lv({}), ['Low', 'Medium', 'High'], 'no sort: dictionary order, as before')
  assert.deepEqual(await lv({ sort: 'value-desc' }), ['High', 'Low', 'Medium'])
  assert.deepEqual(await lv({ sort: 'value-asc' }), ['Medium', 'Low', 'High'])
  assert.deepEqual(await lv({ sort: 'alpha' }), ['High', 'Low', 'Medium'])
  assert.deepEqual(await lv({ sort: 'value-asc', limit: 2 }), ['Medium', 'Low'])
  assert.deepEqual(await lv({ sort: 'value-desc', color: 'region' }), ['High', 'Low', 'Medium'])
})

await test('a sort does not touch dates, numbers, other chart types or a chart without X', async () => {
  const sameAs = async (over: Partial<ChartSpec>): Promise<void> => {
    assert.deepEqual(await db.chart(spec({ ...over, sort: 'alpha' })), await db.chart(spec(over)), JSON.stringify(over))
  }
  await sameAs({ x: 'amt' })
  await sameAs({ x: undefined })
  await sameAs({ chart: 'line' })
  await sameAs({ chart: 'pie' })
  await sameAs({ chart: 'funnel' })
})

await test('a hand-edited sort value is ignored by the query', async () => {
  assert.deepEqual(await db.chart(spec({ sort: 'DROP TABLE x' as unknown as BarSort })), await db.chart(spec()))
})

// ---- renderer: the chart draws what the query returns ----
const dict = (s: ChartSpec) => dictionariesFor(s, ds)
const draw = (s: ChartSpec, res: ChartResult, extra: { xKind?: 'text' | 'numeric' | 'temporal'; xCoded?: boolean } = {}) => {
  const opt = buildOption(s, res, { dark: false, xKind: extra.xKind ?? 'text', ...(extra.xCoded ? { xCoded: true } : {}) }) as Record<string, { type?: string; data?: string[]; inverse?: boolean }> & { series: { name: string; data: (number | null)[] }[] }
  return { opt, cats: (opt.xAxis?.type === 'category' ? opt.xAxis.data : opt.yAxis.data) as string[], horizontal: opt.yAxis?.type === 'category' }
}
const rows = (pairs: [string, number][]): ChartResult => ({ rows: pairs.map(([x, y]) => ({ x, y })), truncated: false, matched: 0 })

await test('AC-48.5 vertical bar: categories are drawn in the order of the rows for every sort', () => {
  const res = rows([['b', 1], ['c', 9], ['a', 5]])
  assert.deepEqual(draw(spec(), res).cats, ['c', 'a', 'b'], 'no sort: the chart orders by value itself, as before')
  for (const sort of BAR_SORTS) {
    const d = draw(spec({ sort }), res)
    assert.equal(d.horizontal, false)
    assert.deepEqual(d.cats, ['b', 'c', 'a'], sort)
    assert.deepEqual(d.opt.series[0].data, [1, 9, 5], 'values follow their categories')
  }
})

await test('AC-48.5 horizontal bar (more than 7 categories): rows order, first row at the top', () => {
  const names = ['n1', 'n2', 'n3', 'n4', 'n5', 'n6', 'n7', 'n8', 'n9']
  const asc = rows(names.map((n, i) => [n, i + 1]))
  const desc = rows([...names].reverse().map((n, i) => [n, 9 - i]))
  for (const sort of BAR_SORTS) {
    const d = draw(spec({ sort }), asc)
    assert.equal(d.horizontal, true)
    assert.deepEqual(d.cats, names, sort)
    assert.equal(d.opt.yAxis.inverse, true, 'the first category is drawn at the top')
  }
  assert.deepEqual(draw(spec({ sort: 'value-desc' }), desc).cats, [...names].reverse())
  assert.deepEqual(draw(spec(), asc).cats, [...names].reverse(), 'no sort: unchanged, re-sorted by value')
})

await test('AC-48.5 color split draws each series against the ordered categories', () => {
  const res: ChartResult = {
    rows: [{ x: 'b', c: 'e', y: 1 }, { x: 'b', c: 'w', y: 2 }, { x: 'a', c: 'e', y: 8 }, { x: 'a', c: 'w', y: 7 }],
    truncated: false,
    matched: 0
  }
  const d = draw(spec({ sort: 'value-asc', color: 'region' }), res)
  assert.deepEqual(d.cats, ['b', 'a'])
  assert.deepEqual(d.opt.series.map((s: { name: string; data: number[] }) => [s.name, s.data]), [['e', [1, 8]], ['w', [2, 7]]])
})

await test('AC-48.5 a sort on a chart that cannot use it is ignored by the renderer', () => {
  const res = rows([['b', 1], ['c', 9], ['a', 5]])
  assert.deepEqual(draw(spec({ sort: 'alpha' }), res, { xKind: 'numeric' }).cats, ['b', 'c', 'a'], 'numeric X: row order, as before')
  assert.deepEqual(draw(spec({ chart: 'line', sort: 'alpha' }), res).cats, ['b', 'c', 'a'])
})

await test('AC-48.5 a coded X with a sort draws in the order of the rows (no dictionary re-sort)', async () => {
  const s = spec({ x: 'level #', sort: 'value-desc' })
  const res = await db.chart(s)
  const d = draw(s, res, { xKind: 'numeric', xCoded: true })
  assert.deepEqual(d.cats, ['High', 'Low', 'Medium'])
})

// ---- Table view and exports follow the sorted rows ----
await test('AC-48.6 the Table view and the exported file list rows in the sorted order', async () => {
  for (const [sort, want] of [['value-asc', ['eggplant', 'cherry', 'Banana', 'apple', 'Zed', 'Date']], ['alpha', ['apple', 'Banana', 'cherry', 'Date', 'eggplant', 'Zed']], ['value-desc', OLD_ORDER]] as [BarSort, string[]][]) {
    const s = spec({ sort })
    const res = await db.chart(s)
    const table = resultTableData(s, res, dict(s))
    assert.deepEqual(table.rows.map((r) => r[0]), want, sort)
    const file = join(dir, `${sort}.csv`)
    await ex.exportTableFile(file, 'csv', table)
    const lines = readFileSync(file, 'utf8').trim().split(/\r?\n/)
    assert.deepEqual(lines.slice(1).map((l) => l.split(',')[0]), want, `${sort} export`)
  }
})

// ---- saved with the chart ----
await test('AC-48.7 sanitizeSpec keeps a valid sort, drops a bad one, and old specs load unchanged', () => {
  const base = { chart: 'bar', x: 'cat', y: 'amt', timeBin: 'month', agg: 'sum', filters: [], limit: 30 }
  for (const sort of BAR_SORTS) assert.equal(ws.sanitizeSpec({ ...base, sort })?.sort, sort)
  for (const bad of ['sideways', '', 3, null, true, {}, ['alpha']]) {
    const s = ws.sanitizeSpec({ ...base, sort: bad })
    assert.ok(s && !('sort' in s), `dropped ${JSON.stringify(bad)}`)
  }
  assert.deepEqual(ws.sanitizeSpec(base), base)
  assert.equal(isBarSort('alpha'), true)
  assert.equal(isBarSort('ALPHA'), false)
})

await test('AC-48.7 reconcileSpec keeps the sort when columns change', () => {
  const r = ws.reconcileSpec({ ...ws.sanitizeSpec({ chart: 'bar', x: 'cat', y: 'gone', agg: 'sum', timeBin: 'month', filters: [], limit: 30, sort: 'alpha' })! }, [{ name: 'cat' }])
  assert.equal(r.spec.sort, 'alpha')
  assert.deepEqual(r.dropped, ['gone'])
})

await test('AC-48.7 the sort survives save and open for the Explore chart and for a pinned chart', async () => {
  const info = await db.importFile(csv)
  const explore = { ...defaultSpec(info), chart: 'bar', x: 'cat', y: 'amt', agg: 'sum', limit: 3, sort: 'value-asc' }
  const pinned = { chart: 'bar', x: 'cat', y: 'amt', timeBin: 'month', agg: 'sum', filters: [], limit: 4, sort: 'alpha', color: 'region' }
  const state0 = {
    datasets: [info],
    specs: { [info.id]: explore },
    calcs: {},
    pins: [{ id: 'p1', title: 'Sales by cat', path: info.path, spec: pinned }],
    unresolved: [],
    tab: 'dashboard',
    activeId: info.id,
    base: null
  } as never as import('../src/renderer/src/lib/workspaceState.ts').SessionState
  const file = join(dir, 'sort.sightline')
  await files.saveWorkspaceFile(st.toWorkspace(state0), file)
  const onDisk = JSON.parse(readFileSync(file, 'utf8'))
  assert.equal(onDisk.datasets[0].spec.sort, 'value-asc')
  assert.equal(onDisk.pins[0].spec.sort, 'alpha')
  await db.closeDataset(info.id)
  const { workspace, warnings, found } = await files.loadWorkspaceFile(file)
  assert.deepEqual(warnings, [])
  const opened = { file, restored: false, workspace, warnings, entries: await files.loadEntries(workspace, found) }
  const { state, notes } = st.fromOpened(opened as never, defaultSpec)
  assert.equal(notes.length, 0, notes.join('\n'))
  const back = state.datasets[0]
  assert.equal(state.specs[back.id].sort, 'value-asc')
  assert.equal(state.pins[0].spec.sort, 'alpha')
  // The restored charts query the same rows as before saving.
  assert.deepEqual((await db.chart(state.specs[back.id])).rows.map((r) => r.x), ['eggplant', 'cherry', 'Banana'])
  assert.deepEqual([...new Set((await db.chart({ ...state.pins[0].spec, datasetId: back.id })).rows.map((r) => r.x))], ['apple', 'Banana', 'cherry', 'Date'])
  await db.closeDataset(back.id)
})

// ---- the control: which charts and fields offer it ----
await test('AC-48.8 the sort applies to bars of categories only; fitSort clears it everywhere else', () => {
  const text = { kind: 'text' as const }
  const bool = { kind: 'boolean' as const }
  const code = { kind: 'numeric' as const, coded: { source: 'level', labels: ['Low', 'High'] } }
  const num = { kind: 'numeric' as const }
  const date = { kind: 'temporal' as const }
  assert.equal(sortApplies('bar', 'cat', text), true)
  assert.equal(sortApplies('bar', 'cat', bool), true)
  assert.equal(sortApplies('bar', 'level #', code), true)
  assert.equal(sortApplies('bar', 'amt', num), false)
  assert.equal(sortApplies('bar', 'when', date), false)
  assert.equal(sortApplies('bar', undefined, text), false)
  assert.equal(sortApplies('bar', 'cat', undefined), false)
  for (const chart of ['line', 'area', 'pie', 'heatmap', 'scatter', 'funnel', 'waterfall', 'histogram', 'sankey'] as const) assert.equal(sortApplies(chart, 'cat', text), false, chart)

  const bar = { chart: 'bar' as const, x: 'cat', sort: 'alpha' as const }
  assert.equal(fitSort(bar, text), bar, 'kept as is')
  assert.deepEqual(fitSort({ ...bar, chart: 'line' }, text), { chart: 'line', x: 'cat', sort: undefined })
  assert.equal(fitSort({ ...bar, x: 'amt' }, num).sort, undefined)
  assert.equal(fitSort({ ...bar, x: undefined }, undefined).sort, undefined)
  const none = { chart: 'line' as const, x: 'cat' }
  assert.equal(fitSort(none, text), none, 'no sort: nothing to do')
  assert.equal(fitSort({ ...bar, sort: 'nope' as never }, text).sort, undefined)
})

await db.closeDataset(ds.id)
rmSync(dir, { recursive: true, force: true })
console.log(`${passed} checks passed`)
