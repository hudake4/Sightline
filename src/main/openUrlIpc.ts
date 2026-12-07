import { app, ipcMain } from 'electron'
import { beginImport } from './importIpc'
import { openUrlDataset, sweepStaleDownloads, UrlImportError } from './openUrl'
import { isImportCanceled } from '../shared/import'
import type { UrlPolicy } from '../shared/importUrl'
import type { OpenResult } from '../shared/types'

/**
 * The address rules of this process. Plain https only, except that a build run from source (never a packaged one) with
 * SIGHTLINE_TEST_ALLOW_LOOPBACK_HTTP=1 also accepts http:// and local hosts, so tests and screenshots can use a loopback
 * server. The window cannot change this: it only sends the address.
 */
export function urlPolicy(): UrlPolicy {
  return { allowLoopbackHttp: !app.isPackaged && process.env['SIGHTLINE_TEST_ALLOW_LOOPBACK_HTTP'] === '1' }
}

export function registerOpenUrlIpc(): void {
  void sweepStaleDownloads().catch(() => undefined)
  // One address per call. Progress and Cancel use the import operation (importIpc.ts): `open-url` shows up as a file being downloaded.
  ipcMain.handle('open-url', async (event, url: unknown): Promise<OpenResult> => {
    if (typeof url !== 'string') return { datasets: [], errors: ['Enter a web address, for example https://example.com/data.csv.'] }
    const op = beginImport(event.sender, 1)
    try {
      return { datasets: [await openUrlDataset(url, { ...urlPolicy(), run: op })], errors: [] }
    } catch (e) {
      if (isImportCanceled(e)) return { datasets: [], errors: [], canceled: true }
      return { datasets: [], errors: [e instanceof UrlImportError ? e.message : `Could not open the address: ${e instanceof Error ? e.message : String(e)}`] }
    } finally {
      op.end()
    }
  })
}
