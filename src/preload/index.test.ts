// The preload bridge: what the page may call (`window.sightline`) and which main-process channel each call reaches.
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({
  exposed: new Map<string, Record<string, (...a: unknown[]) => unknown>>(),
  invoke: vi.fn(),
  send: vi.fn(),
  on: vi.fn(),
  removeListener: vi.fn(),
  getPathForFile: vi.fn()
}))

vi.mock('electron', () => ({
  contextBridge: { exposeInMainWorld: (name: string, api: Record<string, (...a: unknown[]) => unknown>) => void h.exposed.set(name, api) },
  ipcRenderer: { invoke: h.invoke, send: h.send, on: h.on, removeListener: h.removeListener },
  webUtils: { getPathForFile: h.getPathForFile }
}))

async function load(): Promise<Record<string, (...a: unknown[]) => unknown>> {
  vi.resetModules()
  h.exposed.clear()
  await import('./index')
  return h.exposed.get('sightline')!
}

beforeEach(() => vi.clearAllMocks())

describe('the bridge', () => {
  it('is exposed to the page as window.sightline, and nothing else is', async () => {
    await load()
    expect([...h.exposed.keys()]).toEqual(['sightline'])
  })

  // [method, args, channel, how it reaches the main process]
  const calls: [string, unknown[], string, 'invoke' | 'send'][] = [
    ['openDialog', [], 'open-dialog', 'invoke'],
    ['launchPaths', [], 'launch-paths', 'invoke'],
    ['openPaths', [['a.csv']], 'open-paths', 'invoke'],
    ['openSheets', ['b.xlsx', [{ name: 'S' }]], 'open-sheets', 'invoke'],
    ['openUrl', ['https://example.com/a.csv'], 'open-url', 'invoke'],
    ['dbTables', [{ engine: 'sqlite', path: 'x.db' }, 'pw'], 'db-tables', 'invoke'],
    ['dbOpen', [{ engine: 'sqlite', path: 'x.db' }, [{ table: 't' }]], 'db-open', 'invoke'],
    ['dbSession', [{ engine: 'sqlite', path: 'x.db' }], 'db-session', 'invoke'],
    ['dbPickFile', [], 'db-pick-file', 'invoke'],
    ['profile', ['ds1'], 'profile', 'invoke'],
    ['chart', [{ datasetId: 'ds1' }, 'chart'], 'chart', 'invoke'],
    ['cancelQueries', ['chart'], 'cancel-queries', 'send'],
    ['distinctValues', ['ds1', 'region', 100], 'distinct-values', 'invoke'],
    ['insights', ['ds1'], 'insights', 'invoke'],
    ['drivers', [{ datasetId: 'ds1' }, 'drivers'], 'drivers', 'invoke'],
    ['preview', ['ds1', 10], 'preview', 'invoke'],
    ['dataPage', [{ id: 'ds1' }], 'data-page', 'invoke'],
    ['exportPdf', ['d.pdf'], 'export-pdf', 'invoke'],
    ['exportDashboard', ['pptx', 'd'], 'export-dashboard', 'invoke'],
    ['closeDataset', ['ds1'], 'close-dataset', 'invoke'],
    ['workspaceOpen', ['w.sightline'], 'workspace-open', 'invoke'],
    ['workspaceStartup', [], 'workspace-startup', 'invoke'],
    ['workspaceSave', [{}, 'w.sightline', true], 'workspace-save', 'invoke'],
    ['sessionSave', [{}, 'w.sightline'], 'session-save', 'invoke'],
    ['locateFile', ['a.csv'], 'locate-file', 'invoke'],
    ['checkCalculatedField', ['ds1', { name: 'x' }, 'old'], 'check-calc', 'invoke'],
    ['setCalculatedFields', ['ds1', []], 'set-calcs', 'invoke'],
    ['previewCleaning', ['ds1', { kind: 'trim' }, 'clean'], 'cleaning-preview', 'invoke'],
    ['setCleaningSteps', ['ds1', [], 'view'], 'set-cleaning', 'invoke'],
    ['joinPreview', [{ type: 'left' }], 'join-preview', 'invoke'],
    ['createJoin', [{ type: 'left' }], 'create-join', 'invoke'],
    ['runSql', ['select 1'], 'sql-run', 'invoke'],
    ['saveSql', ['select 1', 'name'], 'sql-save', 'invoke'],
    ['exportSql', ['select 1', 'csv', 'n'], 'export-sql', 'invoke'],
    ['exportTable', [{}, 'csv', 'n'], 'export-table', 'invoke'],
    ['exportDataset', ['ds1', [], 'csv', 'n'], 'export-dataset', 'invoke'],
    ['updateState', [], 'update-state', 'invoke'],
    ['installUpdate', [], 'update-install', 'invoke'],
    ['openReleasePage', [], 'update-open-release', 'invoke'],
    ['cancelImport', ['op1'], 'cancel-import', 'send'],
    ['refreshDataset', ['ds1'], 'refresh-dataset', 'invoke']
  ]

  it.each(calls)('%s reaches the main process on "%s" with its arguments, unchanged', async (method, args, channel, how) => {
    const api = await load()
    h.invoke.mockResolvedValue('result')
    const out = await api[method](...args)
    expect(h[how]).toHaveBeenCalledWith(channel, ...args)
    if (how === 'invoke') expect(out).toBe('result')
  })

  it('exposes exactly the methods the type lists, plus nothing the page could use to reach Node', async () => {
    const api = await load()
    const names = Object.keys(api).sort()
    expect(names).toEqual(
      [...calls.map((c) => c[0]), 'pathForFile', 'onUpdateState', 'onImportProgress'].sort()
    )
    for (const forbidden of ['require', 'process', 'ipcRenderer', 'invoke', 'send']) expect(names).not.toContain(forbidden)
  })

  it('pathForFile asks Electron for the real path of a dropped file', async () => {
    const api = await load()
    h.getPathForFile.mockReturnValue('C:\\drop\\a.csv')
    const file = {} as File
    expect(api.pathForFile(file)).toBe('C:\\drop\\a.csv')
    expect(h.getPathForFile).toHaveBeenCalledWith(file)
  })
})

