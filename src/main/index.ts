import { app, BrowserWindow, dialog, ipcMain, shell, type IpcMainInvokeEvent } from 'electron'
import { existsSync } from 'node:fs'
import { writeFile } from 'node:fs/promises'
import { basename, join } from 'node:path'
import * as db from './db'
import * as excel from './excel'
import { checkCalculatedField, setCalculatedFields } from './calcFields'
import { insights } from './insights'
import { previewCleaningStep, setCleaningSteps } from './cleaning'
import * as joins from './join'
import { runSql, saveSql } from './sqlConsole'
import { registerExportIpc } from './exportIpc'
import { registerDashboardExportIpc } from './exportDashboardIpc'
import { withPaper } from './exportDashboard'
import { beginImport, registerImportIpc, type ImportOperation } from './importIpc'
import { registerRefreshIpc } from './refreshIpc'
import { registerOpenUrlIpc } from './openUrlIpc'
import { registerDatabaseIpc } from './databaseIpc'
import { registerWorkspaceIpc } from './workspaceIpc'
import { registerUpdaterIpc, startAutoUpdate } from './updater'
import { cancelChannel } from './queryChannels'
import type { CleaningMode, CleaningStep, CleaningStepDraft } from '../shared/cleaning'
import type { BreakdownSpec, CalcField, ChartSpec, JoinDef, OpenResult, SheetChoice } from '../shared/types'
import type { DataPageRequest } from '../shared/types'
import { isImportCanceled } from '../shared/import'

const FILE_FILTERS = [
  { name: 'Data files', extensions: ['csv', 'tsv', 'txt', 'xlsx', 'xlsm', 'parquet', 'json', 'jsonl', 'ndjson'] }
]

/** Imports `paths` through `op` (progress, cancel); a cancel ends the batch with what was loaded before it. */
async function openPaths(paths: string[], op: ImportOperation): Promise<OpenResult> {
  const result: OpenResult = { datasets: [], errors: [] }
  for (const p of paths) {
    if (op.signal.aborted) break
    try {
      if (/\.xls[xm]$/i.test(p)) {
        // Workbooks with several sheets of data are handed to the renderer to choose from; the rest import as before.
        const book = await excel.listSheets(p)
        if (excel.needsSheetChoice(book)) {
          ;(result.workbooks ??= []).push(book)
          continue
        }
        result.datasets.push(await op.importFile(p))
        excel.releaseWorkbook()
        continue
      }
      result.datasets.push(await op.importFile(p))
    } catch (e) {
      if (isImportCanceled(e)) break
      result.errors.push(`${p.split(/[\\/]/).pop()}: ${e instanceof Error ? e.message : String(e)}`)
    }
  }
  if (op.signal.aborted) result.canceled = true
  return result
}

async function openSheets(path: string, choices: SheetChoice[], op: ImportOperation): Promise<OpenResult> {
  const result: OpenResult = { datasets: [], errors: [] }
  for (const choice of choices) {
    if (op.signal.aborted) break
    try {
      result.datasets.push(await op.importFile(path, choice, { label: `${basename(path)} / ${choice.name}` }))
    } catch (e) {
      if (isImportCanceled(e)) break
      result.errors.push(`${path.split(/[\\/]/).pop()} / ${choice.name}: ${e instanceof Error ? e.message : String(e)}`)
    }
  }
  excel.releaseWorkbook()
  if (op.signal.aborted) result.canceled = true
  return result
}

/** Data files passed on the command line (e.g. "Open with Sightline"). */
function launchPaths(): string[] {
  const exts = FILE_FILTERS[0].extensions.map((e) => `.${e}`)
  return process.argv
    .slice(app.isPackaged ? 1 : 2)
    .filter((a) => !a.startsWith('-') && exts.some((e) => a.toLowerCase().endsWith(e)) && existsSync(a))
}

function windowFor(event: IpcMainInvokeEvent): BrowserWindow {
  const win = BrowserWindow.fromWebContents(event.sender)
  if (!win) throw new Error('No window')
  return win
}

