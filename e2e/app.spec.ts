// End-to-end tests of the built app through its real window: import, profile, a chart, and saving and reopening a
// workspace. Run with `npm run test:e2e:playwright` (it builds first); CI runs it on a Windows runner (checks.yml).
// See e2e/app.ts for how the app is launched and why it never touches the developer's real session.
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { answerDialogs, expect, launch, openTab, test, type Launched } from './app'

let running: Launched | null = null
test.afterEach(async () => {
  // DuckDB's native teardown can end Electron with a crash code after a clean run; the test already has its verdict.
  await running?.app.close().catch(() => undefined)
  running = null
})

test('imports a CSV, profiles it and draws a chart', async ({ sandbox }) => {
  running = await launch(sandbox)
  const { app, page } = running
  await expect(page.getByRole('heading', { name: 'Datasets' })).toBeVisible()
  await expect(page.getByRole('tab', { name: 'Profile', exact: true })).toHaveAttribute('aria-disabled', 'true')

  await answerDialogs(app, { open: [sandbox.csv] })
  await page.locator('#open-data').click()
  await expect(page.locator('.dataset-list .ds-name', { hasText: 'sales' })).toBeVisible()
  await expect(page.locator('.dataset-list')).toContainText('60 rows')
  await expect(page.getByRole('tab', { name: 'Profile', exact: true })).not.toHaveAttribute('aria-disabled', 'true')

  await openTab(page, 'Profile')
  const panel = page.getByRole('tabpanel')
  await expect(panel).toContainText('revenue')
  await expect(panel).toContainText('region')
  await expect(panel).toContainText('60')

  await openTab(page, 'Explore')
  await expect(page.locator('[data-field="revenue"]')).toBeVisible()
  await expect(page.locator('.chart-card canvas, .chart-card svg').first()).toBeVisible()

  await openTab(page, 'Data')
  await expect(page.getByRole('tabpanel')).toContainText('Rows 1 to 60 of 60')
  await expect(page.getByRole('alert')).toHaveCount(0)
})

test('opens a CSV passed on the command line', async ({ sandbox }) => {
  running = await launch(sandbox, [sandbox.csv])
  const { page } = running
  await expect(page.locator('.dataset-list .ds-name', { hasText: 'sales' })).toBeVisible()
  await openTab(page, 'Data')
  await expect(page.getByRole('tabpanel')).toContainText('Rows 1 to 60 of 60')
})

test('saves a workspace and opens it again', async ({ sandbox }) => {
  running = await launch(sandbox, [sandbox.csv])
  const { app, page } = running
  const dataset = page.locator('.dataset-list .ds-name', { hasText: 'sales' })
  await expect(dataset).toBeVisible()

  const file = join(sandbox.outDir, 'q3.sightline')
  await answerDialogs(app, { save: file })
  await page.getByRole('button', { name: 'Save', exact: true }).click()
  await expect(page.locator('.ws-name')).toContainText('q3.sightline')
  expect(existsSync(file)).toBe(true)
  const saved = JSON.parse(readFileSync(file, 'utf8')) as { format: string; version: number; datasets: unknown[] }
  expect(saved.format).toBe('sightline-workspace')
  expect(saved.version).toBe(1)
  expect(saved.datasets).toHaveLength(1)

  // Close the dataset (this makes the workspace dirty, so opening another asks first), then open the file again.
  await page.getByRole('button', { name: 'Close sales' }).click()
  await expect(dataset).toHaveCount(0)
  page.on('dialog', (d) => void d.accept())
  await answerDialogs(app, { open: [file] })
  await page.getByRole('button', { name: 'Open', exact: true }).click()
  await expect(dataset).toBeVisible()
  await expect(page.locator('.dataset-list')).toContainText('60 rows')
  await expect(page.locator('.ws-name')).toContainText('q3.sightline')
  await openTab(page, 'Data')
  await expect(page.getByRole('tabpanel')).toContainText('Rows 1 to 60 of 60')
})

test('keeps its autosaved session and profile inside the throwaway folder', async ({ sandbox }) => {
  running = await launch(sandbox, [sandbox.csv])
  const { app, page } = running
  await expect(page.locator('.dataset-list .ds-name', { hasText: 'sales' })).toBeVisible()

  const userData = await app.evaluate(({ app: a }) => a.getPath('userData'))
  expect(userData.toLowerCase()).toBe(sandbox.profileDir.toLowerCase())
  // The session is autosaved shortly after a change, to SIGHTLINE_SESSION_DIR rather than the real profile.
  await expect.poll(() => existsSync(join(sandbox.sessionDir, 'last-session.sightline')), { timeout: 15_000 }).toBe(true)
})
