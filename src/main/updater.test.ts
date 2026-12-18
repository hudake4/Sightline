// The wiring of auto-update (updater.ts): when it runs, what the window can ask, and where the log goes. The update flow itself
// is tested in test-update-controller.mts; here electron-updater is a stand-in that the test drives by hand.
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { electron, invoke, resetElectron } from './testing/electronMock'

vi.mock('electron', async () => (await import('./testing/electronMock')).electronModule)

const fake = vi.hoisted(() => {
  const listeners = new Map<string, (arg?: unknown) => void>()
  return {
    listeners,
    autoUpdater: {
      autoDownload: false,
      autoInstallOnAppQuit: false,
      logger: null as null | { info: (m: unknown) => void; warn: (m: unknown) => void; error: (m: unknown) => void },
      on: (event: string, fn: (arg?: unknown) => void) => void listeners.set(event, fn),
      checkForUpdates: vi.fn(),
      quitAndInstall: vi.fn()
    }
  }
})
vi.mock('electron-updater', () => ({ autoUpdater: fake.autoUpdater }))

import { registerUpdaterIpc, startAutoUpdate } from './updater'

let dir: string
const platform = Object.getOwnPropertyDescriptor(process, 'platform')!
const setPlatform = (value: string): void => void Object.defineProperty(process, 'platform', { value, configurable: true })
const windows = (): { isDestroyed: () => boolean; webContents: { send: ReturnType<typeof vi.fn> } }[] => electron.openWindows as never

beforeEach(() => {
  vi.useFakeTimers()
  resetElectron()
  dir = mkdtempSync(join(tmpdir(), 'sightline-updater-'))
  electron.userData = dir
  fake.listeners.clear()
  fake.autoUpdater.checkForUpdates.mockReset().mockResolvedValue(null)
  fake.autoUpdater.quitAndInstall.mockReset()
  fake.autoUpdater.logger = null
  delete process.env['PORTABLE_EXECUTABLE_FILE']
})
afterEach(() => {
  vi.useRealTimers()
  Object.defineProperty(process, 'platform', platform)
  delete process.env['PORTABLE_EXECUTABLE_FILE']
  rmSync(dir, { recursive: true, force: true })
})

/** Starts the check of a packaged Windows build and lets the delayed start run. */
async function startPackaged(): Promise<void> {
  electron.isPackaged = true
  setPlatform('win32')
  startAutoUpdate()
  await vi.advanceTimersByTimeAsync(8000)
}

// The controller lives in the module for the whole run, so this must stay the first test: later ones start a check.
it('before any check the state is idle, and there is nothing to install or open', async () => {
  registerUpdaterIpc()
  expect(await invoke('update-state')).toEqual({ status: 'idle' })
  expect(await invoke('update-install')).toBe(false)
  expect(await invoke('update-open-release')).toBe(false)
  expect(electron.openExternal).not.toHaveBeenCalled()
})

describe('startAutoUpdate', () => {
  it('does nothing in development, however long it waits', async () => {
    startAutoUpdate()
    await vi.advanceTimersByTimeAsync(60_000)
    expect(fake.autoUpdater.checkForUpdates).not.toHaveBeenCalled()
  })

  it('does nothing on a platform other than Windows', async () => {
    electron.isPackaged = true
    setPlatform('linux')
    startAutoUpdate()
    await vi.advanceTimersByTimeAsync(60_000)
    expect(fake.autoUpdater.checkForUpdates).not.toHaveBeenCalled()
  })

  it('waits eight seconds so the check never competes with the window opening', async () => {
    electron.isPackaged = true
    setPlatform('win32')
    startAutoUpdate()
    await vi.advanceTimersByTimeAsync(7999)
    expect(fake.autoUpdater.checkForUpdates).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(1)
    expect(fake.autoUpdater.checkForUpdates).toHaveBeenCalledTimes(1)
  })

  it('an installed build downloads in the background and installs when it quits', async () => {
    await startPackaged()
    expect(fake.autoUpdater.autoDownload).toBe(true)
    expect(fake.autoUpdater.autoInstallOnAppQuit).toBe(true)
  })

  it('the portable build only reports: it downloads nothing', async () => {
    process.env['PORTABLE_EXECUTABLE_FILE'] = 'C:\\x\\Sightline-Portable.exe'
    await startPackaged()
    expect(fake.autoUpdater.autoDownload).toBe(false)
    expect(fake.autoUpdater.autoInstallOnAppQuit).toBe(false)
  })

  it('a failure to start is logged, never thrown', async () => {
    fake.autoUpdater.checkForUpdates.mockRejectedValue(new Error('offline'))
    await startPackaged()
    expect(readFileSync(join(dir, 'updater.log'), 'utf8')).toMatch(/updater/)
  })
})

