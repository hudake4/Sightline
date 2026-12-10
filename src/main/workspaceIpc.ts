import { app, BrowserWindow, dialog, ipcMain } from 'electron'
import { existsSync } from 'node:fs'
import { basename, extname, join } from 'node:path'
import { beginImport } from './importIpc'
import { openUrlDataset } from './openUrl'
import { openDatabaseTable } from './openDatabase'
import { urlPolicy } from './openUrlIpc'
import { loadEntries, loadWorkspaceFile, saveSessionFile, saveWorkspaceFile } from './workspaceFile'
import {
  isFileSource,
  isUrlSource,
  validateWorkspace,
  WORKSPACE_EXT,
  type OpenedWorkspace,
  type WorkspaceOpenResult,
  type WorkspaceSaveResult
} from '../shared/workspace'

const WORKSPACE_FILTERS = [{ name: 'Sightline workspace', extensions: [WORKSPACE_EXT] }]
const LOCATE_FILTERS = [
  { name: 'Data files', extensions: ['csv', 'tsv', 'txt', 'xlsx', 'xlsm', 'parquet', 'json', 'jsonl', 'ndjson'] },
  { name: 'All files', extensions: ['*'] }
]

/** The last session is autosaved here. SIGHTLINE_SESSION_DIR lets tests and screenshots use a scratch location. */
function sessionFile(): string {
  return join(process.env['SIGHTLINE_SESSION_DIR'] ?? app.getPath('userData'), `last-session.${WORKSPACE_EXT}`)
}

function windowFor(sender: Electron.WebContents): BrowserWindow | undefined {
  return BrowserWindow.fromWebContents(sender) ?? undefined
}

const message = (e: unknown): string => (e instanceof Error ? e.message : String(e))

async function openWorkspace(file: string, sender: Electron.WebContents, restored = false): Promise<OpenedWorkspace> {
  const { workspace, warnings, found } = await loadWorkspaceFile(file)
  let linked: string | null = restored ? null : file
  if (restored) {
    // An autosaved session remembers which workspace file it came from, so Save keeps writing to it.
    const session = workspace['session'] as { file?: unknown } | undefined
    if (typeof session?.file === 'string' && existsSync(session.file)) linked = session.file
    delete workspace['session']
  }
  // Loading the files is an import operation: progress goes to the window, Cancel skips the files not loaded yet.
  // A web address is downloaded again each time (Open from URL, #49), under the same operation.
  // A table of a database (#64) is read again too, when this session knows the password; otherwise it waits under "Not loaded".
  const op = beginImport(sender, workspace.datasets.filter((d) => isFileSource(d.source) || isUrlSource(d.source) || d.source.kind === 'db').length)
  try {
    const entries = await loadEntries(
      workspace,
      found,
      (path, sheet) => op.importFile(path, sheet),
      (url) => openUrlDataset(url, { ...urlPolicy(), run: op }),
      (origin) => openDatabaseTable(origin.connection, origin.table, { run: op })
    )
    return { file: linked, restored, workspace, entries, warnings }
  } finally {
    op.end()
  }
}

/** The .sightline file passed on the command line (double-click / "Open with"), if any. */
function launchWorkspace(): string | null {
  const arg = process.argv
    .slice(app.isPackaged ? 1 : 2)
    .find((a) => !a.startsWith('-') && extname(a).toLowerCase() === `.${WORKSPACE_EXT}` && existsSync(a))
  return arg ?? null
}

export function registerWorkspaceIpc(): void {
  ipcMain.handle('workspace-open', async (event, file?: string): Promise<WorkspaceOpenResult> => {
    try {
      let target = file
      if (!target) {
        const res = await dialog.showOpenDialog(windowFor(event.sender)!, { title: 'Open workspace', properties: ['openFile'], filters: WORKSPACE_FILTERS })
        if (res.canceled || res.filePaths.length === 0) return { opened: null }
        target = res.filePaths[0]
      }
      return { opened: await openWorkspace(target, event.sender) }
    } catch (e) {
      return { opened: null, error: `Could not open the workspace: ${message(e)}` }
    }
  })

  // Called once at launch when no data file was passed: a workspace argument wins, otherwise the last session returns.
  ipcMain.handle('workspace-startup', async (event): Promise<WorkspaceOpenResult> => {
    const launch = launchWorkspace()
    try {
      if (launch) return { opened: await openWorkspace(launch, event.sender) }
      if (existsSync(sessionFile())) return { opened: await openWorkspace(sessionFile(), event.sender, true) }
    } catch (e) {
      // A damaged autosave must never keep the app from starting.
      if (launch) return { opened: null, error: `Could not open the workspace: ${message(e)}` }
      console.warn('Could not restore the last session:', message(e))
    }
    return { opened: null }
  })

  ipcMain.handle('workspace-save', async (event, raw: unknown, file: string | null, saveAs: boolean): Promise<WorkspaceSaveResult> => {
    try {
      const { workspace } = validateWorkspace(raw)
      let target = file
      if (!target || saveAs) {
        const res = await dialog.showSaveDialog(windowFor(event.sender)!, {
          title: saveAs ? 'Save workspace as' : 'Save workspace',
          defaultPath: file ?? `Workspace.${WORKSPACE_EXT}`,
          filters: WORKSPACE_FILTERS
        })
        if (res.canceled || !res.filePath) return { file: null }
        target = extname(res.filePath) ? res.filePath : `${res.filePath}.${WORKSPACE_EXT}`
      }
      await saveWorkspaceFile(workspace, target)
      return { file: target }
    } catch (e) {
      return { file: null, error: `Could not save the workspace: ${message(e)}` }
    }
  })

  ipcMain.handle('session-save', async (_e, raw: unknown, file: string | null): Promise<void> => {
    const { workspace } = validateWorkspace(raw)
    await saveSessionFile({ ...workspace, session: { file } }, sessionFile())
  })

  ipcMain.handle('locate-file', async (event, name: string): Promise<string | null> => {
    const res = await dialog.showOpenDialog(windowFor(event.sender)!, { title: `Locate ${basename(name)}`, properties: ['openFile'], filters: LOCATE_FILTERS })
    return res.canceled || res.filePaths.length === 0 ? null : res.filePaths[0]
  })
}
