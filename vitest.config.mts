import { defineConfig } from 'vitest/config'

// Unit tests, written as src/**/*.test.ts(x) beside the source:
//   - pure code in src/renderer/src/lib and src/shared runs in the default `node` environment;
//   - React components (*.test.tsx) opt in to a DOM with a `// @vitest-environment happy-dom` first line.
// They import from 'vitest' explicitly (no globals), so test types never reach the app's type surface.
// Anything that needs DuckDB or Electron stays in scripts/ (see scripts/run-tests.mjs).
// Kept apart from electron.vite.config.ts on purpose: the app build must not know about tests.
//
// Coverage (`npm run coverage`, see scripts/coverage.mjs) lists every source file, so a file no test touches shows as 0%.
export default defineConfig({
  // Injected into the renderer by electron.vite.config.ts; the sidebar shows it.
  define: { __APP_VERSION__: JSON.stringify('0.0.0-test') },
  test: {
    include: ['src/**/*.test.{ts,tsx}'],
    environment: 'node',
    setupFiles: ['src/renderer/src/testing/setup.ts'],
    coverage: {
      provider: 'v8',
      include: ['src/**/*.{ts,tsx}'],
      exclude: ['src/**/*.test.{ts,tsx}', 'src/**/*.d.ts', 'src/**/testing/**'],
      reporter: ['json', 'text-summary'],
      reportsDirectory: 'coverage/unit'
    }
  }
})
