// Checks the workspace format, path handling and the state round trip against the real data layer.
// Usage: node --experimental-strip-types scripts/smoke-workspace.mts
import assert from 'node:assert/strict'
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { register } from 'node:module'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

// The sources import each other without extensions (bundler style); teach plain node to find the .ts files.
register(
  'data:text/javascript,' +
    encodeURIComponent(`export async function resolve(s, c, next) {
      try { return await next(s, c) } catch (e) { if (s.startsWith('.')) return next(s + '.ts', c); throw e }
    }`)
)

const sample = fileURLToPath(new URL('../sample-data/retail-orders.csv', import.meta.url))
const ws = await import('../src/shared/workspace.ts')
const files = await import('../src/main/workspaceFile.ts')
const db = await import('../src/main/db.ts')
const joins = await import('../src/main/join.ts')
const jk = await import('../src/shared/join.ts')
const calc = await import('../src/main/calcFields.ts')
const cleaning = await import('../src/main/cleaning.ts')
const st = await import('../src/renderer/src/lib/workspaceState.ts')
const { defaultSpec } = await import('../src/renderer/src/lib/state.ts')

let checks = 0
const ok = (name: string, fn: () => void | Promise<void>): Promise<void> | void => {
  const done = (): void => {
    checks++
    console.log('ok  ', name)
  }
  const r = fn()
  return r instanceof Promise ? r.then(done) : done()
}

const spec = { chart: 'bar', x: 'category', y: 'sales', timeBin: 'month', agg: 'sum', filters: [{ field: 'region', op: 'in', values: ['West'] }], limit: 30 }

// ---- format: validation ----
const good = {
  format: 'sightline-workspace',
  version: 1,
  datasets: [{ id: 'd1', source: { kind: 'file', path: 'a.csv' }, spec }],
  pins: [{ id: 'p1', title: 'Sales', dataset: 'd1', spec }]
}
await ok('rejects text that is not JSON', () => assert.throws(() => ws.parseWorkspace('{nope'), /not valid JSON/))
await ok('rejects other JSON documents', () => assert.throws(() => ws.parseWorkspace('{"version":1}'), /not a Sightline workspace/))
await ok('rejects missing / bad version', () => {
  assert.throws(() => ws.validateWorkspace({ ...good, version: undefined }), /no valid version/)
  assert.throws(() => ws.validateWorkspace({ ...good, version: 0 }), /no valid version/)
  assert.throws(() => ws.validateWorkspace({ ...good, version: 1.5 }), /no valid version/)
})
await ok('rejects a newer format with a clear message', () => assert.throws(() => ws.validateWorkspace({ ...good, version: 2 }), /newer version of Sightline/))
await ok('rejects datasets that are not a list', () => assert.throws(() => ws.validateWorkspace({ ...good, datasets: {} }), /damaged/))
await ok('accepts the minimal workspace', () => {
  const r = ws.validateWorkspace({ format: 'sightline-workspace', version: 1 })
  assert.deepEqual(r.workspace.datasets, [])
  assert.deepEqual(r.workspace.pins, [])
})
await ok('strips a UTF-8 BOM', () => assert.equal(ws.parseWorkspace('\uFEFF' + JSON.stringify(good)).warnings.length, 0))

await ok('drops broken entries with warnings but keeps the rest', () => {
  const r = ws.validateWorkspace({
    ...good,
    datasets: [
      ...good.datasets,
      { id: 'd1', source: { kind: 'file', path: 'dup.csv' } }, // duplicate id
      { source: { kind: 'file', path: 'x.csv' } }, // no id
      { id: 'd3', source: { kind: 'file' } }, // file source without a path
      { id: 'd4', source: { kind: 'file', path: 'b.csv' }, spec: { chart: 'treemap' } } // bad chart, entry survives
    ],
    pins: [
      ...good.pins,
      { id: 'p2', title: 'Orphan', dataset: 'zzz', spec },
      { id: 'p3', title: 'Broken', dataset: 'd1', spec: { chart: 'nope' } },
      { title: 'No id', dataset: 'd1', spec }
    ],
    activeDataset: 'zzz'
  })
  assert.deepEqual(r.workspace.datasets.map((d) => d.id), ['d1', 'd4'])
  assert.equal(r.workspace.datasets[1].spec, undefined)
  assert.deepEqual(r.workspace.pins.map((p) => p.id), ['p1'])
  assert.equal(r.workspace.activeDataset, undefined)
  assert.equal(r.warnings.length, 7, r.warnings.join('\n'))
})

await ok('repairs cosmetic spec problems', () => {
  const s = ws.sanitizeSpec({ chart: 'line', agg: 'bogus', timeBin: 'eon', limit: -3, x: 7, filters: [{ field: 'a', op: 'in', values: [1, 2] }, { field: 'b', op: 'nope' }, 'junk'] })!
  assert.equal(s.agg, 'sum')
  assert.equal(s.timeBin, 'month')
  assert.equal(s.limit, 30)
  assert.equal(s.x, undefined)
  assert.deepEqual(s.filters, [{ field: 'a', op: 'in', values: ['1', '2'] }])
})

await ok('waterfall and funnel specs are accepted', () => {
  for (const chart of ['waterfall', 'funnel']) assert.equal(ws.sanitizeSpec({ ...spec, chart })?.chart, chart)
})

await ok('a calendar spec survives sanitizing unchanged', () => {
  const cal = { chart: 'calendar', x: 'order_date', y: 'sales', timeBin: 'month', agg: 'sum', filters: [{ field: 'order_date', op: 'in', values: ['2022-03-04'], bin: 'day' }], limit: 30 }
  assert.deepEqual(ws.sanitizeSpec({ ...cal, datasetId: 'x' }), cal)
})

await ok('reconcileSpec drops fields and filters for missing columns', () => {
  const r = ws.reconcileSpec({ ...spec, color: 'gone', filters: [...spec.filters, { field: 'gone2', op: 'range', min: 1 }] } as never, [{ name: 'category' }, { name: 'sales' }, { name: 'region' }])
  assert.equal(r.spec.color, undefined)
  assert.equal(r.spec.x, 'category')
  assert.equal(r.spec.filters.length, 1)
  assert.deepEqual(r.dropped.sort(), ['gone', 'gone2'])
})

// ---- format: forward compatibility ----
const future = {
  format: 'sightline-workspace',
  version: 1,
  futureTopLevel: { a: [1, 2, { b: null }] },
  activeTab: 'dashboard',
  datasets: [
    { id: 'd1', source: { kind: 'file', path: 'a.csv', sheet: 'Q2', encoding: 'utf16' }, spec: { ...spec, calc: [{ name: 'margin', expr: 'profit/sales' }] }, label: 'Orders' },
    { id: 'd2', source: { kind: 'pivot', from: 'd1', rows: ['id'], values: ['sales'] }, derived: true },
    { id: 'd3', source: { kind: 'file', path: 'b.csv' } }
  ],
  pins: [{ id: 'p1', title: 'Sales', dataset: 'd1', spec, layout: { col: 2, row: 1, w: 6, h: 4 }, note: 'keep me' }]
}
await ok('unknown fields round-trip untouched (top level, dataset, source, spec, pin)', () => {
  const once = ws.parseWorkspace(JSON.stringify(future))
  assert.equal(once.warnings.length, 0)
  const again = ws.parseWorkspace(ws.serializeWorkspace(once.workspace))
  assert.deepEqual(again.workspace, JSON.parse(JSON.stringify(future)))
})

// ---- cleaning steps (#65): the format and the renderer state, no data layer needed ----
const cleanSteps = [
  { id: 's1', kind: 'removeDuplicates' },
  { id: 's2', kind: 'convertType', column: 'amount', to: 'number', enabled: false },
  { id: 's3', kind: 'fillMissing', column: 'units', with: 'value', value: 0 },
  // A step kind from a newer build: kept exactly as it is, with every field it has.
  { id: 's4', kind: 'blankValues', column: 'note', tokens: ['n/a', '-'], nested: { deep: [1, { x: null }] } }
]
const wsWith = (cleaningValue: unknown) => ({ ...good, datasets: [{ id: 'd1', source: { kind: 'file', path: 'a.csv' }, cleaning: cleaningValue }], pins: [] })
const fakeInfo = { id: 'rt-1', name: 'a.csv', path: 'C:\\data\\a.csv', rowCount: 4, columns: [{ name: 'amount' }, { name: 'units' }, { name: 'note' }] }
const cleanSpec = { chart: 'bar', x: 'amount', timeBin: 'month', agg: 'count', filters: [], limit: 30 }
const cleanState = (over: object = {}) =>
  ({ datasets: [fakeInfo], specs: { [fakeInfo.id]: { ...cleanSpec, datasetId: fakeInfo.id } }, calcs: {}, cleaning: { [fakeInfo.id]: cleanSteps }, pins: [], unresolved: [], tab: 'explore', activeId: fakeInfo.id, base: null, ...over }) as never as import('../src/renderer/src/lib/workspaceState.ts').SessionState
