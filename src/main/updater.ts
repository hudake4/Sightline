// Auto-update (issue #52): wires electron-updater to the app. Decisions live in shared/updateState.ts and the flow in
// updateController.ts; this file only touches Electron (windows, IPC, the browser, the log file).
import { app, BrowserWindow, ipcMain, shell } from 'electron'
import { autoUpdater } from 'electron-updater'
import { appendFileSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { isReleasePage, updateMode, type UpdateState } from '../shared/updateState.ts'
import { UpdateController, type UpdaterLike } from './updateController.ts'

/** Waits a little after launch so the check never competes with the window and the session restoring. */
const FIRST_CHECK_DELAY_MS = 8000
const MAX_LOG_BYTES = 200_000

let controller: UpdateController | null = null

/** Errors and state changes go here (userData/updater.log), never to a dialog. Trimmed when it grows. */
function log(line: string): void {
  try {
    const file = join(app.getPath('userData'), 'updater.log')
    try {
      if (statSync(file).size > MAX_LOG_BYTES) writeFileSync(file, '')
    } catch {
      // No log yet.
    }
    appendFileSync(file, `${new Date().toISOString()} ${line.replace(/\s+$/, '')}\n`)
  } catch {
    // Logging is best effort.
  }
}

function broadcast(state: UpdateState): void {
  for (const win of BrowserWindow.getAllWindows()) {
    if (!win.isDestroyed()) win.webContents.send('update-state', state)
  }
}

export function registerUpdaterIpc(): void {
  // The renderer asks for the current state when it mounts (the event may have fired before it subscribed).
  ipcMain.handle('update-state', (): UpdateState => controller?.state ?? { status: 'idle' })
  ipcMain.handle('update-install', (): boolean => controller?.install() ?? false)
  ipcMain.handle('update-open-release', async (): Promise<boolean> => {
    // The URL is built here from the version the check found; the renderer cannot choose where the browser goes.
    const url = controller?.releaseUrl
    if (!url || !isReleasePage(url)) return false
    await shell.openExternal(url)
    return true
  })
}

/** Starts the one check of this launch. Does nothing in development, on other platforms, or if anything goes wrong. */
export function startAutoUpdate(): void {
  const mode = updateMode({ isPackaged: app.isPackaged, platform: process.platform, env: process.env })
  if (mode === 'off') return
  setTimeout(() => {
    void (async () => {
      try {
        autoUpdater.logger = { info: (m) => log(`updater: ${String(m)}`), warn: (m) => log(`updater warn: ${String(m)}`), error: (m) => log(`updater error: ${String(m)}`) }
        controller = new UpdateController(autoUpdater as unknown as UpdaterLike, { mode, emit: broadcast, log })
        await controller.start()
      } catch (e) {
        log(`updater failed to start: ${e instanceof Error ? e.stack || e.message : String(e)}`)
      }
    })()
  }, FIRST_CHECK_DELAY_MS)
}
