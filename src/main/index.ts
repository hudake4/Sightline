import { app, BrowserWindow, dialog, ipcMain, shell, type IpcMainInvokeEvent } from 'electron'
import { existsSync } from 'node:fs'
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import * as db from './db'
import * as excel from './excel'
import { checkCalculatedField, setCalculatedFields } from './calcFields'
import { insights } from './insights'
import * as joins from './join'
import { registerExportIpc } from './exportIpc'
import { registerDashboardExportIpc } from './exportDashboardIpc'
import { withPaper } from './exportDashboard'
import { registerWorkspaceIpc } from './workspaceIpc'
import { registerUpdaterIpc, startAutoUpdate } from './updater'
import { cancelChannel } from './queryChannels'
import type { BreakdownSpec, CalcField, ChartSpec, JoinDef, OpenResult, SheetChoice } from '../shared/types'
import type { DataPageRequest } from '../shared/types'

const FILE_FILTERS = [
  { name: 'Data files', extensions: ['csv', 'tsv', 'txt', 'xlsx', 'xlsm', 'parquet', 'json', 'jsonl', 'ndjson'] }
]

async function openPaths(paths: string[]): Promise<OpenResult> {
  const result: OpenResult = { datasets: [], errors: [] }
  for (const p of paths) {
    try {
      if (/\.xls[xm]$/i.test(p)) {
        // Workbooks with several sheets of data are handed to the renderer to choose from; the rest import as before.
        const book = await excel.listSheets(p)
        if (excel.needsSheetChoice(book)) {
          ;(result.workbooks ??= []).push(book)
          continue
        }
        result.datasets.push(await db.importFile(p))
        excel.releaseWorkbook()
        continue
      }
      result.datasets.push(await db.importFile(p))
    } catch (e) {
      result.errors.push(`${p.split(/[\\/]/).pop()}: ${e instanceof Error ? e.message : String(e)}`)
    }
  }
  return result
}

async function openSheets(path: string, choices: SheetChoice[]): Promise<OpenResult> {
  const result: OpenResult = { datasets: [], errors: [] }
  for (const choice of choices) {
    try {
      result.datasets.push(await db.importFile(path, choice))
    } catch (e) {
      result.errors.push(`${path.split(/[\\/]/).pop()} / ${choice.name}: ${e instanceof Error ? e.message : String(e)}`)
    }
  }
  excel.releaseWorkbook()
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
  ipcMain.handle('open-dialog', async (event) => {
    const res = await dialog.showOpenDialog(windowFor(event), { properties: ['openFile', 'multiSelections'], filters: FILE_FILTERS })
    return res.canceled ? { datasets: [], errors: [] } : openPaths(res.filePaths)
  })
  ipcMain.handle('launch-paths', () => launchPaths())
  ipcMain.handle('open-paths', (_e, paths: string[]) => openPaths(paths))
  ipcMain.handle('open-sheets', (_e, path: string, choices: SheetChoice[]) => openSheets(path, choices))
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
  ipcMain.handle('join-preview', (_e, def: JoinDef) => joins.joinPreview(def))
  ipcMain.handle('create-join', (_e, def: JoinDef) => joins.createJoin(def))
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
    minWidth: 1000,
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

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})