const stat = (id: string, state: string, error?: string) => ({ id, state, ...(error ? { error } : {}), rowsBefore: 4, rowsAfter: 4, cellsChanged: 0 })

await ok('cleaning steps round trip through validate, serialize and parse; an unknown kind survives untouched; nothing is warned about', () => {
  const once = ws.validateWorkspace(wsWith(cleanSteps))
  assert.deepEqual(once.warnings, [])
  assert.deepEqual(once.workspace.datasets[0].cleaning, cleanSteps)
  const again = ws.parseWorkspace(ws.serializeWorkspace(once.workspace))
  assert.deepEqual(again.warnings, [])
  assert.deepEqual(again.workspace.datasets[0].cleaning, JSON.parse(JSON.stringify(cleanSteps)))
  assert.equal(again.workspace.version, 1, 'no version bump: an older build keeps the field and reads the file')
})

await ok('malformed cleaning steps are dropped with one warning, the valid ones (and the entry) are kept', () => {
  const r = ws.validateWorkspace(
    wsWith([
      cleanSteps[0],
      { kind: 'convertType', column: 'a', to: 'number' }, // no id
      { id: 'x1', kind: 'convertType', column: 'a', to: 'text' }, // not a target we know
      'junk',
      { id: 's1', kind: 'dropMissing', column: 'a' }, // repeats an id
      cleanSteps[3]
    ])
  )
  assert.deepEqual(r.workspace.datasets[0].cleaning, [cleanSteps[0], cleanSteps[3]])
  assert.equal(r.warnings.length, 1, r.warnings.join('\n'))
  assert.match(r.warnings[0], /Dropped 4 cleaning steps for "d1"/)
  const one = ws.validateWorkspace(wsWith([cleanSteps[0], { id: 'bad' }]))
  assert.match(one.warnings[0], /Dropped 1 cleaning step for "d1" that was not valid/)
  const junk = ws.validateWorkspace(wsWith('junk'))
  assert.equal(junk.workspace.datasets[0].cleaning, undefined)
  assert.equal(junk.warnings.length, 1)
  const empty = ws.validateWorkspace(wsWith([]))
  assert.equal(empty.workspace.datasets[0].cleaning, undefined, 'an empty list is not stored')
  assert.deepEqual(empty.warnings, [])
})

await ok('toWorkspace writes the steps (off and unsupported ones included) and drops the field when the list is empty; status is never written', () => {
  const out = st.toWorkspace(cleanState())
  assert.deepEqual(out.datasets[0].cleaning, cleanSteps)
  assert.ok(!JSON.stringify(out).includes('rowsBefore'), 'status is not part of the workspace')
  const cleared = st.toWorkspace(cleanState({ cleaning: { [fakeInfo.id]: [] }, base: out }))
  assert.equal(cleared.datasets[0].cleaning, undefined, 'removing every step removes the saved field, even when the opened file had it')
  assert.ok(!('cleaning' in cleared.datasets[0]))
  const omitted = st.toWorkspace(cleanState({ cleaning: {}, base: out }))
  assert.equal(omitted.datasets[0].cleaning, undefined)
})

await ok('fromOpened keeps every step, hands back the status, notes the failed and unsupported ones, and is stable (no phantom unsaved change)', () => {
  const out = st.toWorkspace(cleanState())
  const status = [stat('s1', 'applied'), stat('s2', 'off'), stat('s3', 'failed', 'Column units is no longer in the data'), stat('s4', 'unsupported')]
  const opened = { file: null, restored: false, workspace: out, warnings: [], entries: [{ id: 'd1', status: 'loaded', dataset: fakeInfo, cleaning: cleanSteps, cleaningStatus: status }] }
  const back = st.fromOpened(opened as never, defaultSpec)
  assert.deepEqual(back.state.cleaning, { [fakeInfo.id]: cleanSteps })
  assert.deepEqual(back.cleaningStatus, { [fakeInfo.id]: status })
  assert.equal(back.notes.length, 2, back.notes.join('\n'))
  assert.match(back.notes[0], /Fill empty units with .*could not be applied \(Column units is no longer in the data\).*remove it/s)
  assert.match(back.notes[1], /Unsupported step \(blankValues\).*newer version of Sightline/s)
  assert.equal(st.snapshot(st.toWorkspace(back.state)), st.snapshot(out), 'failed steps stay in the list, so saving writes them back')
  // A dataset without steps has neither.
  const plain = st.fromOpened({ ...opened, entries: [{ id: 'd1', status: 'loaded', dataset: fakeInfo }] } as never, defaultSpec)
  assert.deepEqual(plain.state.cleaning, {})
  assert.deepEqual(plain.cleaningStatus, {})
})

await ok('a dataset that is not loaded keeps its steps in the entry, and adopt hands them to whoever re-applies them', () => {
  const out = st.toWorkspace(cleanState())
  const opened = { file: null, restored: false, workspace: out, warnings: [], entries: [{ id: 'd1', status: 'missing', message: 'File not found' }] }
  const { state } = st.fromOpened(opened as never, defaultSpec)
  assert.equal(state.unresolved.length, 1)
  assert.deepEqual(state.unresolved[0].entry.cleaning, cleanSteps)
  assert.deepEqual(st.toWorkspace(state).datasets[0].cleaning, cleanSteps, 'saving while it is missing keeps them')
  const waiting = st.findWaiting(fakeInfo as never, state.unresolved, state.unresolved[0])
  assert.deepEqual(waiting?.entry.cleaning, cleanSteps)
  const adopted = st.adopt(fakeInfo as never, state.unresolved, state.pins, state.base, defaultSpec, state.unresolved[0])
  assert.deepEqual(adopted.cleaning, cleanSteps)
  const none = st.adopt(fakeInfo as never, [], [], null, defaultSpec)
  assert.equal(none.cleaning, undefined)
})

// ---- paths ----
const root = mkdtempSync(join(tmpdir(), 'sightline-ws-'))
const dataDir = join(root, 'proj', 'data')
const wsDir = join(root, 'proj', 'workspaces')
mkdirSync(dataDir, { recursive: true })
mkdirSync(wsDir, { recursive: true })
const csv = join(dataDir, 'retail-orders.csv')
copyFileSync(sample, csv)
const base = ws.emptyWorkspace()
base.datasets = [{ id: 'd1', source: { kind: 'file', path: csv }, spec: spec as never }]
base.pins = [{ id: 'p1', title: 'Sales', dataset: 'd1', spec: spec as never }]

await ok('files beside the workspace are stored relative, with the absolute path as fallback', async () => {
  const file = join(wsDir, 'a.sightline')
  await files.saveWorkspaceFile(base, file)
  const onDisk = JSON.parse(readFileSync(file, 'utf8'))
  assert.equal(onDisk.version, 1)
  assert.equal(onDisk.datasets[0].source.path, '../data/retail-orders.csv')
  assert.equal(onDisk.datasets[0].source.absolutePath, csv)
  assert.equal(base.datasets[0].source.path, csv, 'saving must not mutate the in-memory workspace')
})
await ok('relative paths resolve after moving the whole project', async () => {
  const moved = join(root, 'proj-moved')
  renameSync(join(root, 'proj'), moved)
  const r = await files.loadWorkspaceFile(join(moved, 'workspaces', 'a.sightline'))
  assert.equal(r.found.d1, true)
  assert.equal(r.workspace.datasets[0].source.path, join(moved, 'data', 'retail-orders.csv'))
  assert.equal(r.workspace.datasets[0].source.absolutePath, undefined)
  renameSync(moved, join(root, 'proj'))
})
await ok('absolute fallback finds the data when only the workspace file moved', async () => {
  const elsewhere = join(root, 'elsewhere')
  mkdirSync(elsewhere)
  copyFileSync(join(wsDir, 'a.sightline'), join(elsewhere, 'a.sightline'))
  const r = await files.loadWorkspaceFile(join(elsewhere, 'a.sightline'))
  assert.equal(r.found.d1, true)
  assert.equal(r.workspace.datasets[0].source.path, csv)
})
await ok('a missing file is reported, not thrown, and keeps its best-guess path', async () => {
  const gone = join(root, 'gone')
  mkdirSync(gone)
  copyFileSync(join(wsDir, 'a.sightline'), join(gone, 'a.sightline'))
  rmSync(csv)
  const r = await files.loadWorkspaceFile(join(gone, 'a.sightline'))
  assert.equal(r.found.d1, false)
  assert.equal(r.workspace.datasets[0].source.path, join(root, 'data', 'retail-orders.csv'), 'relative guess from the workspace folder')
  copyFileSync(sample, csv)
})
await ok('Windows-style separators in a stored relative path still resolve', () => {
  const w = ws.emptyWorkspace()
  w.datasets = [{ id: 'd1', source: { kind: 'file', path: '..\\data\\retail-orders.csv' } }]
  const r = files.absolutizeWorkspace(w, join(wsDir, 'x.sightline'))
  assert.equal(r.found.d1, true)
})
await ok('non-file sources pass through path handling untouched', () => {
  const w = ws.validateWorkspace(future).workspace
  const abs = files.absolutizeWorkspace(w, join(wsDir, 'x.sightline')).workspace
  assert.deepEqual(abs.datasets[1], w.datasets[1])
  assert.deepEqual(files.relativizeWorkspace(abs, join(wsDir, 'x.sightline')).datasets[1], w.datasets[1])
})

