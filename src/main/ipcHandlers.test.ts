// The IPC handlers that sit between the window and the main-process modules: what they accept from the page, what they
// refuse, and what they pass on. The modules behind them are replaced; their own tests live next to them.
import { join } from 'node:path'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { DatabaseError } from '../shared/database'
import { electron, invoke, makeSender, resetElectron } from './testing/electronMock'
import * as mock from './testing/electronMock'

vi.mock('electron', async () => (await import('./testing/electronMock')).electronModule)

const h = vi.hoisted(() => ({
  op: null as null | { importFile: ReturnType<typeof vi.fn>; end: ReturnType<typeof vi.fn>; signal: AbortSignal },
  beginImport: vi.fn(),
  listTables: vi.fn(),
  openDatabaseTable: vi.fn(),
  sweepDb: vi.fn(),
  openUrlDataset: vi.fn(),
  sweepDownloads: vi.fn(),
  refreshDataset: vi.fn(),
  loadWorkspaceFile: vi.fn(),
  loadEntries: vi.fn(),
  saveSessionFile: vi.fn(),
  saveWorkspaceFile: vi.fn(),
  exportTableFile: vi.fn(),
  exportDatasetFile: vi.fn(),
  exportSql: vi.fn(),
  exportDashboard: vi.fn()
}))

vi.mock('./importIpc', () => ({ beginImport: (...a: unknown[]) => h.beginImport(...a) }))
vi.mock('./database', () => ({ listTables: (...a: unknown[]) => h.listTables(...a) }))
vi.mock('./openDatabase', () => ({
  openDatabaseTable: (...a: unknown[]) => h.openDatabaseTable(...a),
  sweepStaleDatabaseTemps: (...a: unknown[]) => h.sweepDb(...a)
}))
vi.mock('./openUrl', () => {
  class UrlImportError extends Error {}
  return { UrlImportError, openUrlDataset: (...a: unknown[]) => h.openUrlDataset(...a), sweepStaleDownloads: (...a: unknown[]) => h.sweepDownloads(...a) }
})
vi.mock('./refresh', () => ({ refreshDataset: (...a: unknown[]) => h.refreshDataset(...a) }))
vi.mock('./workspaceFile', () => ({
  loadWorkspaceFile: (...a: unknown[]) => h.loadWorkspaceFile(...a),
  loadEntries: (...a: unknown[]) => h.loadEntries(...a),
  saveSessionFile: (...a: unknown[]) => h.saveSessionFile(...a),
  saveWorkspaceFile: (...a: unknown[]) => h.saveWorkspaceFile(...a)
}))
vi.mock('./exportData', () => ({
  exportTableFile: (...a: unknown[]) => h.exportTableFile(...a),
  exportDatasetFile: (...a: unknown[]) => h.exportDatasetFile(...a)
}))
vi.mock('./sqlConsole', () => ({ exportSql: (...a: unknown[]) => h.exportSql(...a) }))
vi.mock('./exportDashboard', async (orig) => ({ ...(await orig<typeof import('./exportDashboard')>()), exportDashboard: (...a: unknown[]) => h.exportDashboard(...a) }))

import { registerDatabaseIpc } from './databaseIpc'
import { registerDashboardExportIpc } from './exportDashboardIpc'
import { registerExportIpc } from './exportIpc'
import { registerOpenUrlIpc, urlPolicy } from './openUrlIpc'
import { registerRefreshIpc } from './refreshIpc'
import { registerWorkspaceIpc } from './workspaceIpc'
import { forgetPassword, hasPassword } from './dbCredentials'
import { UrlImportError } from './openUrl'

const pg = { engine: 'postgres', host: 'db.example.com', port: 5432, database: 'shop', user: 'reader', ssl: 'verify' }
const lite = { engine: 'sqlite', path: 'C:\\data\\shop.db' }
const canceled = (): Error => Object.assign(new Error('Import canceled'), { name: 'ImportCanceledError' })

beforeEach(() => {
  resetElectron()
  for (const fn of Object.values(h)) if (typeof fn === 'function' && 'mockReset' in fn) (fn as ReturnType<typeof vi.fn>).mockReset()
  h.op = { importFile: vi.fn(), end: vi.fn(), signal: new AbortController().signal }
  h.beginImport.mockImplementation(() => h.op)
  h.sweepDb.mockResolvedValue(undefined)
  h.sweepDownloads.mockResolvedValue(undefined)
  forgetPassword()
  delete process.env['SIGHTLINE_TEST_ALLOW_LOOPBACK_HTTP']
})

