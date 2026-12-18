// The main process entry: the window it opens (REQ-APP-001, REQ-APP-012, REQ-NFR-001) and the IPC handlers it registers.
// Electron and the modules behind the handlers are replaced, so no window opens and no DuckDB starts.
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => {
  type Fn = (...args: any[]) => any // eslint-disable-line @typescript-eslint/no-explicit-any
  return {
    windows: [] as any[], // eslint-disable-line @typescript-eslint/no-explicit-any
    handlers: new Map<string, Fn>(),
    listeners: new Map<string, Fn>(),
    appEvents: new Map<string, Fn>(),
    openExternal: vi.fn(),
    quit: vi.fn(),
    showOpenDialog: vi.fn(),
    showSaveDialog: vi.fn(),
    fromWebContents: vi.fn(),
    isPackaged: false,
    op: null as any, // eslint-disable-line @typescript-eslint/no-explicit-any
    cancellable: vi.fn((_key: string, fn: Fn) => fn()),
    cancelChannel: vi.fn(),
    registered: [] as string[],
    startAutoUpdate: vi.fn(),
    writeFile: vi.fn(),
    withPaper: vi.fn((_prepare: Fn, run: Fn) => run())
  }
})

vi.mock('electron', () => {
  class BrowserWindow {
    opts: Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any
    openHandler: ((d: { url: string }) => { action: string }) | null = null
    webEvents = new Map<string, (...a: any[]) => void>() // eslint-disable-line @typescript-eslint/no-explicit-any
    loadURL = vi.fn()
    loadFile = vi.fn()
    webContents = {
      setWindowOpenHandler: (fn: (d: { url: string }) => { action: string }) => void (this.openHandler = fn),
      on: (event: string, fn: (...a: any[]) => void) => void this.webEvents.set(event, fn), // eslint-disable-line @typescript-eslint/no-explicit-any
      getURL: () => 'file:///app/index.html',
      executeJavaScript: vi.fn().mockResolvedValue(undefined),
      printToPDF: vi.fn().mockResolvedValue(Buffer.from('%PDF'))
    }
    constructor(opts: Record<string, any>) { // eslint-disable-line @typescript-eslint/no-explicit-any
      this.opts = opts
      h.windows.push(this)
    }
    static getAllWindows = (): unknown[] => h.windows
    static fromWebContents = (...a: unknown[]): unknown => h.fromWebContents(...a)
  }
  return {
    app: {
      get isPackaged() {
        return h.isPackaged
      },
      whenReady: () => Promise.resolve(),
      on: (event: string, fn: () => void) => void h.appEvents.set(event, fn),
      quit: () => h.quit()
    },
    BrowserWindow,
    dialog: { showOpenDialog: (...a: unknown[]) => h.showOpenDialog(...a), showSaveDialog: (...a: unknown[]) => h.showSaveDialog(...a) },
    ipcMain: {
      handle: (channel: string, fn: (...a: unknown[]) => unknown) => void h.handlers.set(channel, fn),
      on: (channel: string, fn: (...a: unknown[]) => unknown) => void h.listeners.set(channel, fn)
    },
    shell: { openExternal: (...a: unknown[]) => h.openExternal(...a) }
  }
})

vi.mock('node:fs/promises', async (orig) => ({ ...(await orig<typeof import('node:fs/promises')>()), writeFile: (...a: unknown[]) => h.writeFile(...a) }))