// ---- state round trip against real data ----
const open = async (file: string, restored = false) => {
  const { workspace, warnings, found } = await files.loadWorkspaceFile(file)
  return { file, restored, workspace, warnings, entries: await files.loadEntries(workspace, found) }
}

const info = await db.importFile(csv)
const chartSpec = { ...defaultSpec(info), chart: 'bar', x: 'category', y: 'sales', agg: 'sum', color: 'region', filters: [{ field: 'region', op: 'in', values: ['West', 'East'] }] }
const pinSpec = { chart: 'line', x: 'order_date', y: 'profit', timeBin: 'quarter', agg: 'avg', filters: [{ field: 'category', op: 'in', values: ['Furniture'] }], limit: 12 }
const pinSpec2 = { chart: 'histogram', x: 'sales', timeBin: 'month', agg: 'sum', filters: [], limit: 30 }
const state0 = {
  datasets: [info],
  specs: { [info.id]: chartSpec },
  calcs: {},
  pins: [
    { id: 'p1', title: 'Profit by quarter', path: info.path, spec: pinSpec, layout: { w: 2 } },
    { id: 'p2', title: 'Sales spread', path: info.path, spec: pinSpec2 }
  ],
  unresolved: [],
  tab: 'dashboard',
  activeId: info.id,
  base: null
} as never as import('../src/renderer/src/lib/workspaceState.ts').SessionState

const wsFile = join(wsDir, 'round.sightline')
const expectedRows = JSON.stringify((await db.chart(chartSpec as never)).rows)
const expectedPin = JSON.stringify((await db.chart({ ...pinSpec, datasetId: info.id } as never)).rows)

await ok('save then open restores specs, filters, pins, titles, extra pin fields and the active tab', async () => {
  await files.saveWorkspaceFile(st.toWorkspace(state0), wsFile)
  await db.closeDataset(info.id) // new "session"
  const opened = await open(wsFile)
  assert.ok(opened.entries.every((e) => e.status === 'loaded'))
  const { state, notes } = st.fromOpened(opened as never, defaultSpec)
  assert.equal(notes.length, 0, notes.join('\n'))
  assert.equal(state.datasets.length, 1)
  const ds = state.datasets[0]
  assert.notEqual(ds.id, info.id, 'runtime ids differ between sessions')
  assert.equal(state.tab, 'dashboard')
  assert.equal(state.activeId, ds.id)
  assert.deepEqual({ ...state.specs[ds.id], datasetId: undefined }, { ...chartSpec, datasetId: undefined })
  assert.deepEqual(state.pins.map((p) => [p.id, p.title, p.path]), [['p1', 'Profit by quarter', ds.path], ['p2', 'Sales spread', ds.path]])
  assert.deepEqual(state.pins[0].spec, pinSpec)
  assert.deepEqual((state.pins[0] as unknown as { layout: unknown }).layout, { w: 2 })
  // The restored chart queries return the same numbers as before saving.
  assert.equal(JSON.stringify((await db.chart(state.specs[ds.id])).rows), expectedRows)
  assert.equal(JSON.stringify((await db.chart({ ...state.pins[0].spec, datasetId: ds.id })).rows), expectedPin)
  // Saving the restored state again changes nothing, so a freshly opened workspace is not "dirty".
  assert.equal(st.snapshot(st.toWorkspace(state)), st.snapshot(st.toWorkspace(state)))
  const wsAgain = st.toWorkspace(state)
  assert.deepEqual(wsAgain.datasets.map((d) => d.id), ['d1'])
  assert.equal(wsAgain.activeDataset, 'd1')
  assert.equal(wsAgain.activeTab, 'dashboard')
  await db.closeDataset(ds.id)
})

await ok('opening an unchanged workspace gives the same snapshot (no phantom unsaved changes)', async () => {
  const opened = await open(wsFile)
  const { state } = st.fromOpened(opened as never, defaultSpec)
  const first = st.snapshot(st.toWorkspace(state))
  await files.saveWorkspaceFile(st.toWorkspace(state), wsFile)
  const second = st.fromOpened((await open(wsFile)) as never, defaultSpec)
  assert.equal(st.snapshot(st.toWorkspace(second.state)), first)
  for (const d of [...state.datasets, ...second.state.datasets]) await db.closeDataset(d.id)
})

await ok('a missing file is skipped: the rest opens, nothing is lost, and locating it restores everything', async () => {
  // Two datasets: the sample and a second file that we then remove.
  const second = join(dataDir, 'second.csv')
  writeFileSync(second, 'k,v,when\na,1,2024-01-01\nb,2,2024-02-01\na,3,2024-03-01\n')
  const a = await db.importFile(csv)
  const b = await db.importFile(second)
  const bSpec = { chart: 'bar', x: 'k', y: 'v', timeBin: 'month', agg: 'sum', filters: [{ field: 'k', op: 'in', values: ['a'] }], limit: 30 }
  const s = {
    ...state0,
    datasets: [a, b],
    specs: { [a.id]: { ...chartSpec, datasetId: a.id }, [b.id]: { ...bSpec, datasetId: b.id } },
    pins: [{ id: 'p1', title: 'A', path: a.path, spec: pinSpec }, { id: 'p9', title: 'B pin', path: b.path, spec: bSpec, layout: { w: 3 } }],
    activeId: b.id,
    tab: 'explore'
  } as never as typeof state0
  const file = join(wsDir, 'two.sightline')
  await files.saveWorkspaceFile(st.toWorkspace(s), file)
  await db.closeDataset(a.id)
  await db.closeDataset(b.id)
  rmSync(second)

  const opened = await open(file)
  assert.deepEqual(opened.entries.map((e) => e.status).sort(), ['loaded', 'missing'])
  const { state } = st.fromOpened(opened as never, defaultSpec)
  assert.equal(state.datasets.length, 1)
  assert.equal(state.unresolved.length, 1)
  assert.equal(state.unresolved[0].status, 'missing')
  assert.equal(state.pins.length, 2, 'pins of the missing dataset are kept')
  assert.equal(state.tab, 'explore')
  assert.equal(state.activeId, state.datasets[0].id, 'active dataset falls back to one that loaded')

  // Saving while it is still missing must keep its entry, spec and pin.
  const kept = st.toWorkspace(state)
  assert.equal(kept.datasets.length, 2)
  assert.deepEqual(kept.datasets.find((d) => d.source['path'] === second)!.spec, bSpec)
  assert.equal(kept.pins.find((p) => p.id === 'p9')!['layout'] !== undefined, true)

  // The user locates it at a new place.
  const newHome = join(root, 'relocated', 'second-renamed.csv')
  mkdirSync(dirname(newHome))
  writeFileSync(newHome, 'k,v,when\na,1,2024-01-01\nb,2,2024-02-01\na,3,2024-03-01\n')
  const located = await db.importFile(newHome)
  const adopted = st.adopt(located, state.unresolved, state.pins, state.base, defaultSpec, state.unresolved[0])
  assert.equal(adopted.unresolved.length, 0)
  assert.deepEqual({ ...adopted.spec, datasetId: undefined }, { ...bSpec, datasetId: undefined })
  assert.equal(adopted.pins.find((p) => p.id === 'p9')!.path, newHome)
  const after = st.toWorkspace({ ...state, datasets: [...state.datasets, located], specs: { ...state.specs, [located.id]: adopted.spec }, unresolved: adopted.unresolved, pins: adopted.pins, base: adopted.base })
  assert.equal(after.datasets.length, 2)
  assert.equal(after.datasets.find((d) => d.source['path'] === newHome)!.id, kept.datasets.find((d) => d.source['path'] === second)!.id, 'dataset keeps its id after being relocated')
  assert.equal(after.pins.find((p) => p.id === 'p9')!.dataset, after.datasets.find((d) => d.source['path'] === newHome)!.id)

  // Opening the same file by hand (not via Locate) also reconnects it when the path matches.
  const again = st.adopt(await db.importFile(csv), [], [], null, defaultSpec)
  assert.equal(again.unresolved.length, 0)
  for (const d of [...state.datasets, located]) await db.closeDataset(d.id)
})