describe('database (#64)', () => {
  beforeEach(() => registerDatabaseIpc())

  it('cleans up stale temporary copies when it registers, and a failing sweep is ignored', async () => {
    expect(h.sweepDb).toHaveBeenCalledTimes(1)
    h.sweepDb.mockRejectedValue(new Error('locked'))
    registerDatabaseIpc()
    await new Promise((r) => setTimeout(r))
  })

  it('db-tables: lists the tables, remembers the password for the session, and never returns it', async () => {
    h.listTables.mockResolvedValue([{ schema: 'public', table: 'orders', kind: 'table' }])
    const res = await invoke('db-tables', pg, 's3cret')
    expect(res).toEqual({ ok: true, tables: [{ schema: 'public', table: 'orders', kind: 'table' }] })
    expect(JSON.stringify(res)).not.toContain('s3cret')
    expect(h.listTables).toHaveBeenCalledWith(expect.objectContaining({ engine: 'postgres', host: 'db.example.com' }), 's3cret')
    expect(await invoke('db-session', pg)).toBe(true)
  })

  it('db-tables: a blank password reuses the remembered one; SQLite needs none', async () => {
    h.listTables.mockResolvedValue([])
    await invoke('db-tables', pg, 's3cret')
    await invoke('db-tables', pg, undefined)
    expect(h.listTables).toHaveBeenLastCalledWith(expect.anything(), 's3cret')
    await invoke('db-tables', lite, 'ignored')
    expect(h.listTables).toHaveBeenLastCalledWith({ engine: 'sqlite', path: 'C:\\data\\shop.db' }, undefined)
  })

  it('db-tables: an over-long password is not used', async () => {
    h.listTables.mockResolvedValue([])
    await invoke('db-tables', pg, 'x'.repeat(2000))
    expect(h.listTables).toHaveBeenCalledWith(expect.anything(), undefined)
  })

  it('db-tables: bad connection details are refused before anything connects', async () => {
    expect(await invoke('db-tables', { engine: 'mysql' }, '')).toEqual({ ok: false, error: 'Choose a database type.' })
    expect(await invoke('db-tables', { ...pg, host: 'user@host' }, '')).toMatchObject({ ok: false })
    expect(await invoke('db-tables', null, '')).toMatchObject({ ok: false })
    expect(h.listTables).not.toHaveBeenCalled()
  })

  it('db-tables: shows the database error, and forgets a remembered password that stopped working', async () => {
    h.listTables.mockResolvedValueOnce([])
    await invoke('db-tables', pg, 'old')
    expect(await invoke('db-session', pg)).toBe(true)
    h.listTables.mockRejectedValueOnce(new DatabaseError('Password authentication failed.', { connection: true }))
    expect(await invoke('db-tables', pg, undefined)).toEqual({ ok: false, error: 'Password authentication failed.' })
    expect(hasPassword('postgres://reader@db.example.com:5432/shop')).toBe(false)
  })

  it('db-tables: keeps a password the user just typed when it fails, and words an unknown error without it', async () => {
    h.listTables.mockRejectedValueOnce(Object.assign(new Error('connect ECONNREFUSED hunter22'), { code: 'ECONNREFUSED' }))
    const res = await invoke('db-tables', pg, 'hunter22')
    expect(res.ok).toBe(false)
    expect(res.error).not.toContain('hunter22')
  })

  it('db-open: opens each table as one import operation and ends it', async () => {
    h.openDatabaseTable.mockImplementation(async (_c: unknown, t: { table: string }) => ({ id: t.table }))
    const res = await invoke('db-open', pg, [{ schema: 'public', table: 'orders' }, { table: 'customers' }])
    expect(res).toEqual({ datasets: [{ id: 'orders' }, { id: 'customers' }], errors: [] })
    expect(h.beginImport).toHaveBeenCalledWith(mock.sender, 2)
    expect(h.op!.end).toHaveBeenCalledTimes(1)
  })

  it('db-open: refuses bad details, an empty or invalid table list, and caps the list at 200', async () => {
    expect(await invoke('db-open', null, [{ table: 't' }])).toMatchObject({ datasets: [], errors: [expect.any(String)] })
    expect(await invoke('db-open', pg, [])).toEqual({ datasets: [], errors: ['Choose at least one table.'] })
    expect(await invoke('db-open', pg, 'orders')).toEqual({ datasets: [], errors: ['Choose at least one table.'] })
    expect(await invoke('db-open', pg, [{}, null, 5])).toEqual({ datasets: [], errors: ['Choose at least one table.'] })
    h.openDatabaseTable.mockResolvedValue({ id: 'x' })
    const many = Array.from({ length: 250 }, (_, i) => ({ table: `t${i}` }))
    const res = await invoke('db-open', pg, many)
    expect(res.datasets).toHaveLength(200)
  })

  it('db-open: a table that fails is reported and the others still open', async () => {
    h.openDatabaseTable.mockImplementation(async (_c: unknown, t: { table: string }) => {
      if (t.table === 'dropped') throw new DatabaseError('The table "dropped" no longer exists.')
      if (t.table === 'odd') throw new Error('boom')
      return { id: t.table }
    })
    const res = await invoke('db-open', pg, [{ table: 'a' }, { table: 'dropped' }, { table: 'odd' }, { table: 'b' }])
    expect(res.datasets).toEqual([{ id: 'a' }, { id: 'b' }])
    expect(res.errors).toEqual(['The table "dropped" no longer exists.', 'Could not open the table: boom'])
  })

  it('db-open: stops at the first table when the database itself is out of reach', async () => {
    h.openDatabaseTable.mockRejectedValue(new DatabaseError('The server is not reachable.', { connection: true }))
    const res = await invoke('db-open', pg, [{ table: 'a' }, { table: 'b' }, { table: 'c' }])
    expect(res.errors).toEqual(['The server is not reachable.'])
    expect(h.openDatabaseTable).toHaveBeenCalledTimes(1)
    expect(h.op!.end).toHaveBeenCalledTimes(1)
  })

  it('db-open: a cancel keeps what was read and says it was canceled', async () => {
    h.openDatabaseTable.mockResolvedValueOnce({ id: 'a' }).mockRejectedValueOnce(canceled())
    const res = await invoke('db-open', pg, [{ table: 'a' }, { table: 'b' }, { table: 'c' }])
    expect(res).toEqual({ datasets: [{ id: 'a' }], errors: [], canceled: true })
    expect(h.op!.end).toHaveBeenCalledTimes(1)
  })

  it('db-session: false for a password-less server never seen, true for SQLite and for a remembered password, false for bad details', async () => {
    expect(await invoke('db-session', pg)).toBe(false)
    expect(await invoke('db-session', lite)).toBe(true)
    expect(await invoke('db-session', { engine: 'x' })).toBe(false)
  })

  it('db-pick-file: offers SQLite files, and returns the choice or null', async () => {
    electron.showOpenDialog.mockResolvedValueOnce({ canceled: false, filePaths: ['C:\\x\\shop.db'] })
    expect(await invoke('db-pick-file')).toBe('C:\\x\\shop.db')
    const [, options] = electron.showOpenDialog.mock.calls[0].length === 2 ? electron.showOpenDialog.mock.calls[0] : [null, electron.showOpenDialog.mock.calls[0][0]]
    expect(options.filters[0].extensions).toEqual(expect.arrayContaining(['db', 'sqlite', 'sqlite3']))
    electron.showOpenDialog.mockResolvedValueOnce({ canceled: true, filePaths: [] })
    expect(await invoke('db-pick-file')).toBeNull()
    electron.showOpenDialog.mockResolvedValueOnce({ canceled: false, filePaths: [] })
    expect(await invoke('db-pick-file')).toBeNull()
  })

  it('db-pick-file: attaches the dialog to the window when there is one', async () => {
    electron.window = { id: 'win' }
    electron.showOpenDialog.mockResolvedValueOnce({ canceled: true, filePaths: [] })
    await invoke('db-pick-file')
    expect(electron.showOpenDialog.mock.calls[0][0]).toEqual({ id: 'win' })
  })
})

