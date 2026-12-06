// The update flow (issue #52) without any Electron import, so a Node test can drive it with a real electron-updater
// against a local feed. It never throws and never asks the user anything: every failure ends up in the log and in the
// 'error' state, which the renderer shows as nothing.
import { IDLE, nextState, releasePageUrl, safeVersion, type UpdateMode, type UpdateState } from '../shared/updateState.ts'

/** The part of electron-updater's AppUpdater this module uses (an AppUpdater satisfies it). */
export interface UpdaterLike {
  autoDownload: boolean
  autoInstallOnAppQuit: boolean
  on(event: 'checking-for-update' | 'update-not-available', listener: () => void): unknown
  on(event: 'update-available' | 'update-downloaded', listener: (info: { version: string }) => void): unknown
  on(event: 'error', listener: (error: Error) => void): unknown
  checkForUpdates(): Promise<unknown>
  quitAndInstall(isSilent?: boolean, isForceRunAfter?: boolean): void
}

export interface UpdateControllerOptions {
  mode: Exclude<UpdateMode, 'off'>
  /** Called with every state change; it must not throw (the controller guards it anyway). */
  emit: (state: UpdateState) => void
  log?: (line: string) => void
}

const errorText = (e: unknown): string => (e instanceof Error ? e.stack || e.message : String(e))

export class UpdateController {
  private current: UpdateState = IDLE
  private version: string | null = null
  private started = false
  private installing = false

  private readonly updater: UpdaterLike
  private readonly opts: UpdateControllerOptions

  // No parameter properties: the Node test scripts run this file with type stripping only.
  constructor(updater: UpdaterLike, opts: UpdateControllerOptions) {
    this.updater = updater
    this.opts = opts
  }

  get state(): UpdateState {
    return this.current
  }

  /** The page the portable prompt opens, for the version found by the check. */
  get releaseUrl(): string {
    return releasePageUrl(this.version)
  }

  /** Checks once. Calling it again does nothing: one check per launch. Resolves when the check (and, installed, the download) is over. */
  async start(): Promise<void> {
    if (this.started) return
    this.started = true
    const { updater, opts } = this
    const installed = opts.mode === 'installed'
    try {
      // Installed builds download in the background and install on restart (or on quit, if the user chooses Later).
      // The portable exe only reports: it has no installer to run.
      updater.autoDownload = installed
      updater.autoInstallOnAppQuit = installed
      updater.on('checking-for-update', () => this.set({ status: 'checking' }))
      updater.on('update-not-available', () => this.set({ status: 'current' }))
      updater.on('update-available', (info) => {
        const v = safeVersion(info?.version)
        if (!v) return this.fail(new Error(`Update has an unusable version: ${String(info?.version)}`))
        this.version = v
        this.set(installed ? { status: 'downloading', version: v } : { status: 'portable', version: v })
      })
      updater.on('update-downloaded', (info) => {
        const v = safeVersion(info?.version) ?? this.version
        if (v) this.set({ status: 'ready', version: v })
      })
      updater.on('error', (e) => this.fail(e))
      const result = await updater.checkForUpdates()
      // With autoDownload the download runs on after checkForUpdates() resolves; wait for it so a caller (and a test) sees the end.
      const download = (result as { downloadPromise?: Promise<unknown> | null } | null)?.downloadPromise
      if (download) await download
    } catch (e) {
      this.fail(e)
    }
  }

  /** Restarts into the downloaded installer. Only meaningful in the 'ready' state; anything else is ignored. */
  install(): boolean {
    if (this.current.status !== 'ready' || this.installing) return false
    this.installing = true
    try {
      // Silent: the NSIS wizard would otherwise open on top of the restart. Run the app again when it is done.
      this.updater.quitAndInstall(true, true)
      return true
    } catch (e) {
      this.installing = false
      this.fail(e)
      return false
    }
  }

  private set(next: UpdateState): void {
    const state = nextState(this.current, next)
    if (state === this.current || JSON.stringify(state) === JSON.stringify(this.current)) return
    this.current = state
    this.log(`state: ${state.status}${'version' in state ? ` ${state.version}` : ''}`)
    try {
      this.opts.emit(state)
    } catch (e) {
      this.log(`emit failed: ${errorText(e)}`)
    }
  }

  private fail(e: unknown): void {
    this.log(`error: ${errorText(e)}`)
    this.set({ status: 'error' })
  }

  private log(line: string): void {
    try {
      this.opts.log?.(line)
    } catch {
      // A failing log must never break the app.
    }
  }
}