await ok('an unknown dataset kind (e.g. a later "pivot") is kept, not loaded, and written back as it was', async () => {
  const a = await db.importFile(csv)
  const future2 = { ...JSON.parse(JSON.stringify(future)), datasets: [{ id: 'd1', source: { kind: 'file', path: csv, futureOption: 'Q2' }, spec, label: 'Orders' }, future.datasets[1]], pins: [{ ...future.pins[0], dataset: 'd2' }] }
  const file = join(wsDir, 'future.sightline')
  writeFileSync(file, JSON.stringify(future2))
  await db.closeDataset(a.id)
  const opened = await open(file)
  assert.deepEqual(opened.entries.map((e) => e.status), ['loaded', 'unsupported'])
  const { state } = st.fromOpened(opened as never, defaultSpec)
  assert.equal(state.unresolved[0].status, 'unsupported')
  const out = st.toWorkspace(state)
  await files.saveWorkspaceFile(out, file)
  const written = JSON.parse(readFileSync(file, 'utf8'))
  assert.deepEqual(written.futureTopLevel, future.futureTopLevel)
  assert.deepEqual(written.datasets.find((d: { id: string }) => d.id === 'd2'), future.datasets[1])
  const d1 = written.datasets.find((d: { id: string }) => d.id === 'd1')
  assert.equal(d1.source.futureOption, 'Q2')
  assert.equal(d1.label, 'Orders')
  assert.equal(d1.source.path, '../data/retail-orders.csv')
  assert.deepEqual(written.pins[0].layout, future.pins[0].layout)
  assert.equal(written.pins[0].dataset, 'd2')
  for (const d of state.datasets) await db.closeDataset(d.id)
})

// ---- Excel worksheets and dashboard text blocks (features that landed after the format was designed) ----
await ok('two worksheets of one workbook round trip, each with its own pins; a sheetless pin means the first sheet', async () => {
  const ExcelJS = (await import('exceljs')).default
  const book = new ExcelJS.Workbook()
  book.addWorksheet('Sales').addRows([['region', 'amount'], ['East', 10], ['West', 20]])
  book.addWorksheet('Costs').addRows([['dept', 'cost'], ['hr', 5], ['ops', 7]])
  const xlsx = join(dataDir, 'book.xlsx')
  await book.xlsx.writeFile(xlsx)
  const sales = await db.importFile(xlsx, { name: 'Sales' })
  const costs = await db.importFile(xlsx, { name: 'Costs' })
  const salesSpec = { chart: 'bar', x: 'region', y: 'amount', timeBin: 'month', agg: 'sum', filters: [], limit: 30 }
  const costsSpec = { chart: 'bar', x: 'dept', y: 'cost', timeBin: 'month', agg: 'sum', filters: [], limit: 30 }
  const pin = (id: string, title: string, sheet: string | undefined, s: object) => ({ id, title, path: xlsx, ...(sheet ? { sheet } : {}), spec: s as never })
  const state = {
    datasets: [sales, costs],
    specs: { [sales.id]: { ...salesSpec, datasetId: sales.id }, [costs.id]: { ...costsSpec, datasetId: costs.id } } as never,
    calcs: {},
    pins: [pin('ps', 'Sales pin', 'Sales', salesSpec), pin('pc', 'Costs pin', 'Costs', costsSpec), pin('pold', 'Saved before sheets existed', undefined, salesSpec)],
    unresolved: [],
    tab: 'dashboard' as const,
    activeId: costs.id,
    base: null
  }
  const out = st.toWorkspace(state as never)
  assert.deepEqual(out.datasets.map((d) => d.source['sheet']), ['Sales', 'Costs'], 'each dataset remembers its worksheet')
  const idOf = (sheet: string) => out.datasets.find((d) => d.source['sheet'] === sheet)!.id
  assert.equal((out.pins.find((p) => p.id === 'ps') as { dataset: string }).dataset, idOf('Sales'))
  assert.equal((out.pins.find((p) => p.id === 'pc') as { dataset: string }).dataset, idOf('Costs'))
  assert.equal((out.pins.find((p) => p.id === 'pold') as { dataset: string }).dataset, idOf('Sales'), 'a pin without a sheet follows the first sheet')
  assert.equal(out.activeDataset, idOf('Costs'))

  const file = join(wsDir, 'sheets.sightline')
  await files.saveWorkspaceFile(out, file)
  for (const d of [sales, costs]) await db.closeDataset(d.id)
  const opened = await open(file)
  assert.deepEqual(opened.entries.map((e) => [e.status, (e as { dataset?: { sheet?: string } }).dataset?.sheet]), [['loaded', 'Sales'], ['loaded', 'Costs']], 'each worksheet is re-imported by name')
  const back = st.fromOpened(opened as never, defaultSpec)
  assert.deepEqual(back.state.datasets.map((d) => d.sheet), ['Sales', 'Costs'])
  const pins = back.state.pins as { id: string; sheet?: string }[]
  assert.deepEqual(pins.map((p) => [p.id, p.sheet]), [['ps', 'Sales'], ['pc', 'Costs'], ['pold', 'Sales']])
  const { pinMatches } = await import('../src/renderer/src/lib/state.ts')
  for (const p of pins) {
    const match = back.state.datasets.find((d) => pinMatches(p as never, d))
    assert.equal(match?.sheet, p.sheet, `pin ${p.id} finds its own worksheet`)
  }
  // The sheetless pin was made explicit on load; after that the workspace is stable (no phantom unsaved change).
  const normalized = st.toWorkspace(back.state)
  const file2 = join(wsDir, 'sheets2.sightline')
  await files.saveWorkspaceFile(normalized, file2)
  const second = st.fromOpened((await open(file2)) as never, defaultSpec)
  assert.equal(st.snapshot(st.toWorkspace(second.state)), st.snapshot(normalized), 'stable after the first load')
  for (const d of [...back.state.datasets, ...second.state.datasets]) await db.closeDataset(d.id)
})

await ok('a missing worksheet source is kept, and locating the file reconnects only its own sheet and pins', async () => {
  const xlsx = join(dataDir, 'book.xlsx')
  const ghost = join(dataDir, 'moved-away.xlsx')
  const w = ws.emptyWorkspace()
  const wsSpec = { chart: 'bar', x: 'dept', y: 'cost', timeBin: 'month', agg: 'sum', filters: [], limit: 30 }
  w.datasets = [{ id: 'd1', source: { kind: 'file', path: ghost, sheet: 'Costs' }, spec: wsSpec as never }]
  w.pins = [
    { id: 'p1', title: 'Costs pin', dataset: 'd1', sheet: 'Costs', spec: wsSpec as never },
    { id: 'p2', title: 'Other sheet', dataset: 'd1', sheet: 'Sales', spec: wsSpec as never }
  ]
  const f = join(wsDir, 'ghost.sightline')
  await files.saveWorkspaceFile(w, f)
  const { state } = st.fromOpened((await open(f)) as never, defaultSpec)
  assert.equal(state.unresolved.length, 1)
  const located = await db.importFile(xlsx, { name: 'Costs' })
  const adopted = st.adopt(located, state.unresolved, state.pins, state.base, defaultSpec, state.unresolved[0])
  const byId = (id: string) => adopted.pins.find((p) => p.id === id) as { path: string }
  assert.equal(byId('p1').path, xlsx, 'the pin on the located sheet follows the file')
  assert.equal(byId('p2').path, ghost, 'a pin on a different sheet is left alone')
  const after = st.toWorkspace({ ...state, datasets: [located], specs: { [located.id]: adopted.spec }, unresolved: adopted.unresolved, pins: adopted.pins, base: adopted.base } as never)
  assert.equal(after.datasets.find((d) => d.id === 'd1')?.source['sheet'], 'Costs', 'the located entry keeps its id and worksheet')
  await db.closeDataset(located.id)
})