describe('open-url (#49)', () => {
  beforeEach(() => registerOpenUrlIpc())

  it('only plain https unless a source build is told otherwise', () => {
    expect(urlPolicy()).toEqual({ allowLoopbackHttp: false })
    process.env['SIGHTLINE_TEST_ALLOW_LOOPBACK_HTTP'] = '1'
    expect(urlPolicy()).toEqual({ allowLoopbackHttp: true })
    electron.isPackaged = true // a packaged build never allows it
    expect(urlPolicy()).toEqual({ allowLoopbackHttp: false })
  })

  it('refuses anything that is not a string without starting an import', async () => {
    expect((await invoke('open-url', 42)).errors[0]).toMatch(/Enter a web address/)
    expect(h.beginImport).not.toHaveBeenCalled()
  })

  it('downloads the address as one import operation and ends it', async () => {
    h.openUrlDataset.mockResolvedValue({ id: 'u1' })
    expect(await invoke('open-url', 'https://example.com/a.csv')).toEqual({ datasets: [{ id: 'u1' }], errors: [] })
    expect(h.openUrlDataset).toHaveBeenCalledWith('https://example.com/a.csv', expect.objectContaining({ allowLoopbackHttp: false, run: h.op }))
    expect(h.beginImport).toHaveBeenCalledWith(mock.sender, 1)
    expect(h.op!.end).toHaveBeenCalledTimes(1)
  })

  it('shows the message of a refused address as it is, and wraps an unexpected failure', async () => {
    h.openUrlDataset.mockRejectedValueOnce(new UrlImportError('Only https addresses can be opened.'))
    expect((await invoke('open-url', 'http://x')).errors).toEqual(['Only https addresses can be opened.'])
    h.openUrlDataset.mockRejectedValueOnce(new Error('socket hang up'))
    expect((await invoke('open-url', 'https://x')).errors).toEqual(['Could not open the address: socket hang up'])
    expect(h.op!.end).toHaveBeenCalledTimes(2)
  })

  it('a cancel is not an error', async () => {
    h.openUrlDataset.mockRejectedValue(canceled())
    expect(await invoke('open-url', 'https://x/a.csv')).toEqual({ datasets: [], errors: [], canceled: true })
  })

  it('sweeps old downloads when it registers', () => {
    expect(h.sweepDownloads).toHaveBeenCalledTimes(1)
  })
})

