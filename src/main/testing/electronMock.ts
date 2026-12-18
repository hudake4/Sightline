// A stand-in for the parts of `electron` the main-process IPC modules use, shared by their tests. A test file installs it with
//
//   vi.mock('electron', async () => (await import('./testing/electronMock')).electronModule)
//
// and then registers a module's handlers and calls them like the renderer would: `await invoke('db-tables', details, password)`.
import { vi } from 'vitest'

type Fn = (...args: any[]) => any // eslint-disable-line @typescript-eslint/no-explicit-any

/** What a test can look at or change. Reset it with `resetElectron()` before each test. */
export const electron = {
  handlers: new Map<string, Fn>(),
  listeners: new Map<string, Fn>(),
  isPackaged: false,
  userData: '',
  /** The window that `BrowserWindow.fromWebContents` finds (null: none). */
  window: null as unknown,
  openWindows: [] as unknown[],
  /** Called with each window the code under test creates, before it is used: a test sets up the window's answers here. */
  onNewWindow: null as null | ((win: any) => void), // eslint-disable-line @typescript-eslint/no-explicit-any
  showOpenDialog: vi.fn(),
  showSaveDialog: vi.fn(),
  openExternal: vi.fn()
}

/** The renderer's `webContents`, as the IPC handlers see it in `event.sender`. */
export function makeSender(id = 1): { id: number; send: ReturnType<typeof vi.fn>; isDestroyed: ReturnType<typeof vi.fn>; executeJavaScript: ReturnType<typeof vi.fn> } {
  return { id, send: vi.fn(), isDestroyed: vi.fn().mockReturnValue(false), executeJavaScript: vi.fn().mockResolvedValue(undefined) }
}

export let sender = makeSender()

export function resetElectron(): void {
  electron.handlers.clear()
  electron.listeners.clear()
  electron.isPackaged = false
  electron.userData = ''
  electron.window = null
  electron.openWindows = []
  electron.onNewWindow = null
  electron.showOpenDialog = vi.fn()
  electron.showSaveDialog = vi.fn()
  electron.openExternal = vi.fn()
  sender = makeSender()
}

/** Calls a handler registered with `ipcMain.handle` the way Electron does: the event first. */
export function invoke(channel: string, ...args: unknown[]): Promise<any> { // eslint-disable-line @typescript-eslint/no-explicit-any
  const fn = electron.handlers.get(channel)
  if (!fn) throw new Error(`no handler for ${channel}`)
  return Promise.resolve(fn({ sender }, ...args))
}

/** Sends a message registered with `ipcMain.on`. `from` is the sender (default: the current renderer). */
export function emit(channel: string, ...args: unknown[]): void {
  const fn = electron.listeners.get(channel)
  if (!fn) throw new Error(`no listener for ${channel}`)
  fn({ sender }, ...args)
}

class FakeWindow {
  loadFile = vi.fn().mockResolvedValue(undefined)
  destroy = vi.fn()
  webContents = {
    setWindowOpenHandler: vi.fn(),
    on: vi.fn(),
    executeJavaScript: vi.fn().mockResolvedValue(true),
    debugger: { attach: vi.fn(), detach: vi.fn(), sendCommand: vi.fn().mockResolvedValue({}) }
  }
  options: unknown
  constructor(options: unknown) {
    this.options = options
    electron.openWindows.push(this)
    electron.onNewWindow?.(this)
  }
  isDestroyed(): boolean {
    return false
  }
  static fromWebContents(): unknown {
    return electron.window
  }
  static getAllWindows(): unknown[] {
    return electron.openWindows
  }
}

export const electronModule = {
  app: {
    get isPackaged() {
      return electron.isPackaged
    },
    getPath: () => electron.userData,
    whenReady: () => Promise.resolve(),
    on: () => undefined,
    quit: () => undefined
  },
  BrowserWindow: FakeWindow,
  dialog: {
    showOpenDialog: (...a: unknown[]) => electron.showOpenDialog(...a),
    showSaveDialog: (...a: unknown[]) => electron.showSaveDialog(...a)
  },
  ipcMain: {
    handle: (channel: string, fn: Fn) => void electron.handlers.set(channel, fn),
    on: (channel: string, fn: Fn) => void electron.listeners.set(channel, fn)
  },
  shell: { openExternal: (...a: unknown[]) => electron.openExternal(...a) }
}