await ok('the header row chosen for a worksheet is saved and used on reopen; a file without one still opens', async () => {
  const ExcelJS = (await import('exceljs')).default
  const book = new ExcelJS.Workbook()
  book.addWorksheet('Data').addRows([['Report'], ['region', 'amount'], ['East', 10], ['West', 20]])
  const xlsx = join(dataDir, 'header-row.xlsx')
  await book.xlsx.writeFile(xlsx)
  const names = (d: { columns: { name: string }[] }) => d.columns.map((c) => c.name)

  const suggested = await db.importFile(xlsx, { name: 'Data' })
  assert.deepEqual(names(suggested), ['region', 'amount'], 'the suggested header row is row 2')
  assert.equal(suggested.headerRow, 2, 'the row actually used is reported')
  await db.closeDataset(suggested.id)

  // The user corrects it to row 3 (a different row than the suggestion), then saves.
  const picked = await db.importFile(xlsx, { name: 'Data', headerRow: 3 })
  assert.deepEqual(names(picked), ['East', '10'])
  const state = { datasets: [picked], specs: {}, calcs: {}, pins: [], unresolved: [], sharedFilters: {}, tab: 'explore' as const, activeId: picked.id, base: null }
  const out = st.toWorkspace(state as never)
  assert.equal(out.datasets[0].source['headerRow'], 3, 'the header row is written to the workspace source')
  const file = join(wsDir, 'header-row.sightline')
  await files.saveWorkspaceFile(out, file)
  await db.closeDataset(picked.id)

  const opened = await open(file)
  const back = (opened.entries[0] as { dataset?: { columns: { name: string }[]; headerRow?: number } }).dataset!
  assert.deepEqual(names(back), ['East', '10'], 'reopening uses the row the user picked, not the suggested one')
  assert.equal(back.headerRow, 3)
  const again = st.toWorkspace(st.fromOpened(opened as never, defaultSpec).state)
  assert.equal(again.datasets[0].source['headerRow'], 3, 'it stays saved across further saves')
  await db.closeDataset((opened.entries[0] as { dataset: { id: string } }).dataset.id)

  // A workspace saved before header rows were remembered has none and still opens with the suggested row.
  const legacy = ws.emptyWorkspace()
  legacy.datasets = [{ id: 'd1', source: { kind: 'file', path: xlsx, sheet: 'Data' } }]
  const legacyFile = join(wsDir, 'header-row-legacy.sightline')
  await files.saveWorkspaceFile(legacy, legacyFile)
  const old = await open(legacyFile)
  assert.equal(old.entries[0].status, 'loaded')
  assert.deepEqual(names((old.entries[0] as { dataset: { columns: { name: string }[] } }).dataset), ['region', 'amount'])
  // An unusable saved value is ignored rather than failing the import.
  legacy.datasets = [{ id: 'd1', source: { kind: 'file', path: xlsx, sheet: 'Data', headerRow: 'two' } }]
  await files.saveWorkspaceFile(legacy, legacyFile)
  const bad = await open(legacyFile)
  assert.equal(bad.entries[0].status, 'loaded')
  for (const o of [old, bad]) await db.closeDataset((o.entries[0] as { dataset: { id: string } }).dataset.id)
})

await ok('locating a missing Excel file reopens its sheet with the saved header row, so the next save keeps it', async () => {
  const ExcelJS = (await import('exceljs')).default
  const book = new ExcelJS.Workbook()
  book.addWorksheet('Data').addRows([['Report'], ['region', 'amount'], ['East', 10], ['West', 20], ['North', 5]])
  const xlsx = join(dataDir, 'located-header.xlsx')
  await book.xlsx.writeFile(xlsx)
  const w = ws.emptyWorkspace()
  const locSpec = { chart: 'bar', x: 'East', y: '10', timeBin: 'month', agg: 'sum', filters: [], limit: 30 }
  w.datasets = [{ id: 'd1', source: { kind: 'file', path: join(dataDir, 'gone-header.xlsx'), sheet: 'Data', headerRow: 3 }, spec: locSpec as never }]
  const f = join(wsDir, 'located-header.sightline')
  await files.saveWorkspaceFile(w, f)
  const { state } = st.fromOpened((await open(f)) as never, defaultSpec)
  const target = state.unresolved[0]
  assert.equal(target.entry.source['headerRow'], 3, 'the missing entry still holds the saved header row')

  // What App.reconnect does: import the entry's own sheet with its saved row (not the plain suggested import).
  const choice = ws.sheetChoiceOf(target.entry.source as never)
  assert.deepEqual(choice, { name: 'Data', headerRow: 3 })
  const located = await db.importFile(xlsx, choice!)
  assert.deepEqual(located.columns.map((c) => c.name), ['East', '10'])
  const adopted = st.adopt(located, state.unresolved, state.pins, state.base, defaultSpec, target)
  assert.deepEqual(adopted.notes, [], 'the saved chart still fits, so nothing is dropped')
  const after = st.toWorkspace({ ...state, datasets: [located], specs: { [located.id]: adopted.spec }, unresolved: adopted.unresolved, pins: adopted.pins, base: adopted.base } as never)
  assert.equal(after.datasets[0].source['headerRow'], 3, 'the next save keeps the header row the user picked')
  await db.closeDataset(located.id)

  // The plain suggested import (the old behaviour) would have lost it.
  const plain = await db.importFile(xlsx)
  assert.equal(plain.headerRow, 2)
  await db.closeDataset(plain.id)

  // A located workbook without that sheet reports it in a way the app can fall back on; a shrunken file says how to recover.
  await assert.rejects(db.importFile(xlsx, { name: 'Nope', headerRow: 3 }), /has no sheet named/)
  await assert.rejects(db.importFile(xlsx, { name: 'Data', headerRow: 40 }), /choose the header row/)
  await assert.rejects(db.importFile(xlsx, { name: 'Data', headerRow: 5 }), /choose the header row/)
})

await ok('dashboard text blocks and layout round trip in order, alongside charts', async () => {
  const a = await db.importFile(csv)
  const textBlock = { id: 't1', kind: 'text', style: 'heading', text: 'Regional overview', layout: { w: 'full' } }
  const chart = { id: 'c1', title: 'Sales', path: csv, spec: spec as never, layout: { w: 'full', h: 'tall' }, inheritFilters: false, click: 'highlight' }
  const state = { datasets: [a], specs: { [a.id]: { ...spec, datasetId: a.id } } as never, calcs: {}, pins: [textBlock, chart, { id: 't2', kind: 'text', style: 'text', text: 'Note' }], unresolved: [], tab: 'dashboard' as const, activeId: a.id, base: null }
  const out = st.toWorkspace(state as never)
  assert.deepEqual(out.pins.map((p) => p.id), ['t1', 'c1', 't2'], 'order is kept')
  assert.deepEqual(out.pins[0], textBlock, 'a text block is stored as it is')
  const file = join(wsDir, 'text.sightline')
  await files.saveWorkspaceFile(out, file)
  const parsed = ws.parseWorkspace(readFileSync(file, 'utf8'))
  assert.equal(parsed.warnings.length, 0, 'text blocks are valid pins, not skipped')
  assert.deepEqual(parsed.workspace.pins.map((p) => p.id), ['t1', 'c1', 't2'])
  const opened = await open(file)
  const back = st.fromOpened(opened as never, defaultSpec)
  const pins = back.state.pins as unknown as { id: string; kind?: string; path?: string; layout?: unknown; inheritFilters?: boolean; click?: string }[]
  assert.deepEqual(pins.map((p) => p.id), ['t1', 'c1', 't2'])
  assert.equal(pins[0].kind, 'text')
  assert.deepEqual(pins[1].layout, { w: 'full', h: 'tall' })
  assert.equal(pins[1].inheritFilters, false, 'the dashboard-filter opt-out is kept')
  assert.equal(pins[1].click, 'highlight', 'what clicking a mark does (#59) is kept')
  assert.equal(pins[1].path, csv)
  assert.equal(st.snapshot(st.toWorkspace(back.state)), st.snapshot(out), 'no phantom unsaved change after opening')
  // A text block has no file, so it never creates a dataset entry.
  assert.equal(out.datasets.length, 1)
  for (const d of [a, ...back.state.datasets]) await db.closeDataset(d.id)
})

