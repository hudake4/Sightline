// Databases (#64) and the workspace: a `db` source is saved as where the table is and never a password, reopens by reading the table
// again, shares pins / joins / Refresh with files, stays under "Not loaded" with the reason when the database cannot be reached (a
// connection that is down is tried once, not once per table), and is adopted by its waiting entry when it comes back. Real SQLite,
// real DuckDB; the PostgreSQL entries point at a port nothing listens on.
// node --experimental-strip-types --no-warnings scripts/test-database-workspace.mts
import assert from 'node:assert/strict'
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { mkdtemp, rm } from 'node:fs/promises'
import { register } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'

register(
  'data:text/javascript,' +
    encodeURIComponent(`export async function resolve(s, c, next) {
      try { return await next(s, c) } catch (e) { if (s.startsWith('.')) return next(s + '.ts', c); throw e }
    }`)
)

const root = await mkdtemp(join(tmpdir(), 'sl-db-ws-'))
const scratch = join(root, 'tmp')
mkdirSync(scratch)
for (const v of ['TEMP', 'TMP', 'TMPDIR']) process.env[v] = scratch

const ws = await import('../src/shared/workspace.ts')
const dbm = await import('../src/shared/database.ts')
const files = await import('../src/main/workspaceFile.ts')
const db = await import('../src/main/db.ts')
const joins = await import('../src/main/join.ts')
const jk = await import('../src/shared/join.ts')
const st = await import('../src/renderer/src/lib/workspaceState.ts')
const { defaultSpec, pinMatches, pinSource } = await import('../src/renderer/src/lib/state.ts')
const { openDatabaseTable, databaseCleanupsSettled } = await import('../src/main/openDatabase.ts')
const { rememberPassword } = await import('../src/main/dbCredentials.ts')
const { refreshDataset } = await import('../src/main/refresh.ts')

let checks = 0
const ok = async (name: string, fn: () => void | Promise<void>): Promise<void> => {
  await fn()
  checks++
  console.log('ok  ', name)
}

const shop = join(root, 'shop.db')
const sqlite = new DatabaseSync(shop)
sqlite.exec(`
  CREATE TABLE sales (id INTEGER, region TEXT, amount REAL);
  INSERT INTO sales VALUES (1, 'West', 10.5), (2, 'East', 20), (3, 'West', 30);
  CREATE TABLE customers (id INTEGER, name TEXT);
  INSERT INTO customers VALUES (1, 'Ana'), (2, 'Bo'), (3, 'Cy');
`)
sqlite.close()
const lite = { engine: 'sqlite' as const, path: shop }
const down = { engine: 'postgres' as const, host: '127.0.0.1', port: 1, database: 'shop', user: 'ana', ssl: 'off' as const }
const spec = { chart: 'bar', x: 'region', y: 'amount', timeBin: 'month', agg: 'sum', filters: [{ field: 'region', op: 'in', values: ['West'] }], limit: 30 }

const wsDir = join(root, 'ws')
mkdirSync(wsDir)
const file = join(wsDir, 'saved.sightline')
const source = {
  format: 'sightline-workspace',
  version: 1,
  futureTopLevel: { keep: true },
  activeDataset: 'd1',
  datasets: [
    { id: 'd1', source: { ...dbm.dbSourceOf({ connection: lite, table: { table: 'sales' } }), futureOption: 'Q2' }, spec, label: 'Sales (db)' },
    { id: 'd2', source: dbm.dbSourceOf({ connection: lite, table: { table: 'customers' } }) },
    { id: 'd3', source: dbm.dbSourceOf({ connection: down, table: { schema: 'sales', table: 'orders' } }), spec },
    { id: 'd4', source: dbm.dbSourceOf({ connection: down, table: { schema: 'sales', table: 'items' } }) }
  ],
  pins: [
    { id: 'p1', title: 'Sales by region', dataset: 'd1', spec },
    { id: 'p2', title: 'Orders', dataset: 'd3', spec }
  ]
}