describe('subscriptions', () => {
  it.each([
    ['onImportProgress', 'import-progress'],
    ['onUpdateState', 'update-state']
  ])('%s hands the listener the payload only, and unsubscribes with the returned function', async (method, channel) => {
    const api = await load()
    const listener = vi.fn()
    const off = api[method](listener) as () => void
    expect(h.on).toHaveBeenCalledWith(channel, expect.any(Function))
    const handler = h.on.mock.calls[0][1] as (e: unknown, p: unknown) => void
    handler({ sender: 'internal' }, { n: 1 })
    expect(listener).toHaveBeenCalledWith({ n: 1 }) // never the IpcRendererEvent
    expect(listener.mock.calls[0]).toHaveLength(1)
    off()
    expect(h.removeListener).toHaveBeenCalledWith(channel, handler)
  })

  it('every subscription has its own handler, so removing one leaves the others', async () => {
    const api = await load()
    const a = api.onImportProgress(vi.fn()) as () => void
    api.onImportProgress(vi.fn())
    expect(h.on.mock.calls[0][1]).not.toBe(h.on.mock.calls[1][1])
    a()
    expect(h.removeListener).toHaveBeenCalledTimes(1)
    expect(h.removeListener.mock.calls[0][1]).toBe(h.on.mock.calls[0][1])
  })
})

describe('the contract with the main process', () => {
  const read = (dir: string): string =>
    readdirSync(dir)
      .filter((f) => /\.ts$/.test(f) && !/\.test\.ts$/.test(f))
      .map((f) => readFileSync(join(dir, f), 'utf8'))
      .join('\n')
  const main = read(join(__dirname, '../main'))
  const preload = readFileSync(join(__dirname, 'index.ts'), 'utf8')
  const handled = new Set([...main.matchAll(/ipcMain\.(?:handle|on)\(\s*'([^']+)'/g)].map((m) => m[1]))
  const sentByPreload = [...preload.matchAll(/ipcRenderer\.(?:invoke|send)\('([^']+)'/g)].map((m) => m[1])

  it('finds the channels (guards the regular expressions above)', () => {
    expect(sentByPreload.length).toBeGreaterThan(35)
    expect(handled.size).toBeGreaterThan(35)
  })

  it('every channel the page can call has a handler in the main process', () => {
    const missing = sentByPreload.filter((c) => !handled.has(c))
    expect(missing).toEqual([])
  })

  it('no two page calls share a channel name by accident', () => {
    expect(new Set(sentByPreload).size).toBe(sentByPreload.length)
  })
})