// ---- calculated fields: charts that use one must survive a save / reopen ----
await ok('a chart on a calculated field survives save and reopen; the field is re-applied before the chart is checked', async () => {
  const a = await db.importFile(csv)
  const fields = [{ name: 'margin', expression: 'profit / sales' }, { name: 'high margin', expression: '[margin] >= 0.2' }]
  const applied = await calc.setCalculatedFields(a.id, fields)
  assert.ok(applied.ok, JSON.stringify(applied))
  const info2 = (applied as { dataset: typeof a }).dataset
  const onCalc = { chart: 'bar', x: 'category', y: 'margin', timeBin: 'month', agg: 'avg', filters: [{ field: 'high margin', op: 'in', values: ['true'] }], limit: 30 }
  const expected = JSON.stringify((await db.chart({ ...onCalc, datasetId: info2.id } as never)).rows)
  const pin = { id: 'pm', title: 'Average margin', path: csv, spec: onCalc as never }
  const state = { datasets: [info2], specs: { [info2.id]: { ...onCalc, datasetId: info2.id } } as never, calcs: { [info2.id]: fields }, pins: [pin], unresolved: [], tab: 'explore' as const, activeId: info2.id, base: null }
  const out = st.toWorkspace(state as never)
  assert.deepEqual(out.datasets[0].calculatedFields, fields, 'the definitions are written with the dataset')
  const file = join(wsDir, 'calc.sightline')
  await files.saveWorkspaceFile(out, file)
  assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')).datasets[0].calculatedFields, fields)

  await db.closeDataset(info2.id) // a new session: the imported file has no calculated fields until they are re-applied
  const opened = await open(file)
  assert.equal(opened.entries[0].status, 'loaded')
  assert.deepEqual((opened.entries[0] as { calculatedFields?: unknown }).calculatedFields, fields)
  assert.ok(opened.entries[0].dataset!.columns.some((c) => c.name === 'margin' && c.calculated), 'the column exists on the loaded dataset')
  const back = st.fromOpened(opened as never, defaultSpec)
  assert.equal(back.notes.length, 0, back.notes.join('\n'))
  const restored = back.state.specs[back.state.datasets[0].id]
  assert.equal(restored.y, 'margin', 'the chart still plots the calculated field')
  assert.deepEqual(restored.filters, onCalc.filters, 'and still filters on one')
  assert.deepEqual(back.state.calcs[back.state.datasets[0].id], fields)
  assert.equal(JSON.stringify((await db.chart({ ...restored, datasetId: back.state.datasets[0].id } as never)).rows), expected, 'the chart returns the same rows')
  assert.equal(st.snapshot(st.toWorkspace(back.state)), st.snapshot(out), 'no phantom unsaved change')
  for (const d of back.state.datasets) await db.closeDataset(d.id)
})

await ok('definitions that no longer compile are reported, the file still opens, and nothing else is lost', async () => {
  const w = ws.emptyWorkspace()
  w.datasets = [{ id: 'd1', source: { kind: 'file', path: csv }, spec: spec as never, calculatedFields: [{ name: 'broken', expression: 'no_such_column * 2' }] }]
  const f = join(wsDir, 'calc-broken.sightline')
  await files.saveWorkspaceFile(w, f)
  const opened = await open(f)
  assert.equal(opened.entries[0].status, 'loaded', 'the dataset itself loads')
  assert.match(opened.entries[0].message ?? '', /"broken" could not be restored/)
  const back = st.fromOpened(opened as never, defaultSpec)
  assert.ok(back.notes.some((n) => /could not be restored/.test(n)), 'the user is told')
  assert.deepEqual(back.state.calcs, {})
  for (const d of back.state.datasets) await db.closeDataset(d.id)
})

await ok('malformed calculated fields in a file are dropped with a warning, valid ones kept', () => {
  const r = ws.validateWorkspace({
    ...good,
    datasets: [{ id: 'd1', source: { kind: 'file', path: 'a.csv' }, calculatedFields: [{ name: 'ok', expression: '1 + 1' }, { name: 'no expression' }, 'nope', { name: '', expression: 'x' }] }]
  })
  assert.deepEqual(r.workspace.datasets[0].calculatedFields, [{ name: 'ok', expression: '1 + 1' }])
  assert.ok(r.warnings.some((x) => /calculated fields/.test(x)))
  const none = ws.validateWorkspace({ ...good, datasets: [{ id: 'd1', source: { kind: 'file', path: 'a.csv' }, calculatedFields: 'junk' }] })
  assert.equal(none.workspace.datasets[0].calculatedFields, undefined)
})

await ok('a located file gets its calculated fields back before its chart is checked (the renderer applies them, then adopts)', async () => {
  const fields = [{ name: 'margin', expression: 'profit / sales' }]
  const onCalc = { chart: 'bar', x: 'category', y: 'margin', timeBin: 'month', agg: 'avg', filters: [], limit: 30 }
  const w = ws.emptyWorkspace()
  const gone = join(dataDir, 'gone.csv')
  w.datasets = [{ id: 'd1', source: { kind: 'file', path: gone }, spec: onCalc as never, calculatedFields: fields }]
  const f = join(wsDir, 'calc-missing.sightline')
  await files.saveWorkspaceFile(w, f)
  const { state } = st.fromOpened((await open(f)) as never, defaultSpec)
  assert.equal(state.unresolved.length, 1)
  assert.deepEqual(state.unresolved[0].entry.calculatedFields, fields, 'the definitions wait with the entry')
  const located = await db.importFile(csv)
  const waiting = st.findWaiting(located, state.unresolved, state.unresolved[0])
  assert.deepEqual(waiting?.entry.calculatedFields, fields)
  // What App.receive does: apply the definitions, then adopt with the updated columns.
  const applied = await calc.setCalculatedFields(located.id, waiting!.entry.calculatedFields!)
  assert.ok(applied.ok)
  const info2 = (applied as { dataset: typeof located }).dataset
  const adopted = st.adopt(info2, state.unresolved, state.pins, state.base, defaultSpec, state.unresolved[0])
  assert.equal(adopted.spec.y, 'margin', 'the chart keeps the calculated field')
  assert.equal(adopted.notes.length, 0)
  const after = st.toWorkspace({ ...state, datasets: [info2], specs: { [info2.id]: adopted.spec }, calcs: { [info2.id]: fields }, unresolved: adopted.unresolved, pins: adopted.pins, base: adopted.base } as never)
  assert.deepEqual(after.datasets.find((d) => d.id === 'd1')?.calculatedFields, fields, 'and the definitions are saved again under the same entry')
  await db.closeDataset(info2.id)
})

// ---- cleaning steps (#65) against the real engine ----
const dirtyCsv = join(dataDir, 'dirty.csv')
const dirtyText = 'id,amount_text,region,units\n1,100,north,5\n2,"1,200",North,6\n3,abc,south,7\n3,abc,south,7\n4,50,south,\n'
writeFileSync(dirtyCsv, dirtyText)
const dirtySteps = [
  { id: 'c1', kind: 'removeDuplicates' },
  { id: 'c2', kind: 'convertType', column: 'amount_text', to: 'number' },
  { id: 'c3', kind: 'dropMissing', column: 'ghost' }, // a column the file does not have
  { id: 'c4', kind: 'blankValues', column: 'region', tokens: ['n/a'] } // from a newer build
]
const dirtyFields = [{ name: 'double', expression: '[amount_text] * 2' }]
type StepStat = { id: string; state: string; error?: string }
const entryOf = (opened: { entries: { id: string; cleaningStatus?: StepStat[] }[] }, id: string) => opened.entries.find((e) => e.id === id)!
const sumBy = async (id: string, y: string) => (await db.chart({ chart: 'bar', x: 'id', y, agg: 'sum', timeBin: 'month', filters: [], limit: 30, datasetId: id } as never)).rows.reduce((t, r) => t + (r.y ?? 0), 0)

