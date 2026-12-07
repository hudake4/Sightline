import { BrowserWindow, dialog, ipcMain, type WebContents } from 'electron'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { FRAME_PX, PAPER_WIDTH_PX } from '../shared/dashboardSnapshot.ts'
import { exportDashboard, withPaper, type Deps } from './exportDashboard.ts'

/** The widest or tallest picture Chromium will render in one piece; a taller dashboard gets a lower scale. */
const MAX_SIDE_PX = 16384
const MAX_PIXELS = 100_000_000
const WANTED_SCALE = 2
const MIN_SCALE = 0.5
const SEND_TIMEOUT_MS = 15_000
const SHOT_ATTEMPTS = 3
/** Pages up to this tall can still be made into a picture (MAX_SIDE_PX / MIN_SCALE), so they are measured in a viewport this tall. */
const MEASURE_HEIGHT_PX = MAX_SIDE_PX / MIN_SCALE

/**
 * A PNG of the snapshot page: it is loaded in a hidden, script-free window as wide as the paper layout (plus its frame) and
 * photographed at 2x, whatever its height. Screenshotting the page rather than the app window means the picture is neither
 * limited to what fits on screen nor cluttered with the app around the dashboard.
 */
async function renderPng(html: string): Promise<{ png: Buffer; notes: string[] }> {
  const width = PAPER_WIDTH_PX + FRAME_PX * 2
  const dir = await mkdtemp(join(tmpdir(), 'sightline-dashboard-'))
  const win = new BrowserWindow({
    show: false,
    width,
    height: 800,
    useContentSize: true,
    webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false, backgroundThrottling: false, spellcheck: false }
  })
  const wc = win.webContents
  try {
    wc.setWindowOpenHandler(() => ({ action: 'deny' }))
    wc.on('will-navigate', (e) => e.preventDefault())
    const file = join(dir, 'dashboard.html')
    await writeFile(file, html)
    await win.loadFile(file)
    // Pictures are decoded before the screenshot, or a large one can still be blank in it.
    await wc.executeJavaScript('Promise.all([...document.images].map((i) => i.decode().catch(() => undefined))).then(() => true)')
    wc.debugger.attach('1.3')
    try {
      // A hidden window that never produces a frame would leave the export (and its menu) waiting for ever.
      const send = <T>(method: string, params?: object): Promise<T> =>
        Promise.race([
          wc.debugger.sendCommand(method, params) as Promise<T>,
          new Promise<never>((_, reject) => setTimeout(() => reject(new Error(`The picture could not be taken (${method} did not answer). Try again, or export as HTML or PDF.`)), SEND_TIMEOUT_MS))
        ])
      // Measured in a viewport taller than any picture we would make: a page taller than its window gets a scroll bar, which
      // takes 15px of the width and would wrap text differently from the final, full-height screenshot. (The page's own height
      // is the body's: the layout metrics and scrollHeight never report less than the viewport.)
      await send('Emulation.setDeviceMetricsOverride', { width, height: MEASURE_HEIGHT_PX, deviceScaleFactor: 1, mobile: false })
      const measured = Number(await wc.executeJavaScript('document.body.getBoundingClientRect().height'))
      if (!Number.isFinite(measured)) throw new Error('The dashboard page could not be measured')
      const height = Math.max(1, Math.ceil(measured))
      const scale = Math.min(WANTED_SCALE, MAX_SIDE_PX / height, MAX_SIDE_PX / width, Math.sqrt(MAX_PIXELS / (width * height)))
      if (scale < MIN_SCALE) throw new Error('The dashboard is too tall for one PNG. Export it as HTML or PDF instead.')
      // A hidden window now and then never produces the frame a screenshot waits for (seen about once in a dozen runs), so
      // the sizing and the screenshot are tried again a couple of times before the export gives up.
      let shot: { data: string } | null = null
      for (let attempt = 1; shot === null; attempt++) {
        try {
          await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: scale, mobile: false })
          shot = await send<{ data: string }>('Page.captureScreenshot', { format: 'png', fromSurface: true })
        } catch (e) {
          if (attempt >= SHOT_ATTEMPTS) throw e
        }
      }
      const notes = scale < WANTED_SCALE ? [`The dashboard is very tall, so the picture is ${(Math.floor(scale * 10) / 10).toFixed(1)}x instead of ${WANTED_SCALE}x.`] : []
      return { png: Buffer.from(shot.data, 'base64'), notes }
    } finally {
      try {
        wc.debugger.detach()
      } catch {
        // already detached
      }
    }
  } finally {
    win.destroy()
    await rm(dir, { recursive: true, force: true }).catch(() => undefined)
  }
}

let running = false

export function registerDashboardExportIpc(): void {
  ipcMain.handle('export-dashboard', async (event, format: unknown, name: unknown) => {
    if (running) return { status: 'failed' as const, error: 'Another dashboard export is still running' }
    running = true
    try {
      const sender: WebContents = event.sender
      const win = BrowserWindow.fromWebContents(sender)
      const run = (code: string): Promise<unknown> => sender.executeJavaScript(code)
      const deps: Deps = {
        pickPath: async (options) => {
          const res = win ? await dialog.showSaveDialog(win, options) : await dialog.showSaveDialog(options)
          return res.canceled || !res.filePath ? null : res.filePath
        },
        // The page lays itself out for paper (page width, light theme, no animation) while it is read, and is put back after.
        collect: () =>
          withPaper(
            (on) => run(`window.__sightlinePrepare ? window.__sightlinePrepare(${on}) : undefined`),
            () => run('window.__sightlineSnapshot ? window.__sightlineSnapshot() : null')
          ),
        renderPng
      }
      return await exportDashboard(format, name, deps)
    } finally {
      running = false
    }
  })
}