try {
  // ---- format -------------------------------------------------------------------------------------------------------------
  await ok('format: a db source is kept as it is, with everything unknown, and holds no password', () => {
    const r = ws.validateWorkspace(source)
    assert.equal(r.warnings.length, 0, r.warnings.join('\n'))
    assert.deepEqual(r.workspace.datasets[0].source, source.datasets[0].source)
    assert.equal(r.workspace.datasets[0].label, 'Sales (db)')
    assert.deepEqual(r.workspace.futureTopLevel, { keep: true })
    assert.ok(ws.isDbSource(r.workspace.datasets[0].source) && !ws.isFileSource(r.workspace.datasets[0].source))
    assert.deepEqual(ws.parseWorkspace(ws.serializeWorkspace(r.workspace)).workspace, r.workspace)
    assert.doesNotMatch(ws.serializeWorkspace(r.workspace), /pass/i)
  })
  await ok('format: a password that someone put in the file is dropped when it is read and never written back', () => {
    const tainted = JSON.parse(JSON.stringify(source))
    tainted.datasets[2].source.password = 'hunter2'
    const r = ws.validateWorkspace(tainted)
    assert.ok(r.warnings.some((w) => /"password"/.test(w) && /never keeps a password/.test(w)), r.warnings.join('\n'))
    assert.ok(!('password' in r.workspace.datasets[2].source))
    assert.doesNotMatch(ws.serializeWorkspace(r.workspace), /hunter2/)
    // Even a state that holds one (it should not) is not written.
    const dirty = { ...r.workspace, datasets: r.workspace.datasets.map((d, i) => (i === 2 ? { ...d, source: { ...d.source, password: 'hunter2', dbPwd: 'hunter2' } } : d)) }
    assert.doesNotMatch(ws.serializeWorkspace(dirty), /hunter2/)
  })
  await ok('relativizing paths leaves a db source alone (a SQLite file keeps its absolute path)', () => {
    const r = ws.validateWorkspace(source).workspace
    assert.deepEqual(files.relativizeWorkspace(r, file).datasets[0].source, r.datasets[0].source)
    assert.deepEqual(files.absolutizeWorkspace(r, file).found, {}, 'only files are looked for on disk')
  })

  // ---- open ----------------------------------------------------------------------------------------------------------------
  writeFileSync(file, JSON.stringify(source))
  const calls: string[] = []
  const countingLoader = (origin: Parameters<typeof openDatabaseTable>[0] extends never ? never : { connection: typeof lite | typeof down; table: { schema?: string; table: string } }) => {
    calls.push(dbm.dbRef(origin.connection, origin.table))
    return openDatabaseTable(origin.connection, origin.table)
  }
  const { workspace, warnings, found } = await files.loadWorkspaceFile(file)
  // A new session knows no password: the PostgreSQL tables wait for it, and the server is not even tried.
  const fresh = await files.loadEntries(workspace, found, undefined, undefined, countingLoader)
  await ok('reopen in a new session: PostgreSQL tables wait for the password (nothing is sent anywhere), SQLite needs none', () => {
    assert.deepEqual(fresh.map((e) => e.status), ['loaded', 'loaded', 'error', 'error'])
    assert.match(fresh[2].message!, /password for shop on 127\.0\.0\.1 is not known in this session.*Open database/)
    assert.equal(fresh[3].message, fresh[2].message)
    for (const e of fresh) if (e.dataset) void db.closeDataset(e.dataset.id)
  })
  // The password was entered earlier in this session, and the server is down.
  rememberPassword(dbm.connectionKey(down), 'pw-for-this-session')
  calls.length = 0
  const entries = await files.loadEntries(workspace, found, undefined, undefined, countingLoader)
  const opened = { file, restored: false, workspace, warnings, entries }
  await ok('reopen: the SQLite tables are read again; the unreachable server fails with the reason and is tried once', () => {
    assert.deepEqual(entries.map((e) => e.status), ['loaded', 'loaded', 'error', 'error'])
    assert.equal(calls.filter((c) => c.startsWith('postgres://')).length, 1, 'one attempt for two tables of a down connection: ' + calls.join(', '))
    assert.match(entries[2].message!, /Nothing is listening at 127\.0\.0\.1:1/)
    assert.equal(entries[3].message, entries[2].message)
    assert.equal(entries[0].dataset!.rowCount, 3)
    assert.equal(entries[0].dataset!.path, dbm.dbRef(lite, { table: 'sales' }))
    assert.equal(entries[0].dataset!.name, 'sales')
    assert.ok(!JSON.stringify(entries).includes('pw-for-this-session'), 'the password is nowhere in what the window gets')
  })
  const state = st.fromOpened(opened as never, defaultSpec).state
  await ok('pins and labels: a pin on a table is keyed by its reference, found by its dataset, and labelled with the table', () => {
    const sales = state.datasets.find((d) => d.name === 'sales')!
    const pin = state.pins.find((p) => 'title' in p && p.title === 'Sales by region')! as { path: string; sheet?: string }
    assert.equal(pin.path, dbm.dbRef(lite, { table: 'sales' }))
    assert.ok(pinMatches(pin, sales))
    assert.equal(pinSource(pin), 'sales')
    assert.equal(jk.sourceLabel(pin.path), 'sales')
    assert.equal(pinSource({ path: dbm.dbRef(down, { schema: 'sales', table: 'orders' }) }), 'sales.orders')
    assert.equal(state.specs[sales.id].filters[0].field, 'region', 'its saved chart came back')
  })
  await ok('not loaded: the entries wait with their reason, nothing to Locate, and a pin still names its table', () => {
    assert.equal(state.unresolved.length, 2)
    const u = state.unresolved[0]
    assert.ok(ws.isDbSource(u.entry.source) && !ws.isFileSource(u.entry.source))
    assert.equal(u.status, 'error')
    assert.equal(st.refOf(u.entry), dbm.dbRef(down, { schema: 'sales', table: 'orders' }))
    const pin = state.pins.find((p) => 'title' in p && p.title === 'Orders')! as { path: string }
    assert.equal(pin.path, st.refOf(u.entry))
  })

  await ok('the notice for datasets that did not load says what to do for each kind', () => {
    const waiting = (...kinds: string[]) => kinds.map((kind) => ({ entry: { id: kind, source: { kind } }, status: 'error' as const }))
    assert.match(st.pendingNote(waiting('file', 'url')), /^2 files could not be loaded\. Locate them in the sidebar/)
    assert.match(st.pendingNote(waiting('db')), /^1 table of a database could not be read\. Use Connect… .*never saved/)
    assert.match(st.pendingNote(waiting('db', 'db')), /^2 tables of a database/)
    assert.match(st.pendingNote(waiting('db', 'file')), /^2 datasets could not be loaded\..*locate the files and connect to the databases/)
    assert.equal(st.pendingNote([]), '')
  })

  // ---- save ----------------------------------------------------------------------------------------------------------------
  const resaved = join(wsDir, 'resaved.sightline')
  await ok('save: tables are written as where they are, entries that are not loaded are kept, unknown fields stay, no password', async () => {
    const out = st.toWorkspace(state)
    await files.saveWorkspaceFile(out, resaved)
    const text = readFileSync(resaved, 'utf8')
    assert.doesNotMatch(text, /pass|pwd|secret/i)
    const json = JSON.parse(text)
    assert.deepEqual(json.datasets.find((d: { id: string }) => d.id === 'd1').source, source.datasets[0].source)
    assert.equal(json.datasets.find((d: { id: string }) => d.id === 'd1').label, 'Sales (db)')
    assert.deepEqual(json.datasets.find((d: { id: string }) => d.id === 'd3').source, source.datasets[2].source)
    assert.equal(json.datasets.length, 4)
    assert.equal(json.pins.find((p: { id: string }) => p.id === 'p2').dataset, 'd3')
    const session = join(wsDir, 'session.sightline')
    await files.saveSessionFile({ ...out, session: { file: null } }, session)
    assert.doesNotMatch(readFileSync(session, 'utf8'), /pass|pwd|secret/i)
  })
  await ok('save: a table opened from the dialog (no workspace yet) is saved as a db source; a pin on a closed table keeps its source', async () => {
    const fresh = await openDatabaseTable(lite, { table: 'customers' })
    const out = st.toWorkspace({
      datasets: [fresh],
      specs: { [fresh.id]: defaultSpec(fresh) },
      calcs: {},
      pins: [{ id: 'q', title: 'T', path: fresh.path, spec }, { id: 'r', title: 'Gone', path: dbm.dbRef(down, { schema: 'sales', table: 'orders' }), spec }],
      unresolved: [],
      tab: 'explore',
      activeId: fresh.id,
      base: null
    })
    assert.deepEqual(out.datasets[0].source, dbm.dbSourceOf({ connection: lite, table: { table: 'customers' } }))
    assert.equal(out.pins[0] && 'dataset' in out.pins[0] ? out.pins[0].dataset : null, out.datasets[0].id)
    assert.equal(out.datasets[1].source.kind, 'db', 'a pin whose table is not open is kept against a db source, not a file path')
    assert.deepEqual(dbm.dbOriginOf(out.datasets[1].source)!.table, { schema: 'sales', table: 'orders' })
    await db.closeDataset(fresh.id)
  })

  // ---- join, Refresh --------------------------------------------------------------------------------------------------------
  await ok('a join of two tables is rebuilt by reference, like one of files', async () => {
    const a = state.datasets.find((d) => d.name === 'sales')!
    const b = state.datasets.find((d) => d.name === 'customers')!
    const j = await joins.createJoin({ type: 'inner', left: jk.sourceKey(a), right: jk.sourceKey(b), keys: [{ left: 'id', right: 'id' }] })
    assert.equal(j.rowCount, 3)
    await db.closeDataset(j.id)
  })
  await ok('Refresh reads the table again into the same dataset and keeps its origin', async () => {
    const sales = state.datasets.find((d) => d.name === 'sales')!
    const writer = new DatabaseSync(shop)
    writer.exec(`INSERT INTO sales VALUES (4, 'East', 40), (5, 'East', 50)`)
    writer.close()
    const r = await refreshDataset(sales.id)
    assert.ok(r.ok, r.ok ? '' : r.error)
    assert.equal(r.dataset.id, sales.id)
    assert.equal(r.dataset.rowCount, 5)
    assert.deepEqual(r.dataset.db, { connection: lite, table: { table: 'sales' } })
    assert.equal(r.dataset.name, 'sales')
  })
  await ok('Refresh of a table whose file is gone fails with the reason and leaves the data as it was', async () => {
    const customers = state.datasets.find((d) => d.name === 'customers')!
    renameSync(shop, `${shop}.moved`)
    const r = await refreshDataset(customers.id)
    assert.ok(!r.ok)
    assert.match(r.error, /Could not refresh customers: The file shop\.db was not found/)
    assert.match(r.error, /The data on screen is unchanged/)
    assert.equal(db.get(customers.id).rowCount, 3)
  })

  // ---- the database comes back: the waiting entry is adopted -----------------------------------------------------------
  // (the file is still gone: open the workspace again, offline)
  const offline = await files.loadWorkspaceFile(file)
  const offlineEntries = await files.loadEntries(offline.workspace, offline.found)
  const offlineState = st.fromOpened({ file, restored: false, workspace: offline.workspace, entries: offlineEntries, warnings: [] } as never, defaultSpec).state
  await ok('offline: every table of a missing file waits under "Not loaded" and the dashboard keeps its pins', () => {
    assert.deepEqual(offlineEntries.map((e) => e.status), ['error', 'error', 'error', 'error'])
    assert.match(offlineEntries[0].message!, /shop\.db was not found/)
    assert.equal(offlineState.datasets.length, 0)
    assert.equal(offlineState.unresolved.length, 4)
    assert.equal(offlineState.pins.length, 2)
  })
  renameSync(`${shop}.moved`, shop)
  await ok('back online: the same table loaded again is adopted by its waiting entry (chart and pins come back)', async () => {
    const ds = await openDatabaseTable(lite, { table: 'sales' })
    const waiting = offlineState.unresolved.find((x) => st.refOf(x.entry) === ds.path)!
    assert.equal(st.findWaiting(ds, offlineState.unresolved), waiting, 'found without being told which entry')
    const a = st.adopt(ds, offlineState.unresolved, offlineState.pins, offlineState.base, defaultSpec)
    assert.equal(a.unresolved.length, 3, 'the entry is no longer waiting')
    assert.equal(a.spec.x, 'region', 'its saved chart came back')
    const out = st.toWorkspace({ ...offlineState, datasets: [ds], specs: { [ds.id]: a.spec }, unresolved: a.unresolved, pins: a.pins, base: a.base })
    assert.equal(out.datasets.filter((d) => d.source.kind === 'db' && d.source['table'] === 'sales').length, 1, 'one entry for the table, not two')
    assert.equal(out.datasets.find((d) => d.id === 'd1')!.source['futureOption'], 'Q2')
    await db.closeDataset(ds.id)
  })

  // ---- a build from before this feature -----------------------------------------------------------------------------------------
  await ok('a build that does not know db sources lists them as unsupported and writes them back unchanged (checked on the format)', () => {
    const r = ws.validateWorkspace({ ...source, datasets: [{ id: 'x', source: { kind: 'future-db', thing: 1 } }], pins: [] })
    assert.deepEqual(r.workspace.datasets[0].source, { kind: 'future-db', thing: 1 })
  })

  await databaseCleanupsSettled()
  console.log(`\n${checks} checks passed.`)
} finally {
  await rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
}