await ok('opening a workspace re-applies cleaning before calculated fields; failed and unsupported steps are reported and kept', async () => {
  const w = ws.emptyWorkspace()
  w.datasets = [{ id: 'd1', source: { kind: 'file', path: dirtyCsv }, calculatedFields: dirtyFields, cleaning: dirtySteps as never }]
  const f = join(wsDir, 'dirty.sightline')
  await files.saveWorkspaceFile(w, f)
  const opened = await open(f)
  const entry = entryOf(opened, 'd1') as unknown as { status: string; message?: string; dataset: { id: string; rowCount: number }; cleaning?: unknown; calculatedFields?: unknown; cleaningStatus: StepStat[] }
  assert.equal(entry.status, 'loaded')
  assert.equal(entry.message, undefined, `nothing could not be restored: ${entry.message}`)
  assert.equal(entry.dataset.rowCount, 4, 'the duplicate row is gone')
  assert.deepEqual(entry.cleaning, dirtySteps, 'every step stays, failed and unknown ones included, in order')
  assert.deepEqual(entry.calculatedFields, dirtyFields, 'the calculated field only type-checks on the converted column, so cleaning ran first')
  const byId = Object.fromEntries(entry.cleaningStatus.map((s) => [s.id, s]))
  assert.equal(byId.c1.state, 'applied')
  assert.equal(byId.c2.state, 'applied')
  assert.equal(byId.c3.state, 'failed')
  assert.match(byId.c3.error ?? '', /ghost/)
  assert.equal(byId.c4.state, 'unsupported')
  assert.equal(await sumBy(entry.dataset.id, 'double'), 2 * (100 + 1200 + 50), 'unparseable text became empty, the rest is numeric')
  assert.ok(!JSON.stringify(w).includes('rowsBefore'))

  // The renderer state: steps kept, status handed over separately, one note per step that did not apply.
  const back = st.fromOpened(opened as never, defaultSpec)
  const rid = back.state.datasets[0].id
  assert.deepEqual(back.state.cleaning[rid], dirtySteps)
  assert.equal(back.cleaningStatus[rid].length, 4)
  assert.equal(back.notes.filter((n) => /cleaning step|newer version/.test(n)).length, 2, back.notes.join('\n'))
  assert.equal(back.notes.length, 2, `exactly one line per step that did not apply, no summary or second message on top:\n${back.notes.join('\n')}`)
  // Saving and reopening: the failed steps are still there and nothing about their status is written.
  const out = st.toWorkspace(back.state)
  assert.deepEqual(out.datasets[0].cleaning, dirtySteps)
  const f2 = join(wsDir, 'dirty2.sightline')
  await files.saveWorkspaceFile(out, f2)
  assert.deepEqual(JSON.parse(readFileSync(f2, 'utf8')).datasets[0].cleaning, dirtySteps)
  assert.ok(!/cleaningStatus|rowsBefore/.test(readFileSync(f2, 'utf8')))
  await db.closeDataset(rid)
})

await ok('a file source and a joined dataset that were cleaned are both restored; the join reads the cleaned input', async () => {
  const w = ws.emptyWorkspace()
  const dirtyKeys = join(dataDir, 'dirty-keys.csv')
  writeFileSync(dirtyKeys, 'id,tag\n1,a\n2,b\n3,c\n4,d\n')
  const a = await db.importFile(dirtyCsv)
  const b = await db.importFile(dirtyKeys)
  const def = { type: 'inner' as const, left: jk.sourceKey(a), right: jk.sourceKey(b), keys: [{ left: 'id', right: 'id' }] }
  await db.closeDataset(a.id)
  await db.closeDataset(b.id)
  w.datasets = [
    { id: 'd1', source: { kind: 'file', path: dirtyCsv }, cleaning: [dirtySteps[0]] as never },
    { id: 'd2', source: { kind: 'file', path: dirtyKeys } },
    { id: 'd3', source: ws.joinSourceOf(def), cleaning: [{ id: 'j1', kind: 'dropMissing', column: 'units' }] as never }
  ]
  const f = join(wsDir, 'dirty-join.sightline')
  await files.saveWorkspaceFile(w, f)
  const opened = await open(f)
  const rows = Object.fromEntries(opened.entries.map((e) => [e.id, e.dataset?.rowCount]))
  assert.deepEqual(rows, { d1: 4, d2: 4, d3: 3 }, 'the join of the cleaned file (4 rows) lost the row without units')
  assert.deepEqual(opened.entries.map((e) => e.status), ['loaded', 'loaded', 'loaded'])
  assert.equal(entryOf(opened, 'd3').cleaningStatus?.[0].state, 'applied')
  for (const e of opened.entries) await db.closeDataset(e.dataset!.id)
})

await ok('a located file gets its cleaning steps back (the renderer applies them with setCleaningSteps, then adopts)', async () => {
  const w = ws.emptyWorkspace()
  w.datasets = [{ id: 'd1', source: { kind: 'file', path: join(dataDir, 'dirty-gone.csv') }, cleaning: [dirtySteps[0], dirtySteps[1]] as never, calculatedFields: dirtyFields }]
  const f = join(wsDir, 'dirty-missing.sightline')
  await files.saveWorkspaceFile(w, f)
  const { state } = st.fromOpened((await open(f)) as never, defaultSpec)
  assert.equal(state.unresolved.length, 1)
  const located = await db.importFile(dirtyCsv)
  const waiting = st.findWaiting(located, state.unresolved, state.unresolved[0])
  const res = await cleaning.setCleaningSteps(located.id, waiting!.entry.cleaning!, 'restore')
  assert.ok(res.ok, JSON.stringify(res))
  const cleaned = (res as { dataset: typeof located }).dataset
  assert.equal(cleaned.rowCount, 4)
  const applied = await calc.setCalculatedFields(cleaned.id, waiting!.entry.calculatedFields!)
  assert.ok(applied.ok, JSON.stringify(applied))
  const info2 = (applied as { dataset: typeof located }).dataset
  const adopted = st.adopt(info2, state.unresolved, state.pins, state.base, defaultSpec, state.unresolved[0])
  assert.deepEqual(adopted.cleaning, [dirtySteps[0], dirtySteps[1]])
  const after = st.toWorkspace({ ...state, datasets: [info2], specs: { [info2.id]: adopted.spec }, calcs: { [info2.id]: dirtyFields }, cleaning: { [info2.id]: adopted.cleaning! }, unresolved: adopted.unresolved, pins: adopted.pins, base: adopted.base } as never)
  assert.deepEqual(after.datasets.find((d) => d.id === 'd1')?.cleaning, [dirtySteps[0], dirtySteps[1]], 'and the steps are saved again under the same entry')
  await db.closeDataset(info2.id)
})

// ---- joined datasets: stored as a definition, never as a file path ----
const labelCsv = join(dataDir, 'labels.csv')
writeFileSync(labelCsv, 'category,label\nFurniture,F\nTechnology,T\nOffice Supplies,O\n')
const joinSpec = { chart: 'bar', x: 'label', y: 'sales', timeBin: 'month', agg: 'sum', filters: [], limit: 30 }
const labelSpec = { chart: 'bar', x: 'label', timeBin: 'month', agg: 'count', filters: [], limit: 30 }

await ok('a joined dataset is saved as its definition, rebuilt after its files on open, and its pins keep working', async () => {
  const a = await db.importFile(csv)
  const b = await db.importFile(labelCsv)
  const def = { type: 'left' as const, left: jk.sourceKey(a), right: jk.sourceKey(b), keys: [{ left: 'category', right: 'category' }] }
  const j = await joins.createJoin(def)
  const expected = JSON.stringify((await db.chart({ ...joinSpec, datasetId: j.id } as never)).rows)
  const state = {
    datasets: [a, b, j],
    specs: { [a.id]: { ...spec, datasetId: a.id }, [b.id]: { ...labelSpec, datasetId: b.id }, [j.id]: { ...joinSpec, datasetId: j.id } } as never,
    calcs: {},
    pins: [{ id: 'pj', title: 'Sales by label', path: j.path, spec: joinSpec as never }],
    unresolved: [],
    tab: 'dashboard' as const,
    activeId: j.id,
    base: null
  }
  const out = st.toWorkspace(state as never)
  assert.deepEqual(out.datasets.map((d) => d.source['kind']), ['file', 'file', 'join'], 'the join is not written as a file path')
  assert.deepEqual(ws.joinDefOf(out.datasets[2].source), def)
  assert.equal((out.pins[0] as { dataset: string }).dataset, out.datasets[2].id)
  const file = join(wsDir, 'joined.sightline')
  await files.saveWorkspaceFile(out, file)
  assert.ok(!readFileSync(file, 'utf8').includes('"path": "join:'), 'no synthetic path leaks into the file')

  for (const d of [j, b, a]) await db.closeDataset(d.id) // a new session
  const opened = await open(file)
  assert.deepEqual(opened.entries.map((e) => e.status), ['loaded', 'loaded', 'loaded'])
  const back = st.fromOpened(opened as never, defaultSpec)
  assert.equal(back.notes.length, 0, back.notes.join('\n'))
  assert.equal(back.state.datasets.length, 3)
  const rebuilt = back.state.datasets[2]
  assert.deepEqual(rebuilt.join, def, 'the join is rebuilt from its definition')
  assert.equal(rebuilt.path, jk.joinKey(def), 'with the same key, so pins find it')
  assert.equal((back.state.pins[0] as { path: string }).path, rebuilt.path)
  assert.equal(JSON.stringify((await db.chart({ ...back.state.specs[rebuilt.id], datasetId: rebuilt.id } as never)).rows), expected, 'it returns the same rows')
  assert.equal(st.snapshot(st.toWorkspace(back.state)), st.snapshot(out), 'no phantom unsaved change')
  for (const d of back.state.datasets) await db.closeDataset(d.id)
})

