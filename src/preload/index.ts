import { contextBridge, ipcRenderer, webUtils } from 'electron'
import type { SightlineApi } from '../shared/types'

const api: SightlineApi = {
  openDialog: () => ipcRenderer.invoke('open-dialog'),
  launchPaths: () => ipcRenderer.invoke('launch-paths'),
  openPaths: (paths) => ipcRenderer.invoke('open-paths', paths),
  openSheets: (path, choices) => ipcRenderer.invoke('open-sheets', path, choices),
  pathForFile: (file) => webUtils.getPathForFile(file),
  profile: (id) => ipcRenderer.invoke('profile', id),
  chart: (spec) => ipcRenderer.invoke('chart', spec),
  distinctValues: (id, field, limit) => ipcRenderer.invoke('distinct-values', id, field, limit),
  insights: (id) => ipcRenderer.invoke('insights', id),
  drivers: (spec) => ipcRenderer.invoke('drivers', spec),
  preview: (id, limit) => ipcRenderer.invoke('preview', id, limit),
  exportPdf: (name) => ipcRenderer.invoke('export-pdf', name),
  closeDataset: (id) => ipcRenderer.invoke('close-dataset', id)
}

contextBridge.exposeInMainWorld('sightline', api)