describe('refresh-dataset (#50)', () => {
  beforeEach(() => registerRefreshIpc())

  it('only takes a dataset id', async () => {
    expect(await invoke('refresh-dataset', { id: 'x' })).toEqual({ ok: false, canceled: false, error: 'Unknown dataset' })
    expect(h.refreshDataset).not.toHaveBeenCalled()
  })

  it('refreshes under an import operation (so it shows progress and can be canceled) and ends it, also on failure', async () => {
    h.refreshDataset.mockImplementation(async (id: string, importFile: (...a: unknown[]) => unknown) => {
      await importFile('C:\\a.csv', undefined, {})
      return { ok: true, id }
    })
    h.op!.importFile.mockResolvedValue({})
    expect(await invoke('refresh-dataset', 'ds1')).toEqual({ ok: true, id: 'ds1' })
    expect(h.op!.importFile).toHaveBeenCalledWith('C:\\a.csv', undefined, {})
    expect(h.refreshDataset.mock.calls[0][2]).toMatchObject({ allowLoopbackHttp: false, run: h.op })
    h.refreshDataset.mockRejectedValue(new Error('gone'))
    await expect(invoke('refresh-dataset', 'ds1')).rejects.toThrow('gone')
    expect(h.op!.end).toHaveBeenCalledTimes(2)
  })
})

