import { defineConfig } from 'vitest/config'

// Unit tests for pure code in src/renderer/src/lib and src/shared, written as src/**/*.test.ts beside the source.
// They import from 'vitest' explicitly (no globals), so test types never reach the app's type surface.
// Anything that needs DuckDB or Electron stays in scripts/ (see scripts/run-tests.mjs).
// Kept apart from electron.vite.config.ts on purpose: the app build must not know about tests.
export default defineConfig({
  test: {
    include: ['src/**/*.test.ts'],
    environment: 'node'
  }
})
