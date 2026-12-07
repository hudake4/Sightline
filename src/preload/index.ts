import { contextBridge, ipcRenderer, webUtils } from 'electron'
import type { SightlineApi } from '../shared/types'

const api: SightlineApi = {
  openDialog: () => ipcRenderer.invoke('open-dialog'),
  launchPaths: () => ipcRenderer.invoke('launch-paths'),
  openPaths: (paths) => ipcRenderer.invoke('open-paths', paths),
  openSheets: (path, choices) => ipcRenderer.invoke('open-sheets', path, choices),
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
  joinPreview: (def) => ipcRenderer.invoke('join-preview', def),
  createJoin: (def) => ipcRenderer.invoke('create-join', def),
  exportTable: (table, format, name) => ipcRenderer.invoke('export-table', table, format, name),
  exportDataset: (id, filters, format, name) => ipcRenderer.invoke('export-dataset', id, filters, format, name)
}

contextBridge.exposeInMainWorld('sightline', api)

