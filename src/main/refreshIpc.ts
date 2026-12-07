import { ipcMain } from 'electron'
import type { RefreshResult } from '../shared/types'
import { beginImport } from './importIpc'
import { urlPolicy } from './openUrlIpc'
import { refreshDataset } from './refresh'

// `refresh-dataset`: one Refresh is one import operation, so the window shows the same progress panel with Cancel as for
// Open data (importIpc.ts). The dataset must be named by an id the window got from us; anything else answers with an error.
export function registerRefreshIpc(): void {
  ipcMain.handle('refresh-dataset', async (event, id: unknown): Promise<RefreshResult> => {
    if (typeof id !== 'string') return { ok: false, canceled: false, error: 'Unknown dataset' }
    const op = beginImport(event.sender, 1)
    try {
      return await refreshDataset(id, (path, sheet, options) => op.importFile(path, sheet, options), { ...urlPolicy(), run: op })
    } finally {
      op.end()
    }
  })
}
