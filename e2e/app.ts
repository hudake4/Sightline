// Shared set-up for the Playwright end-to-end tests: launches the BUILT app (out/, so run `npm run build` first) in a
// throwaway profile and session folder, and gives each test a sample CSV and a place for files the app writes.
//
// Nothing here touches the developer's real data: Electron's userData folder (--user-data-dir) and the autosaved
// session (SIGHTLINE_SESSION_DIR) both point into a fresh temp folder that is deleted after the test.
import { _electron as electron, test as base, expect, type ElectronApplication, type Page } from '@playwright/test'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

export { expect }

const repoRoot = resolve(__dirname, '..')

export interface Sandbox {
  /** The temp folder everything below lives in. */
  dir: string
  /** A small sales CSV (60 rows: order_date, region, revenue). */
  csv: string
  /** Where the app's autosaved session goes (SIGHTLINE_SESSION_DIR). */
  sessionDir: string
  /** The app's userData folder. */
  profileDir: string
  /** A folder the tests save workspaces into. */
  outDir: string
}

export interface Launched {
  app: ElectronApplication
  page: Page
}

function makeSandbox(): Sandbox {
  const dir = mkdtempSync(join(tmpdir(), 'sightline-pw-'))
  const sandbox: Sandbox = { dir, csv: join(dir, 'sales.csv'), sessionDir: join(dir, 'session'), profileDir: join(dir, 'profile'), outDir: join(dir, 'out') }
  for (const d of [sandbox.sessionDir, sandbox.profileDir, sandbox.outDir]) mkdirSync(d, { recursive: true })
  const rows = ['order_date,region,revenue']
  for (let i = 0; i < 60; i++) rows.push(`2024-0${(i % 9) + 1}-1${i % 9},${['East', 'West', 'North'][i % 3]},${100 + i * 7}`)
  writeFileSync(sandbox.csv, rows.join('\n') + '\n')
  return sandbox
}

/** Starts the app. `launchPaths` are passed on the command line, the way "Open with Sightline" does. */
export async function launch(sandbox: Sandbox, launchPaths: string[] = []): Promise<Launched> {
  const env: Record<string, string> = {}
  for (const [k, v] of Object.entries(process.env)) if (v !== undefined && k !== 'ELECTRON_RUN_AS_NODE') env[k] = v
  env['SIGHTLINE_SESSION_DIR'] = sandbox.sessionDir
  const app = await electron.launch({ args: ['.', `--user-data-dir=${sandbox.profileDir}`, ...launchPaths], cwd: repoRoot, env })
  const page = await app.firstWindow()
  await page.setViewportSize({ width: 1440, height: 900 })
  return { app, page }
}

/**
 * Makes the next native file dialog answer without showing anything: `open` for showOpenDialog, `save` for showSaveDialog.
 * The dialogs are the one part of the app Playwright cannot click, so the main process answers them instead; everything
 * the user does around them is driven through the real window.
 */
export async function answerDialogs(app: ElectronApplication, answers: { open?: string[]; save?: string }): Promise<void> {
  await app.evaluate(({ dialog }, a) => {
    if (a.open) {
      const filePaths = a.open
      dialog.showOpenDialog = (async () => ({ canceled: false, filePaths })) as unknown as typeof dialog.showOpenDialog
    }
    if (a.save) {
      const filePath = a.save
      dialog.showSaveDialog = (async () => ({ canceled: false, filePath })) as unknown as typeof dialog.showSaveDialog
    }
  }, answers)
}

export const test = base.extend<{ sandbox: Sandbox }>({
  // eslint-disable-next-line no-empty-pattern
  sandbox: async ({}, use) => {
    const sandbox = makeSandbox()
    try {
      await use(sandbox)
    } finally {
      try {
        rmSync(sandbox.dir, { recursive: true, force: true })
      } catch {
        // Windows can hold the folder for a moment after the app exits; the OS temp folder is cleaned up eventually.
      }
    }
  }
})

/** Opens the tab called `name` and waits until it is the selected one. */
export async function openTab(page: Page, name: string): Promise<void> {
  const tab = page.getByRole('tab', { name, exact: true })
  await tab.click()
  await expect(tab).toHaveAttribute('aria-selected', 'true')
}