const db = vi.hoisted(() => ({
  profile: vi.fn(),
  chart: vi.fn(),
  distinctValues: vi.fn(),
  drivers: vi.fn(),
  preview: vi.fn(),
  dataPage: vi.fn(),
  closeDataset: vi.fn()
}))
vi.mock('./db', () => ({ ...db, cancellable: (key: string, fn: () => unknown) => h.cancellable(key, fn) }))
const excel = vi.hoisted(() => ({ listSheets: vi.fn(), needsSheetChoice: vi.fn(), releaseWorkbook: vi.fn() }))
vi.mock('./excel', () => excel)
vi.mock('./calcFields', () => ({ checkCalculatedField: vi.fn(), setCalculatedFields: vi.fn() }))
vi.mock('./insights', () => ({ insights: vi.fn() }))
vi.mock('./cleaning', () => ({ previewCleaningStep: vi.fn(), setCleaningSteps: vi.fn() }))
vi.mock('./join', () => ({ joinPreview: vi.fn(), createJoin: vi.fn() }))
vi.mock('./sqlConsole', () => ({ runSql: vi.fn(), saveSql: vi.fn() }))
vi.mock('./exportDashboard', () => ({ withPaper: (prepare: () => unknown, run: () => unknown) => h.withPaper(prepare, run) }))
vi.mock('./queryChannels', () => ({ cancelChannel: (key: string) => h.cancelChannel(key) }))
vi.mock('./importIpc', () => ({ registerImportIpc: () => h.registered.push('import'), beginImport: () => h.op }))
vi.mock('./exportIpc', () => ({ registerExportIpc: () => h.registered.push('export') }))
vi.mock('./exportDashboardIpc', () => ({ registerDashboardExportIpc: () => h.registered.push('exportDashboard') }))
vi.mock('./refreshIpc', () => ({ registerRefreshIpc: () => h.registered.push('refresh') }))
vi.mock('./openUrlIpc', () => ({ registerOpenUrlIpc: () => h.registered.push('openUrl') }))
vi.mock('./databaseIpc', () => ({ registerDatabaseIpc: () => h.registered.push('database') }))
vi.mock('./workspaceIpc', () => ({ registerWorkspaceIpc: () => h.registered.push('workspace') }))
vi.mock('./updater', () => ({ registerUpdaterIpc: () => h.registered.push('updater'), startAutoUpdate: () => h.startAutoUpdate() }))

/** Loads the entry fresh (it registers everything when electron is ready) and lets that finish. */
async function boot(): Promise<void> {
  await import('./index')
  await new Promise((r) => setTimeout(r, 0))
}

const makeOp = (importFile = vi.fn()): { signal: AbortSignal; importFile: ReturnType<typeof vi.fn>; end: ReturnType<typeof vi.fn>; abort: () => void } => {
  const ctl = new AbortController()
  return { signal: ctl.signal, importFile, end: vi.fn(), abort: () => ctl.abort() }
}
const invoke = (channel: string, ...args: unknown[]): unknown => {
  const fn = h.handlers.get(channel)
  if (!fn) throw new Error(`no handler for ${channel}`)
  return fn({ sender: { id: 7 } }, ...args)
}

beforeEach(() => {
  vi.resetModules()
  h.windows.length = 0
  h.handlers.clear()
  h.listeners.clear()
  h.appEvents.clear()
  h.registered.length = 0
  h.isPackaged = false
  h.op = makeOp()
  vi.clearAllMocks()
  delete process.env['ELECTRON_RENDERER_URL']
})
afterEach(() => vi.restoreAllMocks())

