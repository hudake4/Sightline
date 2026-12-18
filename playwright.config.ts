import { defineConfig } from '@playwright/test'

// End-to-end tests of the built app (npm run test:e2e:playwright). The tests live in e2e/ and launch Electron themselves
// (see e2e/app.ts), so there is no browser to install and no web server to start.
// One worker: each test starts the whole app, and DuckDB plus a window per test is heavy for a CI runner.
export default defineConfig({
  testDir: 'e2e',
  testMatch: '*.spec.ts',
  fullyParallel: false,
  workers: 1,
  timeout: 60_000,
  expect: { timeout: 15_000 },
  // A flaky start of a native window should not fail a PR, but a real regression fails twice.
  retries: process.env['CI'] ? 1 : 0,
  forbidOnly: !!process.env['CI'],
  reporter: process.env['CI'] ? [['list'], ['github']] : [['list']],
  outputDir: 'test-results'
})