describe('the window asks about updates', () => {
  beforeEach(() => registerUpdaterIpc())


  it('shows every state change to every open window, and answers the current state', async () => {
    const win = { isDestroyed: () => false, webContents: { send: vi.fn() } }
    const gone = { isDestroyed: () => true, webContents: { send: vi.fn() } }
    electron.openWindows = [win, gone]
    await startPackaged()
    fake.listeners.get('update-available')!({ version: '9.9.9' })
    expect(win.webContents.send).toHaveBeenCalledWith('update-state', { status: 'downloading', version: '9.9.9' })
    expect(gone.webContents.send).not.toHaveBeenCalled()
    expect(await invoke('update-state')).toEqual({ status: 'downloading', version: '9.9.9' })
    fake.listeners.get('update-downloaded')!({ version: '9.9.9' })
    expect(await invoke('update-state')).toEqual({ status: 'ready', version: '9.9.9' })
  })

  it('"Restart" installs the downloaded update', async () => {
    await startPackaged()
    fake.listeners.get('update-available')!({ version: '9.9.9' })
    fake.listeners.get('update-downloaded')!({ version: '9.9.9' })
    expect(await invoke('update-install')).toBe(true)
    expect(fake.autoUpdater.quitAndInstall).toHaveBeenCalledTimes(1)
  })

  it('the portable build opens the release page of the version found, built here and not taken from the window', async () => {
    process.env['PORTABLE_EXECUTABLE_FILE'] = 'C:\\x\\Sightline-Portable.exe'
    await startPackaged()
    fake.listeners.get('update-available')!({ version: '9.9.9' })
    expect(await invoke('update-open-release')).toBe(true)
    const url = String(electron.openExternal.mock.calls[0][0])
    expect(url).toMatch(/^https:\/\/github\.com\/.+\/releases\//)
    expect(url).toContain('9.9.9')
    expect(await invoke('update-open-release', 'https://evil.example/')).toBe(true) // an argument from the page changes nothing
    expect(String(electron.openExternal.mock.calls[1][0])).toBe(url)
  })

  it('ignores an update whose version is unusable', async () => {
    await startPackaged()
    fake.listeners.get('update-available')!({ version: 'x; calc.exe' })
    expect((await invoke('update-state')).status).not.toBe('downloading')
  })
})

describe('the log', () => {
  it('goes to updater.log in the user data folder, with a time stamp, and is trimmed when it grows large', async () => {
    writeFileSync(join(dir, 'updater.log'), 'x'.repeat(250_000))
    await startPackaged()
    fake.autoUpdater.logger?.info('hello')
    fake.autoUpdater.logger?.warn('careful')
    fake.autoUpdater.logger?.error('bad')
    const text = readFileSync(join(dir, 'updater.log'), 'utf8')
    expect(text.length).toBeLessThan(10_000)
    expect(text).toMatch(/^\d{4}-\d\d-\d\dT[\d:.]+Z updater: hello$/m)
    expect(text).toMatch(/updater warn: careful/)
    expect(text).toMatch(/updater error: bad/)
  })

  it('never throws when it cannot be written', async () => {
    electron.userData = join(dir, 'no', 'such', 'folder')
    await expect(startPackaged()).resolves.toBeUndefined()
    expect(() => fake.autoUpdater.logger?.info('x')).not.toThrow()
  })
})

void windows
