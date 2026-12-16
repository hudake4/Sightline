# 19 · Non-functional requirements

Area prefix: `REQ-NFR`. Security, privacy, reliability, performance, platform and quality rules that cut across features.

## Security

## REQ-NFR-001 · Process isolation
The window shall run with `contextIsolation` on, `nodeIntegration` off and the Chromium sandbox on, and shall reach the main process only through the typed `window.sightline` bridge (`SightlineApi`).
- **Source:** `src/main/index.ts`, `src/preload/index.ts`, `src/shared/types.ts` · **Test:** manual

## REQ-NFR-002 · No untrusted SQL text
The system shall check column names against the dataset and quote them with `ident`, escape values with `lit`, and generate calculated-field SQL only from a parse tree.
- **Source:** `src/main/db.ts`, `src/main/calc.ts` · **Test:** `scripts/hostile-calc.mts`, `scripts/test-data-page.mts`, `scripts/smoke-join.mts`

## REQ-NFR-003 · No extension downloads
The system shall switch DuckDB extension autoload and autoinstall off for the whole app.
- **Source:** `src/main/db.ts` (`conn`) · **Test:** `scripts/hostile-sql.mts`

## REQ-NFR-004 · The window never chooses file locations
The system shall always take the location of an exported file, a saved workspace or a located file from a native dialog.
- **Source:** `src/main/exportIpc.ts`, `src/main/workspaceIpc.ts` · **Test:** `scripts/test-export.mts`

## REQ-NFR-005 · Outbound network use is explicit
The system shall contact the network only for Open from URL, database connections the user configures, and the once-per-launch update check, and shall send no cookies, credentials or personal data in those requests beyond what the user entered.
- **Source:** `src/main/openUrl.ts`, `src/main/database.ts`, `src/main/updater.ts` · **Test:** `scripts/test-open-url-download.mts`

## REQ-NFR-006 · Secrets
The system shall never persist or log a database password.
- **Source:** see REQ-DB-006, REQ-WS-010 · **Test:** `scripts/test-database-workspace.mts`

## REQ-NFR-007 · Dependencies
The system shall use `exceljs` and not SheetJS `xlsx` (unfixed advisories), and shall fail CI on a high or critical advisory in production dependencies.
- **Source:** `package.json`, `.github/workflows/checks.yml` · **Test:** CI

## Reliability

## REQ-NFR-010 · Failures leave the previous state
The system shall, when an import, refresh, export, save or cleaning step fails or is cancelled, leave the previous data or file in place and say so.
- **Source:** see REQ-RFR-003, REQ-OUT-003, REQ-WS-009, REQ-CLN-007 · **Test:** `scripts/test-refresh.mts`, `scripts/test-export.mts`

## REQ-NFR-011 · No leftovers
The system shall remove temporary files and folders (Excel conversion, downloads, database reads) and half-built tables after a failure or cancel.
- **Source:** `src/main/db.ts`, `src/main/openUrl.ts`, `src/main/openDatabase.ts` · **Test:** `scripts/test-import-cancel.mts`, `scripts/test-open-url-download.mts`

## REQ-NFR-012 · A slow query never blocks the rest
The system shall run cancellable work (charts, drivers, cleaning previews, imports, the SQL console) on connections of their own so that one stale or long statement does not make newer ones wait or disturb other work.
- **Source:** `src/main/queryChannels.ts` · **Test:** `scripts/test-query-cancel.mts`

## REQ-NFR-013 · Limits documented in code
Every cap (rows, bytes, characters, seconds) the app enforces shall be a named constant in the module that enforces it and be stated in the README or in this document.
- **Source:** see the constants cited in each area file

## Performance

## REQ-NFR-020 · Scale
The system shall stay usable on a dataset of the size of the Chicago crimes export (about 211,000 rows by 22 columns) for import, profile, charts and Insights, and shall import files of millions of rows without freezing the window.
- **Acceptance:** `scripts/smoke-crimes.mts` imports, profiles and charts such a file; `scripts/test-import-cancel.mts` imports a generated 6M-row CSV and an 18M-row Parquet file.
- **Source:** `scripts/smoke-crimes.mts` · **Test:** as stated

## REQ-NFR-021 · Bounded memory in the window
The system shall send the window aggregated or sampled results (and at most 10,000 SQL rows, 500 Table-view rows and 100 Data-tab rows per page) rather than whole datasets.
- **Source:** see REQ-SQL-006, REQ-EXP-012, REQ-DATA-001

## REQ-NFR-022 · Exports do not hold the dataset in memory
See REQ-OUT-006.

## Platform and process

## REQ-NFR-030 · Platform
The system shall target Windows x64 for packaging, releases and file associations, while the source builds with a portable Node 22 toolchain (`.tools/`, activated with `. .\env.ps1`).
- **Source:** `package.json`, `env.ps1`, `.nvmrc` · **Test:** CI

## REQ-NFR-031 · Two test suites
The project shall keep Node scripts (`scripts/test-*.mts`, `smoke-*.mts`, `hostile-*.mts`) for everything that needs DuckDB, exceljs or the file system, and Vitest tests (`src/**/*.test.ts`) for pure renderer and shared code, both run by `npm test`, which exits non-zero if either fails.
- **Acceptance:** `npm test -- <substring>` filters both suites and fails when it matches nothing.
- **Source:** `scripts/run-tests.mjs`, `vitest.config.mts` · **Test:** CI

## REQ-NFR-032 · Lint, types and builds
The project shall typecheck (`npm run typecheck`), lint (`npm run lint`, separate ESLint install) and build (`npm run build`) cleanly on every pull request.
- **Source:** `.github/workflows/checks.yml`

## REQ-NFR-033 · UI changes refresh the media
Every change to how the UI looks or behaves shall be followed by a GitHub issue to refresh the README screenshots and how-to video (`docs/media/`), except changes with no visible effect.
- **Source:** `CLAUDE.md`