describe('the window', () => {
  it('opens at 1440 x 900 with a 720 x 640 minimum and an auto-hiding menu bar (REQ-APP-001)', async () => {
    await boot()
    expect(h.windows).toHaveLength(1)
    const o = h.windows[0].opts
    expect([o.width, o.height]).toEqual([1440, 900])
    expect([o.minWidth, o.minHeight]).toEqual([720, 640])
    expect(o.autoHideMenuBar).toBe(true)
    expect(o.title).toBe('Sightline')
  })

  it('runs the page isolated from Node: context isolation, no node integration, sandbox (REQ-NFR-001)', async () => {
    await boot()
    const prefs = h.windows[0].opts.webPreferences
    expect(prefs).toMatchObject({ contextIsolation: true, nodeIntegration: false, sandbox: true })
    expect(String(prefs.preload).replace(/\\/g, '/')).toMatch(/preload\/index\.js$/)
  })

  it('loads the built page, or the dev server when electron-vite names one', async () => {
    await boot()
    expect(h.windows[0].loadFile).toHaveBeenCalledTimes(1)
    expect(h.windows[0].loadURL).not.toHaveBeenCalled()
    vi.resetModules()
    h.windows.length = 0
    process.env['ELECTRON_RENDERER_URL'] = 'http://localhost:5173'
    await boot()
    expect(h.windows[0].loadURL).toHaveBeenCalledWith('http://localhost:5173')
  })

  it('opens only http(s) links in the browser, and never in a new Sightline window (REQ-APP-012)', async () => {
    await boot()
    const win = h.windows[0]
    expect(win.openHandler({ url: 'https://example.com/docs' })).toEqual({ action: 'deny' })
    expect(win.openHandler({ url: 'http://example.com' })).toEqual({ action: 'deny' })
    expect(h.openExternal).toHaveBeenCalledTimes(2)
    for (const url of ['file:///C:/Windows/System32/calc.exe', 'javascript:alert(1)', 'ms-msdt:/id', 'custom://x']) {
      expect(win.openHandler({ url })).toEqual({ action: 'deny' })
    }
    expect(h.openExternal).toHaveBeenCalledTimes(2)
  })

  it('stops the window navigating away from the app page (REQ-APP-012)', async () => {
    await boot()
    const navigate = h.windows[0].webEvents.get('will-navigate')!
    const away = { preventDefault: vi.fn() }
    navigate(away, 'https://example.com')
    expect(away.preventDefault).toHaveBeenCalledTimes(1)
    const same = { preventDefault: vi.fn() }
    navigate(same, 'file:///app/index.html')
    expect(same.preventDefault).not.toHaveBeenCalled()
  })

  it('logs a renderer or helper process that goes away (REQ-NFR-014)', async () => {
    const err = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    await boot()
    h.windows[0].webEvents.get('render-process-gone')!({}, { reason: 'crashed', exitCode: 255 })
    h.appEvents.get('child-process-gone')!({}, { type: 'GPU', reason: 'launch-failed', exitCode: 1 })
    expect(err).toHaveBeenCalledWith('[sightline] renderer process gone:', 'crashed', 'exit code', 255)
    expect(err).toHaveBeenCalledWith('[sightline] child process gone:', 'GPU', 'launch-failed', 'exit code', 1)
    err.mockRestore()
  })

  it('registers every IPC group, starts auto-update, reopens a window on activate and quits when all close', async () => {
    await boot()
    expect(h.registered.sort()).toEqual(['database', 'export', 'exportDashboard', 'import', 'openUrl', 'refresh', 'updater', 'workspace'])
    expect(h.startAutoUpdate).toHaveBeenCalledTimes(1)
    h.appEvents.get('activate')!()
    expect(h.windows).toHaveLength(1) // a window is open: nothing new
    h.windows.length = 0
    h.appEvents.get('activate')!()
    expect(h.windows).toHaveLength(1)
    h.appEvents.get('window-all-closed')!()
    expect(h.quit).toHaveBeenCalledTimes(process.platform === 'darwin' ? 0 : 1)
  })
})

