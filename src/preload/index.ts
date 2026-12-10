import { contextBridge, ipcRenderer, webUtils, type IpcRendererEvent } from 'electron'
import type { ImportEvent } from '../shared/import'
import type { SightlineApi } from '../shared/types'
import type { UpdateState } from '../shared/updateState'

/**
 * A typed subscription to a main-to-window event, the one pattern every such event follows (`onImportProgress`,
 * `onUpdateState`): the listener gets the payload only, never the IpcRendererEvent, and the returned function unsubscribes.
 */
const subscribe =
  <T>(channel: string) =>
  (listener: (payload: T) => void): (() => void) => {
    const handler = (_e: IpcRendererEvent, payload: T): void => listener(payload)
    ipcRenderer.on(channel, handler)
    return () => void ipcRenderer.removeListener(channel, handler)
  }

const api: SightlineApi = {
  openDialog: () => ipcRenderer.invoke('open-dialog'),
  launchPaths: () => ipcRenderer.invoke('launch-paths'),
  openPaths: (paths) => ipcRenderer.invoke('open-paths', paths),
  openSheets: (path, choices) => ipcRenderer.invoke('open-sheets', path, choices),
  openUrl: (url) => ipcRenderer.invoke('open-url', url),
  dbTables: (connection, password) => ipcRenderer.invoke('db-tables', connection, password),
  dbOpen: (connection, tables) => ipcRenderer.invoke('db-open', connection, tables),
  dbSession: (connection) => ipcRenderer.invoke('db-session', connection),
  dbPickFile: () => ipcRenderer.invoke('db-pick-file'),
  pathForFile: (file) => webUtils.getPathForFile(file),
  profile: (id) => ipcRenderer.invoke('profile', id),
  chart: (spec, channel) => ipcRenderer.invoke('chart', spec, channel),
  cancelQueries: (channel) => ipcRenderer.send('cancel-queries', channel),
  distinctValues: (id, field, limit) => ipcRenderer.invoke('distinct-values', id, field, limit),
  insights: (id) => ipcRenderer.invoke('insights', id),
  drivers: (spec, channel) => ipcRenderer.invoke('drivers', spec, channel),
  preview: (id, limit) => ipcRenderer.invoke('preview', id, limit),
  dataPage: (req) => ipcRenderer.invoke('data-page', req),
  exportPdf: (name) => ipcRenderer.invoke('export-pdf', name),
  exportDashboard: (format, name) => ipcRenderer.invoke('export-dashboard', format, name),
  closeDataset: (id) => ipcRenderer.invoke('close-dataset', id),
  workspaceOpen: (file) => ipcRenderer.invoke('workspace-open', file),
  workspaceStartup: () => ipcRenderer.invoke('workspace-startup'),
  workspaceSave: (ws, file, saveAs) => ipcRenderer.invoke('workspace-save', ws, file, saveAs),
  sessionSave: (ws, file) => ipcRenderer.invoke('session-save', ws, file),
  locateFile: (name) => ipcRenderer.invoke('locate-file', name),
  checkCalculatedField: (id, field, editing) => ipcRenderer.invoke('check-calc', id, field, editing),
  setCalculatedFields: (id, fields) => ipcRenderer.invoke('set-calcs', id, fields),
  previewCleaning: (id, draft, channel) => ipcRenderer.invoke('cleaning-preview', id, draft, channel),
  setCleaningSteps: (id, steps, mode) => ipcRenderer.invoke('set-cleaning', id, steps, mode),
  joinPreview: (def) => ipcRenderer.invoke('join-preview', def),
  createJoin: (def) => ipcRenderer.invoke('create-join', def),
  runSql: (query) => ipcRenderer.invoke('sql-run', query),
  saveSql: (query, name) => ipcRenderer.invoke('sql-save', query, name),
  exportSql: (query, format, name) => ipcRenderer.invoke('export-sql', query, format, name),
  exportTable: (table, format, name) => ipcRenderer.invoke('export-table', table, format, name),
  exportDataset: (id, filters, format, name) => ipcRenderer.invoke('export-dataset', id, filters, format, name),
  updateState: () => ipcRenderer.invoke('update-state'),
  onUpdateState: subscribe<UpdateState>('update-state'),
  installUpdate: () => ipcRenderer.invoke('update-install'),
  openReleasePage: () => ipcRenderer.invoke('update-open-release'),
  onImportProgress: subscribe<ImportEvent>('import-progress'),
  cancelImport: (op) => ipcRenderer.send('cancel-import', op),
  refreshDataset: (id) => ipcRenderer.invoke('refresh-dataset', id)
}

contextBridge.exposeInMainWorld('sightline', api)