describe('workspaces', () => {
  const workspace = { format: 'sightline-workspace', version: 1, datasets: [], pins: [] }
  const loaded = (extra: Record<string, unknown> = {}) => ({ workspace: { ...workspace, ...extra }, warnings: ['w'], found: new Map() })
  beforeEach(() => {
    registerWorkspaceIpc()
    electron.window = { id: 'win' }
    h.loadEntries.mockResolvedValue([])
  })

  it('workspace-open: a canceled dialog opens nothing', async () => {
    electron.showOpenDialog.mockResolvedValue({ canceled: true, filePaths: [] })
    expect(await invoke('workspace-open')).toEqual({ opened: null })
  })

  it('workspace-open: loads the chosen file under an import operation, linked to that file', async () => {
    electron.showOpenDialog.mockResolvedValue({ canceled: false, filePaths: ['C:\\w\\q3.sightline'] })
    h.loadWorkspaceFile.mockResolvedValue(loaded({ datasets: [{ id: 'a', source: { kind: 'file', path: 'x.csv' } }, { id: 'b', source: { kind: 'join' } }, { id: 'c', source: { kind: 'db' } }, { id: 'd', source: { kind: 'url', url: 'https://x/y.csv' } }] }))
    const res = await invoke('workspace-open')
    expect(res.opened).toMatchObject({ file: 'C:\\w\\q3.sightline', restored: false, warnings: ['w'], entries: [] })
    expect(h.beginImport).toHaveBeenCalledWith(mock.sender, 3) // files, web addresses and database tables are imported; a join is not
    expect(h.op!.end).toHaveBeenCalledTimes(1)
    expect(electron.showOpenDialog.mock.calls[0][1].filters[0].extensions).toEqual(['sightline'])
  })

  it('workspace-open: a file named by the window skips the dialog; entries load through the operation, the downloader and the database reader', async () => {
    h.loadWorkspaceFile.mockResolvedValue(loaded())
    h.loadEntries.mockImplementation(async (_ws, _found, file, url, dbReader) => {
      await file('C:\\a.csv', { name: 'S' })
      await url('https://x/y.csv')
      await dbReader({ connection: pg, table: { table: 't' } })
      return []
    })
    h.op!.importFile.mockResolvedValue({})
    await invoke('workspace-open', 'C:\\w\\w.sightline')
    expect(electron.showOpenDialog).not.toHaveBeenCalled()
    expect(h.op!.importFile).toHaveBeenCalledWith('C:\\a.csv', { name: 'S' })
    expect(h.openUrlDataset).toHaveBeenCalledWith('https://x/y.csv', expect.objectContaining({ run: h.op }))
    expect(h.openDatabaseTable).toHaveBeenCalledWith(pg, { table: 't' }, { run: h.op })
  })

  it('workspace-open: a damaged file is reported, not thrown', async () => {
    h.loadWorkspaceFile.mockRejectedValue(new Error('Not a workspace'))
    expect(await invoke('workspace-open', 'C:\\w\\bad.sightline')).toEqual({ opened: null, error: 'Could not open the workspace: Not a workspace' })
  })

  it('workspace-startup: nothing to restore gives nothing', async () => {
    process.env['SIGHTLINE_SESSION_DIR'] = 'C:\\no\\such\\dir'
    try {
      expect(await invoke('workspace-startup')).toEqual({ opened: null })
    } finally {
      delete process.env['SIGHTLINE_SESSION_DIR']
    }
  })

  it('workspace-startup: a workspace on the command line wins; a damaged one is reported', async () => {
    const { mkdtempSync, writeFileSync, rmSync } = await import('node:fs')
    const { tmpdir } = await import('node:os')
    const { join } = await import('node:path')
    const dir = mkdtempSync(join(tmpdir(), 'sightline-ws-'))
    const file = join(dir, 'boot.SIGHTLINE')
    writeFileSync(file, '{}')
    const argv = process.argv
    try {
      process.argv = ['electron', 'main.js', file]
      h.loadWorkspaceFile.mockResolvedValue(loaded())
      const res = await invoke('workspace-startup')
      expect(res.opened).toMatchObject({ file, restored: false })
      h.loadWorkspaceFile.mockRejectedValue(new Error('Unreadable'))
      expect(await invoke('workspace-startup')).toEqual({ opened: null, error: 'Could not open the workspace: Unreadable' })
    } finally {
      process.argv = argv
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('workspace-startup: restores the last session, linked to the file it came from when that still exists; a damaged autosave never stops the start', async () => {
    const { mkdtempSync, writeFileSync, rmSync } = await import('node:fs')
    const { tmpdir } = await import('node:os')
    const { join } = await import('node:path')
    const dir = mkdtempSync(join(tmpdir(), 'sightline-session-'))
    const source = join(dir, 'real.sightline')
    writeFileSync(source, '{}')
    writeFileSync(join(dir, 'last-session.sightline'), '{}')
    process.env['SIGHTLINE_SESSION_DIR'] = dir
    const argv = process.argv
    process.argv = ['electron', 'main.js']
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    try {
      h.loadWorkspaceFile.mockResolvedValue(loaded({ session: { file: source } }))
      const res = await invoke('workspace-startup')
      expect(res.opened).toMatchObject({ file: source, restored: true })
      expect(res.opened.workspace.session).toBeUndefined()

      h.loadWorkspaceFile.mockResolvedValue(loaded({ session: { file: join(dir, 'gone.sightline') } }))
      expect((await invoke('workspace-startup')).opened.file).toBeNull()

      h.loadWorkspaceFile.mockRejectedValue(new Error('Truncated'))
      expect(await invoke('workspace-startup')).toEqual({ opened: null })
      expect(warn).toHaveBeenCalled()
    } finally {
      process.argv = argv
      warn.mockRestore()
      delete process.env['SIGHTLINE_SESSION_DIR']
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('workspace-save: saves to the file it was given without asking', async () => {
    expect(await invoke('workspace-save', workspace, 'C:\\w\\q3.sightline', false)).toEqual({ file: 'C:\\w\\q3.sightline' })
    expect(electron.showSaveDialog).not.toHaveBeenCalled()
    expect(h.saveWorkspaceFile).toHaveBeenCalledWith(expect.objectContaining({ format: 'sightline-workspace' }), 'C:\\w\\q3.sightline')
  })

  it('workspace-save: asks where for a new workspace or Save as, and adds the extension when none was typed', async () => {
    electron.showSaveDialog.mockResolvedValueOnce({ canceled: false, filePath: 'C:\\w\\new' })
    expect(await invoke('workspace-save', workspace, null, false)).toEqual({ file: 'C:\\w\\new.sightline' })
    expect(electron.showSaveDialog.mock.calls[0][1]).toMatchObject({ title: 'Save workspace', defaultPath: 'Workspace.sightline' })
    electron.showSaveDialog.mockResolvedValueOnce({ canceled: false, filePath: 'C:\\w\\copy.json' })
    expect(await invoke('workspace-save', workspace, 'C:\\w\\old.sightline', true)).toEqual({ file: 'C:\\w\\copy.json' })
    expect(electron.showSaveDialog.mock.calls[1][1]).toMatchObject({ title: 'Save workspace as', defaultPath: 'C:\\w\\old.sightline' })
  })

  it('workspace-save: a canceled dialog saves nothing; a bad document or a write error is reported', async () => {
    electron.showSaveDialog.mockResolvedValueOnce({ canceled: true })
    expect(await invoke('workspace-save', workspace, null, false)).toEqual({ file: null })
    expect(h.saveWorkspaceFile).not.toHaveBeenCalled()
    expect((await invoke('workspace-save', 'not a workspace', 'C:\\w.sightline', false)).error).toMatch(/Could not save the workspace/)
    h.saveWorkspaceFile.mockRejectedValue(new Error('EACCES'))
    expect(await invoke('workspace-save', workspace, 'C:\\w.sightline', false)).toEqual({ file: null, error: 'Could not save the workspace: EACCES' })
  })

  it('session-save: autosaves into the scratch folder when one is named, remembering the workspace file', async () => {
    process.env['SIGHTLINE_SESSION_DIR'] = 'C:\\scratch'
    try {
      await invoke('session-save', workspace, 'C:\\w\\q3.sightline')
      expect(h.saveSessionFile).toHaveBeenCalledWith(expect.objectContaining({ session: { file: 'C:\\w\\q3.sightline' } }), expect.stringMatching(/last-session\.sightline$/))
      expect(String(h.saveSessionFile.mock.calls[0][1]).replace(/\\/g, '/')).toContain('C:/scratch/')
    } finally {
      delete process.env['SIGHTLINE_SESSION_DIR']
    }
  })

  it('locate-file: asks for the file by its name, and returns the choice or null', async () => {
    electron.showOpenDialog.mockResolvedValueOnce({ canceled: false, filePaths: [join('new', 'sales.csv')] })
    expect(await invoke('locate-file', join('old', 'sales.csv'))).toBe(join('new', 'sales.csv'))
    expect(electron.showOpenDialog.mock.calls[0][1].title).toBe('Locate sales.csv')
    electron.showOpenDialog.mockResolvedValueOnce({ canceled: true, filePaths: [] })
    expect(await invoke('locate-file', 'sales.csv')).toBeNull()
  })
})

describe('data export', () => {
  beforeEach(() => {
    registerExportIpc()
    electron.window = { id: 'win' }
    h.exportTableFile.mockResolvedValue({ rows: 3, notes: [] })
    h.exportDatasetFile.mockResolvedValue({ rows: 9, notes: [] })
    h.exportSql.mockResolvedValue({ rows: 5, notes: ['n'] })
  })
  const choose = (path: string): void => void electron.showSaveDialog.mockResolvedValueOnce({ canceled: false, filePath: path })

  it('the user picks the path; the page only names what to export and the format', async () => {
    choose('C:\\out\\orders.csv')
    expect(await invoke('export-table', { columns: [] }, 'csv', 'Orders')).toEqual({ status: 'saved', file: 'C:\\out\\orders.csv', rows: 3, notes: [] })
    expect(h.exportTableFile).toHaveBeenCalledWith('C:\\out\\orders.csv', 'csv', { columns: [] })
  })

  it('suggests a safe file name: no folders, no characters Windows rejects, a default when empty', async () => {
    choose('C:\\x.csv')
    await invoke('export-table', {}, 'csv', '..\\evil/<name>:*?.csv')
    expect(electron.showSaveDialog.mock.calls[0][1].defaultPath).not.toMatch(/[\\/:*?"<>|]/)
    expect(electron.showSaveDialog.mock.calls[0][1].defaultPath).toMatch(/\.csv$/)
    choose('C:\\x.csv')
    await invoke('export-table', {}, 'csv', 12)
    expect(electron.showSaveDialog.mock.calls[1][1].defaultPath).toBe('Sightline export.csv')
    choose('C:\\x.csv')
    await invoke('export-table', {}, 'csv', 'a'.repeat(300))
    expect(electron.showSaveDialog.mock.calls[2][1].defaultPath.length).toBe(104)
  })

  it('adds the extension when the user typed another one, and keeps it when it is right (any case)', async () => {
    choose('C:\\out\\report.txt')
    expect((await invoke('export-table', {}, 'xlsx', 'r')).file).toBe('C:\\out\\report.txt.xlsx')
    choose('C:\\out\\REPORT.XLSX')
    expect((await invoke('export-table', {}, 'xlsx', 'r')).file).toBe('C:\\out\\REPORT.XLSX')
  })

  it('a canceled dialog writes nothing', async () => {
    electron.showSaveDialog.mockResolvedValueOnce({ canceled: true })
    expect(await invoke('export-table', {}, 'csv', 'x')).toEqual({ status: 'canceled' })
    electron.showSaveDialog.mockResolvedValueOnce({ canceled: false, filePath: '' })
    expect(await invoke('export-table', {}, 'csv', 'x')).toEqual({ status: 'canceled' })
    expect(h.exportTableFile).not.toHaveBeenCalled()
  })

  it('refuses an unknown format before showing a dialog', async () => {
    expect(await invoke('export-table', {}, 'exe', 'x')).toEqual({ status: 'failed', error: 'Unknown export format' })
    expect(await invoke('export-sql', 'select 1', undefined, 'x')).toMatchObject({ status: 'failed' })
    expect(electron.showSaveDialog).not.toHaveBeenCalled()
  })

  it('reports a failed write', async () => {
    choose('C:\\out\\a.csv')
    h.exportTableFile.mockRejectedValue(new Error('Disk full'))
    expect(await invoke('export-table', {}, 'csv', 'x')).toEqual({ status: 'failed', error: 'Disk full' })
    choose('C:\\out\\a.csv')
    h.exportTableFile.mockRejectedValue('weird')
    expect(await invoke('export-table', {}, 'csv', 'x')).toEqual({ status: 'failed', error: 'weird' })
  })

  it('exports a dataset with the filters, and every row of a SQL query', async () => {
    choose('C:\\out\\d.xlsx')
    const filters = [{ field: 'region', op: 'in', values: ['East'] }]
    expect(await invoke('export-dataset', 'ds1', filters, 'xlsx', 'Sales')).toMatchObject({ status: 'saved', rows: 9 })
    expect(h.exportDatasetFile).toHaveBeenCalledWith('C:\\out\\d.xlsx', 'xlsx', 'ds1', filters)
    choose('C:\\out\\d2.csv')
    await invoke('export-dataset', 'ds1', undefined, 'csv', 'Sales')
    expect(h.exportDatasetFile).toHaveBeenLastCalledWith('C:\\out\\d2.csv', 'csv', 'ds1', [])
    choose('C:\\out\\q.csv')
    expect(await invoke('export-sql', 'select 1', 'csv', 'Query')).toMatchObject({ status: 'saved', rows: 5, notes: ['n'] })
    expect(h.exportSql).toHaveBeenCalledWith('C:\\out\\q.csv', 'csv', 'select 1')
  })

  it('works without a window to attach the dialog to', async () => {
    electron.window = null
    choose('C:\\out\\a.csv')
    expect((await invoke('export-table', {}, 'csv', 'x')).status).toBe('saved')
    expect(electron.showSaveDialog.mock.calls[0]).toHaveLength(1)
  })
})

describe('dashboard export', () => {
  beforeEach(() => registerDashboardExportIpc())

  it('hands the export what it needs: the save dialog, the page snapshot read for paper, and the picture renderer', async () => {
    electron.window = { id: 'win' }
    h.exportDashboard.mockImplementation(async (_format: unknown, _name: unknown, deps: { pickPath: (o: object) => Promise<string | null>; collect: () => Promise<unknown> }) => {
      electron.showSaveDialog.mockResolvedValueOnce({ canceled: false, filePath: 'C:\\out\\d.html' })
      const path = await deps.pickPath({ title: 't' })
      electron.showSaveDialog.mockResolvedValueOnce({ canceled: true })
      const none = await deps.pickPath({ title: 't' })
      const snapshot = await deps.collect()
      return { status: 'saved', path, none, snapshot }
    })
    mock.sender.executeJavaScript.mockResolvedValue({ cards: 1 })
    const res = await invoke('export-dashboard', 'html', 'My dash')
    expect(res).toMatchObject({ status: 'saved', path: 'C:\\out\\d.html', none: null })
    // The page is laid out for paper, read, and put back (withPaper), in that order.
    const scripts = mock.sender.executeJavaScript.mock.calls.map((c) => c[0] as string)
    expect(scripts[0]).toContain('__sightlinePrepare ? window.__sightlinePrepare(true)')
    expect(scripts[1]).toContain('__sightlineSnapshot')
    expect(scripts[2]).toContain('__sightlinePrepare(false)')
    expect(h.exportDashboard.mock.calls[0][0]).toBe('html')
  })

  it('runs one export at a time', async () => {
    let release!: () => void
    h.exportDashboard.mockImplementation(() => new Promise<unknown>((r) => (release = () => r({ status: 'canceled' }))))
    const first = invoke('export-dashboard', 'png', 'a')
    await new Promise((r) => setTimeout(r))
    expect(await invoke('export-dashboard', 'png', 'b')).toEqual({ status: 'failed', error: 'Another dashboard export is still running' })
    release()
    expect(await first).toEqual({ status: 'canceled' })
    h.exportDashboard.mockResolvedValue({ status: 'canceled' })
    expect(await invoke('export-dashboard', 'png', 'c')).toEqual({ status: 'canceled' }) // free again
  })

  it('is free again after a failure', async () => {
    h.exportDashboard.mockRejectedValueOnce(new Error('boom'))
    await expect(invoke('export-dashboard', 'png', 'a')).rejects.toThrow('boom')
    h.exportDashboard.mockResolvedValue({ status: 'canceled' })
    expect(await invoke('export-dashboard', 'png', 'a')).toEqual({ status: 'canceled' })
  })

  /** Runs the picture renderer the export was given, in a window whose answers the test sets up as it is created. */
  async function renderWith(setup: (win: any) => void): Promise<{ run: () => Promise<{ png: Buffer; notes: string[] }>; window: () => any }> { // eslint-disable-line @typescript-eslint/no-explicit-any
    let render!: (html: string) => Promise<{ png: Buffer; notes: string[] }>
    h.exportDashboard.mockImplementation(async (_f: unknown, _n: unknown, deps: { renderPng: typeof render }) => {
      render = deps.renderPng
      return { status: 'canceled' }
    })
    await invoke('export-dashboard', 'png', 'a')
    let created: any // eslint-disable-line @typescript-eslint/no-explicit-any
    electron.onNewWindow = (w) => {
      created = w
      setup(w)
    }
    return { run: () => render('<html><body>x</body></html>'), window: () => created }
  }
  const pageHeight = (win: any, height: number): void => // eslint-disable-line @typescript-eslint/no-explicit-any
    void win.webContents.executeJavaScript.mockImplementation(async (code: string) => (code.includes('getBoundingClientRect') ? height : true))
  const screenshot = (win: any, answer: (method: string) => unknown = (m) => (m === 'Page.captureScreenshot' ? { data: Buffer.from('PNG!').toString('base64') } : {})): void => // eslint-disable-line @typescript-eslint/no-explicit-any
    void (win.webContents.debugger.sendCommand = vi.fn(async (method: string) => answer(method)))

  it('renders the picture in a hidden, locked-down window and tidies up', async () => {
    const r = await renderWith((w) => (pageHeight(w, 1200), screenshot(w)))
    const out = await r.run()
    expect(out.png.toString()).toBe('PNG!')
    expect(out.notes).toEqual([])
    const win = r.window()
    expect(win.options.show).toBe(false)
    expect(win.options.webPreferences).toMatchObject({ sandbox: true, contextIsolation: true, nodeIntegration: false })
    expect(win.loadFile).toHaveBeenCalledTimes(1)
    expect(win.webContents.debugger.attach).toHaveBeenCalled()
    expect(win.webContents.debugger.detach).toHaveBeenCalled()
    expect(win.destroy).toHaveBeenCalled()
  })

  it('takes the picture at 2x, and says when a very tall dashboard has to use less', async () => {
    const r = await renderWith((w) => (pageHeight(w, 10000), screenshot(w)))
    const out = await r.run()
    expect(out.notes).toHaveLength(1)
    expect(out.notes[0]).toMatch(/very tall.*instead of 2x/)
  })

  it('says so when the dashboard is too tall for a picture, and still tidies up', async () => {
    const r = await renderWith((w) => (pageHeight(w, 500_000), screenshot(w)))
    await expect(r.run()).rejects.toThrow(/too tall for one PNG/)
    expect(r.window().destroy).toHaveBeenCalled()
  })

  it('does not go on when the page cannot be measured', async () => {
    const r = await renderWith((w) => (pageHeight(w, Number.NaN), screenshot(w)))
    await expect(r.run()).rejects.toThrow('could not be measured')
  })

  it('tries the screenshot again after a missing frame, and gives up after three attempts', async () => {
    let attempts = 0
    const flaky = await renderWith((w) => {
      pageHeight(w, 800)
      screenshot(w, (m) => {
        if (m !== 'Page.captureScreenshot') return {}
        if (++attempts < 3) throw new Error('no frame')
        return { data: Buffer.from('ok').toString('base64') }
      })
    })
    expect((await flaky.run()).png.toString()).toBe('ok')
    expect(attempts).toBe(3)

    let tries = 0
    const broken = await renderWith((w) => (pageHeight(w, 800), screenshot(w, (m) => {
      if (m === 'Page.captureScreenshot') {
        tries++
        throw new Error('no frame')
      }
      return {}
    })))
    await expect(broken.run()).rejects.toThrow('no frame')
    expect(tries).toBe(3)
  })

  it('does not let the hidden page navigate or open windows', async () => {
    const r = await renderWith((w) => (pageHeight(w, 400), screenshot(w)))
    await r.run()
    const wc = r.window().webContents
    expect(wc.setWindowOpenHandler.mock.calls[0][0]()).toEqual({ action: 'deny' })
    const [event, handler] = wc.on.mock.calls[0]
    expect(event).toBe('will-navigate')
    const prevent = { preventDefault: vi.fn() }
    handler(prevent)
    expect(prevent.preventDefault).toHaveBeenCalled()
  })
})
void makeSender