await ok('a join whose files are missing stays in the workspace untouched, and re-creating it reconnects its chart and pins', async () => {
  const gone = join(dataDir, 'labels-gone.csv')
  copyFileSync(labelCsv, gone)
  const a = await db.importFile(csv)
  const b = await db.importFile(gone)
  const def = { type: 'inner' as const, left: jk.sourceKey(a), right: jk.sourceKey(b), keys: [{ left: 'category', right: 'category' }] }
  const j = await joins.createJoin(def)
  const state0 = {
    datasets: [a, b, j],
    specs: { [a.id]: { ...spec, datasetId: a.id }, [b.id]: { ...labelSpec, datasetId: b.id }, [j.id]: { ...joinSpec, datasetId: j.id } } as never,
    calcs: {},
    pins: [{ id: 'pj', title: 'Sales by label', path: j.path, spec: joinSpec as never }],
    unresolved: [],
    tab: 'dashboard' as const,
    activeId: j.id,
    base: null
  }
  const file = join(wsDir, 'joined-missing.sightline')
  await files.saveWorkspaceFile(st.toWorkspace(state0 as never), file)
  for (const d of [j, b, a]) await db.closeDataset(d.id)
  rmSync(gone) // one of the joined files is gone

  const { state } = st.fromOpened((await open(file)) as never, defaultSpec)
  assert.deepEqual(state.datasets.map((d) => d.name), ['retail-orders.csv'], 'only the file that still exists loads')
  assert.equal(state.unresolved.length, 2)
  const joinEntry = state.unresolved.find((u) => u.entry.source['kind'] === 'join')!
  assert.match(joinEntry.message ?? '', /is not loaded/, 'the user is told what is missing')
  assert.equal((state.pins[0] as { path: string }).path, jk.joinKey(def), 'the pin keeps the join key, so the dashboard can offer Re-create join')
  const kept = st.toWorkspace(state)
  assert.deepEqual(kept.datasets.find((d) => d.id === joinEntry.entry.id)?.source, joinEntry.entry.source, 'the join definition is written back untouched')
  assert.equal((kept.pins[0] as { dataset: string }).dataset, joinEntry.entry.id)

  // The file comes back, and the join is created again (what Re-create join does).
  copyFileSync(labelCsv, gone)
  const located = await db.importFile(gone)
  const first = st.adopt(located, state.unresolved, state.pins, state.base, defaultSpec, state.unresolved.find((u) => u.entry.source['kind'] === 'file'))
  const again = await joins.createJoin(def)
  assert.equal(st.findWaiting(again, first.unresolved)?.entry.id, joinEntry.entry.id, 'the re-created join finds its waiting entry')
  const second = st.adopt(again, first.unresolved, first.pins, first.base, defaultSpec)
  assert.equal(second.unresolved.length, 0)
  assert.equal(second.spec.x, 'label', 'its saved chart is back')
  assert.equal((second.pins[0] as { path: string }).path, again.path)
  const after = st.toWorkspace({ ...state, datasets: [...state.datasets, located, again], specs: { ...state.specs, [again.id]: second.spec }, unresolved: second.unresolved, pins: second.pins, base: second.base } as never)
  const joinAfter = after.datasets.find((d) => d.id === joinEntry.entry.id)!
  assert.equal(joinAfter.source['kind'], 'join', 'still a join, not turned into a file')
  assert.deepEqual(ws.joinDefOf(joinAfter.source), def)
  for (const d of [again, located, ...state.datasets]) await db.closeDataset(d.id)
})

await ok('columns that vanished from the file are dropped from the restored chart with a note', async () => {
  const csv2 = join(dataDir, 'narrow.csv')
  writeFileSync(csv2, 'category,sales\nA,1\nB,2\n')
  const narrow = await db.importFile(csv2)
  await db.closeDataset(narrow.id)
  const w = ws.emptyWorkspace()
  w.datasets = [{ id: 'd1', source: { kind: 'file', path: csv2 }, spec: { ...spec, color: 'region' } as never }]
  const f = join(wsDir, 'narrow.sightline')
  await files.saveWorkspaceFile(w, f)
  const { state, notes } = st.fromOpened((await open(f)) as never, defaultSpec)
  assert.equal(state.specs[state.datasets[0].id].color, undefined)
  assert.equal(state.specs[state.datasets[0].id].filters.length, 0)
  assert.match(notes[0], /"region"/)
  await db.closeDataset(state.datasets[0].id)
})

// ---- migration of the old localStorage pins ----
await ok('legacy dashboards keep their text blocks, layout and sheet when migrated', () => {
  const legacy = JSON.stringify([
    { id: 'h', kind: 'text', style: 'heading', text: 'Overview', layout: { w: 'full' } },
    { id: 'c', title: 'Chart', path: 'C:\\data\\x.xlsx', sheet: 'Q2', layout: { h: 'tall' }, inheritFilters: false, spec: { chart: 'bar', x: 'c', y: 'v', timeBin: 'month', agg: 'sum', filters: [], limit: 30 } },
    { kind: 'text', text: 'no id' }
  ])
  const items = st.parseLegacyPins(legacy) as unknown as { id: string; kind?: string; sheet?: string; layout?: unknown; inheritFilters?: boolean }[]
  assert.deepEqual(items.map((p) => p.id), ['h', 'c'])
  assert.equal(items[0].kind, 'text')
  assert.deepEqual(items[0].layout, { w: 'full' })
  assert.equal(items[1].sheet, 'Q2')
  assert.deepEqual(items[1].layout, { h: 'tall' })
  assert.equal(items[1].inheritFilters, false)
})

await ok('legacy localStorage pins are parsed, validated and merged once', () => {
  const legacy = JSON.stringify([
    { id: 'a', title: 'Old pin', path: 'C:\\data\\x.csv', spec: { chart: 'bar', x: 'c', y: 'v', timeBin: 'month', agg: 'sum', filters: [], limit: 30 } },
    { id: 'b', path: 'C:\\data\\y.csv', spec: { chart: 'pie', x: 'c', timeBin: 'month', agg: 'count', filters: [], limit: 10 } },
    { id: 'bad', title: 'No spec', path: 'C:\\data\\z.csv' },
    { title: 'No id', path: 'q', spec: { chart: 'bar' } },
    null
  ])
  const pins = st.parseLegacyPins(legacy)
  assert.deepEqual(pins.map((p) => [p.id, p.title]), [['a', 'Old pin'], ['b', 'Chart']])
  assert.deepEqual(st.parseLegacyPins('not json'), [])
  assert.deepEqual(st.parseLegacyPins(null), [])
  assert.equal(st.mergeLegacyPins(pins, pins).length, 2, 'merging twice does not duplicate')
  // Legacy pins become a valid workspace even though none of their files are open.
  const w = st.toWorkspace({ ...state0, datasets: [], specs: {}, pins, activeId: null, tab: 'dashboard' })
  assert.deepEqual(w.datasets.map((d) => d.source['path']), ['C:\\data\\x.csv', 'C:\\data\\y.csv'])
  assert.equal(ws.validateWorkspace(JSON.parse(JSON.stringify(w))).warnings.length, 0)
})

await ok('the autosaved session form keeps absolute paths', async () => {
  const f = join(root, 'session.sightline')
  await files.saveSessionFile({ ...base, session: { file: null } }, f)
  const onDisk = JSON.parse(readFileSync(f, 'utf8'))
  assert.equal(onDisk.datasets[0].source.path, csv)
  assert.deepEqual(onDisk.session, { file: null })
})

rmSync(root, { recursive: true, force: true })
console.log(`\n${checks} checks passed`)
assert.ok(!existsSync(root))
process.exit(0)