describe('IPC handlers', () => {
  it('registers a handler for every channel the preload bridge invokes', async () => {
    await boot()
    const channels = [
      'open-dialog', 'launch-paths', 'open-paths', 'open-sheets', 'profile', 'chart', 'distinct-values', 'insights', 'drivers', 'preview',
      'data-page', 'close-dataset', 'check-calc', 'set-calcs', 'cleaning-preview', 'set-cleaning', 'join-preview', 'create-join', 'sql-run',
      'sql-save', 'export-pdf'
    ]
    for (const c of channels) expect(h.handlers.has(c), c).toBe(true)
    expect(h.listeners.has('cancel-queries')).toBe(true)
  })

  it('open-dialog: a canceled dialog opens nothing; otherwise the chosen files are imported and the operation ends', async () => {
    await boot()
    h.fromWebContents.mockReturnValue({})
    h.showOpenDialog.mockResolvedValueOnce({ canceled: true, filePaths: [] })
    expect(await invoke('open-dialog')).toEqual({ datasets: [], errors: [] })
    expect(h.op.end).not.toHaveBeenCalled()

    h.op.importFile.mockImplementation(async (p: string) => ({ id: p }))
    h.showOpenDialog.mockResolvedValueOnce({ canceled: false, filePaths: ['C:\\a.csv', 'C:\\b.csv'] })
    const res = (await invoke('open-dialog')) as { datasets: unknown[] }
    expect(res.datasets).toEqual([{ id: 'C:\\a.csv' }, { id: 'C:\\b.csv' }])
    expect(h.op.end).toHaveBeenCalledTimes(1)
    const [, opts] = h.showOpenDialog.mock.calls[0]
    expect(opts.properties).toEqual(['openFile', 'multiSelections'])
    expect(opts.filters[0].extensions).toEqual(expect.arrayContaining(['csv', 'tsv', 'parquet', 'xlsx', 'jsonl']))
  })

  it('open-dialog fails when the event has no window', async () => {
    await boot()
    h.fromWebContents.mockReturnValue(null)
    await expect(invoke('open-dialog')).rejects.toThrow('No window')
  })

  it('open-paths: one bad file is reported by name and the others still load', async () => {
    await boot()
    h.op.importFile.mockImplementation(async (p: string) => {
      if (p.endsWith('bad.csv')) throw new Error('Not a table')
      return { id: p }
    })
    const res = (await invoke('open-paths', ['C:\\dir\\ok.csv', 'C:\\dir\\bad.csv', '/tmp/ok2.csv'])) as { datasets: unknown[]; errors: string[] }
    expect(res.datasets).toHaveLength(2)
    expect(res.errors).toEqual(['bad.csv: Not a table'])
    expect(h.op.end).toHaveBeenCalledTimes(1)
  })

  it('open-paths: a canceled import keeps what loaded before it and says it was canceled', async () => {
    await boot()
    h.op.importFile.mockImplementationOnce(async (p: string) => ({ id: p })).mockImplementationOnce(async () => {
      h.op.abort()
      const e = new Error('Import canceled')
      e.name = 'ImportCanceledError'
      throw e
    })
    const res = (await invoke('open-paths', ['a.csv', 'b.csv', 'c.csv'])) as { datasets: unknown[]; errors: string[]; canceled?: boolean }
    expect(res.datasets).toEqual([{ id: 'a.csv' }])
    expect(res.errors).toEqual([])
    expect(res.canceled).toBe(true)
    expect(h.op.importFile).toHaveBeenCalledTimes(2)
  })

  it('open-paths: a workbook with several sheets of data is handed back to choose from; a plain one is imported', async () => {
    await boot()
    const book = { path: 'C:\\x\\multi.xlsx', sheets: [{ name: 'A' }, { name: 'B' }] }
    excel.listSheets.mockResolvedValueOnce(book).mockResolvedValueOnce({ path: 'C:\\x\\one.XLSX', sheets: [{ name: 'A' }] })
    excel.needsSheetChoice.mockReturnValueOnce(true).mockReturnValueOnce(false)
    h.op.importFile.mockImplementation(async (p: string) => ({ id: p }))
    const res = (await invoke('open-paths', ['C:\\x\\multi.xlsx', 'C:\\x\\one.XLSX'])) as { datasets: unknown[]; workbooks?: unknown[] }
    expect(res.workbooks).toEqual([book])
    expect(res.datasets).toEqual([{ id: 'C:\\x\\one.XLSX' }])
    expect(excel.releaseWorkbook).toHaveBeenCalledTimes(1)
  })

  it('open-sheets: imports each chosen sheet labelled "file / sheet", reports a failing sheet and releases the workbook', async () => {
    await boot()
    h.op.importFile.mockImplementation(async (p: string, choice: { name: string }, opts: { label: string }) => {
      if (choice.name === 'Broken') throw new Error('Bad header')
      return { id: opts.label }
    })
    const res = (await invoke('open-sheets', join('x', 'book.xlsx'), [{ name: 'Sales' }, { name: 'Broken' }])) as { datasets: unknown[]; errors: string[] }
    expect(res.datasets).toEqual([{ id: 'book.xlsx / Sales' }])
    expect(res.errors).toEqual(['book.xlsx / Broken: Bad header'])
    expect(excel.releaseWorkbook).toHaveBeenCalledTimes(1)
    expect(h.op.end).toHaveBeenCalledTimes(1)
  })

  it('launch-paths: keeps only existing data files from the command line, skipping flags', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'sightline-launch-'))
    const csv = join(dir, 'data.CSV')
    const txt = join(dir, 'notes.md')
    writeFileSync(csv, 'a\n1\n')
    writeFileSync(txt, 'x')
    const argv = process.argv
    try {
      process.argv = ['electron', 'main.js', '--inspect', csv, txt, join(dir, 'missing.csv')]
      await boot()
      expect(await invoke('launch-paths')).toEqual([csv])
      // A packaged app has no script argument, so the first argument is already a file.
      h.isPackaged = true
      process.argv = ['Sightline.exe', csv]
      expect(await invoke('launch-paths')).toEqual([csv])
    } finally {
      process.argv = argv
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('chart and drivers: a named channel replaces the running request of that window; without one it just runs', async () => {
    await boot()
    db.chart.mockResolvedValue('rows')
    expect(await invoke('chart', { datasetId: 'a' }, 'chart')).toBe('rows')
    expect(h.cancellable).toHaveBeenLastCalledWith('7:chart', expect.any(Function))
    h.cancellable.mockClear()
    expect(await invoke('chart', { datasetId: 'a' })).toBe('rows')
    expect(await invoke('chart', { datasetId: 'a' }, '')).toBe('rows')
    expect(h.cancellable).not.toHaveBeenCalled()
    db.drivers.mockResolvedValue([])
    await invoke('drivers', { datasetId: 'a' }, 'drivers')
    expect(h.cancellable).toHaveBeenLastCalledWith('7:drivers', expect.any(Function))
  })

  it('cancel-queries: stops the named channel of the sender only, ignoring anything that is not a name', async () => {
    await boot()
    const cancel = h.listeners.get('cancel-queries')!
    cancel({ sender: { id: 7 } }, 'chart')
    expect(h.cancelChannel).toHaveBeenCalledWith('7:chart')
    cancel({ sender: { id: 7 } }, 42)
    cancel({ sender: { id: 7 } }, undefined)
    expect(h.cancelChannel).toHaveBeenCalledTimes(1)
  })

  it('sql-run: runs on the window\'s "sql" channel so a newer query replaces the older one', async () => {
    await boot()
    await invoke('sql-run', 'select 1')
    expect(h.cancellable).toHaveBeenCalledWith('7:sql', expect.any(Function))
  })

  it('export-pdf: nothing is written when the save dialog is canceled', async () => {
    await boot()
    h.fromWebContents.mockReturnValue(h.windows[0])
    h.showSaveDialog.mockResolvedValueOnce({ canceled: true })
    expect(await invoke('export-pdf', 'dash.pdf')).toBeNull()
    expect(h.writeFile).not.toHaveBeenCalled()
    h.showSaveDialog.mockResolvedValueOnce({ canceled: false, filePath: undefined })
    expect(await invoke('export-pdf', 'dash.pdf')).toBeNull()
  })

  it('export-pdf: prints A4 landscape with the dashboard prepared for paper, and writes the file', async () => {
    await boot()
    const win = h.windows[0]
    h.fromWebContents.mockReturnValue(win)
    h.showSaveDialog.mockResolvedValueOnce({ canceled: false, filePath: 'C:\\out\\dash.pdf' })
    expect(await invoke('export-pdf', 'dash.pdf')).toBe('C:\\out\\dash.pdf')
    expect(win.webContents.printToPDF).toHaveBeenCalledWith(expect.objectContaining({ pageSize: 'A4', landscape: true, printBackground: true }))
    expect(h.writeFile).toHaveBeenCalledWith('C:\\out\\dash.pdf', expect.anything())
    const [prepare] = h.withPaper.mock.calls[0]
    await prepare(true)
    expect(win.webContents.executeJavaScript).toHaveBeenCalledWith('window.__sightlinePrepare ? window.__sightlinePrepare(true) : undefined')
  })

  it('passes the simple data handlers straight to the database layer', async () => {
    await boot()
    db.profile.mockResolvedValue('p')
    expect(await invoke('profile', 'a')).toBe('p')
    await invoke('distinct-values', 'a', 'region', 50)
    expect(db.distinctValues).toHaveBeenCalledWith('a', 'region', 50)
    await invoke('preview', 'a', 20)
    expect(db.preview).toHaveBeenCalledWith('a', 20)
    await invoke('close-dataset', 'a')
    expect(db.closeDataset).toHaveBeenCalledWith('a')
    await invoke('data-page', { id: 'a' })
    expect(db.dataPage).toHaveBeenCalledWith({ id: 'a' })
  })
})