function registerIpc(): void {
  registerWorkspaceIpc()
  registerExportIpc()
  registerDashboardExportIpc()
  registerUpdaterIpc()
  registerImportIpc()
  registerRefreshIpc()
  registerOpenUrlIpc()
  registerDatabaseIpc()
  // Each open action is one import operation: it reports progress to the window and can be cancelled (importIpc.ts).
  const imported = async <T>(e: IpcMainInvokeEvent, count: number, work: (op: ImportOperation) => Promise<T>): Promise<T> => {
    const op = beginImport(e.sender, count)
    try {
      return await work(op)
    } finally {
      op.end()
    }
  }
  ipcMain.handle('open-dialog', async (event) => {
    const res = await dialog.showOpenDialog(windowFor(event), { properties: ['openFile', 'multiSelections'], filters: FILE_FILTERS })
    return res.canceled ? { datasets: [], errors: [] } : imported(event, res.filePaths.length, (op) => openPaths(res.filePaths, op))
  })
  ipcMain.handle('launch-paths', () => launchPaths())
  ipcMain.handle('open-paths', (e, paths: string[]) => imported(e, paths.length, (op) => openPaths(paths, op)))
  ipcMain.handle('open-sheets', (e, path: string, choices: SheetChoice[]) => imported(e, choices.length, (op) => openSheets(path, choices, op)))
  ipcMain.handle('profile', (_e, id: string) => db.profile(id))
  // A request that names a channel replaces the one still running on it (see queryChannels.ts); without one it just runs.
  const onChannel = <T>(e: IpcMainInvokeEvent, channel: unknown, fn: () => Promise<T>): Promise<T> =>
    typeof channel === 'string' && channel ? db.cancellable(`${e.sender.id}:${channel}`, fn) : fn()
  ipcMain.on('cancel-queries', (e, channel: unknown) => {
    if (typeof channel === 'string') cancelChannel(`${e.sender.id}:${channel}`)
  })
  ipcMain.handle('chart', (e, spec: ChartSpec, channel?: string) => onChannel(e, channel, () => db.chart(spec)))
  ipcMain.handle('distinct-values', (_e, id: string, field: string, limit: number) => db.distinctValues(id, field, limit))
  ipcMain.handle('insights', (_e, id: string) => insights(id))
  ipcMain.handle('drivers', (e, spec: BreakdownSpec, channel?: string) => onChannel(e, channel, () => db.drivers(spec)))
  ipcMain.handle('preview', (_e, id: string, limit: number) => db.preview(id, limit))
  ipcMain.handle('data-page', (_e, req: DataPageRequest) => db.dataPage(req))
  ipcMain.handle('close-dataset', (_e, id: string) => db.closeDataset(id))
  ipcMain.handle('check-calc', (_e, id: string, field: CalcField, editing?: string) => checkCalculatedField(id, field, editing))
  ipcMain.handle('set-calcs', (_e, id: string, fields: CalcField[]) => setCalculatedFields(id, fields))
  ipcMain.handle('cleaning-preview', (e, id: string, draft: CleaningStepDraft, channel?: string) => onChannel(e, channel, () => previewCleaningStep(id, draft)))
  ipcMain.handle('set-cleaning', (_e, id: string, steps: CleaningStep[], mode?: CleaningMode) => setCleaningSteps(id, steps, mode))
  ipcMain.handle('join-preview', (_e, def: JoinDef) => joins.joinPreview(def))
  ipcMain.handle('create-join', (_e, def: JoinDef) => joins.createJoin(def))
  // The SQL console (#60). One query per window runs at a time: a newer one replaces it, and `cancelQueries('sql')` stops it.
  ipcMain.handle('sql-run', (e, query: unknown) => db.cancellable(`${e.sender.id}:sql`, () => runSql(query)))
  ipcMain.handle('sql-save', (_e, query: unknown, name: unknown) => saveSql(query, name))
  ipcMain.handle('export-pdf', async (event, defaultName: string) => {
    const win = windowFor(event)
    const res = await dialog.showSaveDialog(win, {
      defaultPath: defaultName,
      filters: [{ name: 'PDF', extensions: ['pdf'] }]
    })
    const target = res.filePath
    if (res.canceled || !target) return null
    // The dashboard re-renders itself for paper (page width, light theme, no animation) while we capture.
    const prepare = (on: boolean): Promise<unknown> => win.webContents.executeJavaScript(`window.__sightlinePrepare ? window.__sightlinePrepare(${on}) : undefined`)
    // withPaper puts the dashboard back in every case (a failed print, a failed write, a page that did not answer).
    await withPaper(prepare, async () => {
      const pdf = await win.webContents.printToPDF({ printBackground: true, pageSize: 'A4', landscape: true, preferCSSPageSize: true })
      await writeFile(target, pdf)
    })
    return target
  })
}

function createWindow(): void {
  const win = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 720, // narrower than 900px the sidebar is the icon rail and the dashboard has one card per row (styles.css)
    minHeight: 640,
    title: 'Sightline',
    backgroundColor: '#0d0d0d',
    autoHideMenuBar: true,
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
    }
  })
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:/.test(url)) void shell.openExternal(url)
    return { action: 'deny' }
  })
  // A crashed renderer or helper process used to leave no trace (#78); say which one went and why, with its exit code.
  win.webContents.on('render-process-gone', (_e, d) => console.error('[sightline] renderer process gone:', d.reason, 'exit code', d.exitCode))
  win.webContents.on('will-navigate', (e, url) => {
    if (url !== win.webContents.getURL()) e.preventDefault()
  })
  if (process.env['ELECTRON_RENDERER_URL']) void win.loadURL(process.env['ELECTRON_RENDERER_URL'])
  else void win.loadFile(join(__dirname, '../renderer/index.html'))
}

app.whenReady().then(() => {
  registerIpc()
  createWindow()
  startAutoUpdate()
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })
})

app.on('child-process-gone', (_e, d) => console.error('[sightline] child process gone:', d.type, d.reason, 'exit code', d.exitCode))

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})

