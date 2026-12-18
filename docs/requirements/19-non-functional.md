# 19 · Non-functional requirements

Area prefix: `REQ-NFR`. Security, privacy, reliability, performance, platform and quality rules that cut across features.

## Security

### Requirement: Process isolation
The window SHALL run with `contextIsolation` on, `nodeIntegration` off and the Chromium sandbox on, and SHALL reach the main process only through the typed `window.sightline` bridge (`SightlineApi`).

**ID:** REQ-NFR-001 · **Source:** `src/main/index.ts`, `src/preload/index.ts`, `src/shared/types.ts` · **Test:** `src/main/index.test.ts`, `src/preload/index.test.ts`

#### Scenario: Window is created
- **WHEN** the window is created
- **THEN** `contextIsolation` is on, `nodeIntegration` is off and the Chromium sandbox is on
- **AND** the window reaches the main process only through the typed `window.sightline` bridge (`SightlineApi`)

### Requirement: No untrusted SQL text
The app SHALL check column names against the dataset and quote them with `ident`, escape values with `lit`, and generate calculated-field SQL only from a parse tree.

**ID:** REQ-NFR-002 · **Source:** `src/main/db.ts`, `src/main/calc.ts` · **Test:** `scripts/hostile-calc.mts`, `scripts/test-data-page.mts`, `scripts/smoke-join.mts`

#### Scenario: SQL is built from user input
- **WHEN** SQL is built from column names, values or calculated-field expressions
- **THEN** column names are checked against the dataset and quoted with `ident`
- **AND** values are escaped with `lit`
- **AND** calculated-field SQL is generated only from a parse tree

### Requirement: No extension downloads
The app SHALL switch DuckDB extension autoload and autoinstall off for the whole app.

**ID:** REQ-NFR-003 · **Source:** `src/main/db.ts` (`conn`) · **Test:** `scripts/hostile-sql.mts`

#### Scenario: DuckDB runs
- **WHEN** DuckDB runs any query in the app
- **THEN** extension autoload and autoinstall are off

### Requirement: The window never chooses file locations
The app SHALL always take the location of an exported file, a saved workspace or a located file from a native dialog.

**ID:** REQ-NFR-004 · **Source:** `src/main/exportIpc.ts`, `src/main/workspaceIpc.ts` · **Test:** `scripts/test-export.mts`

#### Scenario: App writes or reads a user-chosen file
- **WHEN** the app exports a file, saves a workspace or locates a file
- **THEN** the location comes from a native dialog, never from the window

### Requirement: Outbound network use is explicit
The app SHALL contact the network only for Open from URL, database connections the user configures, and the once-per-launch update check, and SHALL send no cookies, credentials or personal data in those requests beyond what the user entered.

**ID:** REQ-NFR-005 · **Source:** `src/main/openUrl.ts`, `src/main/database.ts`, `src/main/updater.ts` · **Test:** `scripts/test-open-url-download.mts`

#### Scenario: App uses the network
- **WHEN** the app contacts the network
- **THEN** it does so only for Open from URL, a database connection the user configured, or the once-per-launch update check
- **AND** it sends no cookies, credentials or personal data beyond what the user entered

### Requirement: Secrets
The app SHALL never persist or log a database password.

**ID:** REQ-NFR-006 · **Source:** see REQ-DB-006, REQ-WS-010 · **Test:** `scripts/test-database-workspace.mts`

#### Scenario: App uses a database password
- **WHEN** the app uses a database password
- **THEN** it is never persisted or logged

### Requirement: Dependencies
The app SHALL use `exceljs` and not SheetJS `xlsx` (unfixed advisories), and SHALL fail CI on a high or critical advisory in production dependencies.

**ID:** REQ-NFR-007 · **Source:** `package.json`, `.github/workflows/checks.yml` · **Test:** CI

#### Scenario: Excel files are read or written
- **WHEN** the app reads or writes Excel files
- **THEN** it uses `exceljs`, not SheetJS `xlsx`

#### Scenario: Production dependency has an advisory
- **WHEN** a production dependency has a high or critical advisory
- **THEN** CI fails

## Reliability

### Requirement: Failures leave the previous state
The app SHALL, when an import, refresh, export, save or cleaning step fails or is cancelled, leave the previous data or file in place and say so.

**ID:** REQ-NFR-010 · **Source:** see REQ-RFR-003, REQ-OUT-003, REQ-WS-009, REQ-CLN-007 · **Test:** `scripts/test-refresh.mts`, `scripts/test-export.mts`

#### Scenario: An operation fails or is cancelled
- **WHEN** an import, refresh, export, save or cleaning step fails or is cancelled
- **THEN** the previous data or file is left in place
- **AND** the app says so

### Requirement: No leftovers
The app SHALL remove temporary files and folders (Excel conversion, downloads, database reads) and half-built tables after a failure or cancel.

**ID:** REQ-NFR-011 · **Source:** `src/main/db.ts`, `src/main/openUrl.ts`, `src/main/openDatabase.ts` · **Test:** `scripts/test-import-cancel.mts`, `scripts/test-open-url-download.mts`

#### Scenario: An operation fails or is cancelled
- **WHEN** an Excel conversion, download or database read fails or is cancelled
- **THEN** its temporary files and folders and any half-built tables are removed

### Requirement: A slow query never blocks the rest
The app SHALL run cancellable work (charts, drivers, cleaning previews, imports, the SQL console) on connections of their own so that one stale or long statement does not make newer ones wait or disturb other work.

**ID:** REQ-NFR-012 · **Source:** `src/main/queryChannels.ts` · **Test:** `scripts/test-query-cancel.mts`

#### Scenario: A stale or long statement is running
- **WHEN** a stale or long statement is running
- **THEN** newer statements do not wait for it
- **AND** other work is not disturbed, because cancellable work runs on connections of its own

### Requirement: Limits documented in code
Every cap (rows, bytes, characters, seconds) the app enforces SHALL be a named constant in the module that enforces it and SHALL be stated in the README or in this document.

**ID:** REQ-NFR-013 · **Source:** see the constants cited in each area file

#### Scenario: A cap is added
- **WHEN** the app enforces a cap on rows, bytes, characters or seconds
- **THEN** it is a named constant in the module that enforces it
- **AND** it is stated in the README or in this document

### Requirement: A crash leaves a trace
The app SHALL write a line to the process log when the window's renderer process or another Electron helper process exits unexpectedly, naming the process, the reason and the exit code.

**ID:** REQ-NFR-014 · **Source:** `src/main/index.ts` · **Test:** `src/main/index.test.ts`

#### Scenario: A process goes away
- **WHEN** the renderer process or a helper process exits unexpectedly
- **THEN** a line naming the process, the reason and the exit code is written to the log

## Performance

### Requirement: Scale
The app SHALL stay usable on a dataset of the size of the Chicago crimes export (about 211,000 rows by 22 columns) for import, profile, charts and Insights, and SHALL import files of millions of rows without freezing the window.

**ID:** REQ-NFR-020 · **Source:** `scripts/smoke-crimes.mts` · **Test:** as stated in the scenarios

#### Scenario: Dataset the size of the Chicago crimes export
- **WHEN** a file of about 211,000 rows by 22 columns is imported, profiled, charted and analysed
- **THEN** the app stays usable
- **AND** `scripts/smoke-crimes.mts` imports, profiles and charts such a file

#### Scenario: Files of millions of rows
- **WHEN** a file of millions of rows is imported
- **THEN** the window does not freeze
- **AND** `scripts/test-import-cancel.mts` imports a generated 6M-row CSV and an 18M-row Parquet file

### Requirement: Bounded memory in the window
The app SHALL send the window aggregated or sampled results (and at most 10,000 SQL rows, 500 Table-view rows and 100 Data-tab rows per page) rather than whole datasets.

**ID:** REQ-NFR-021 · **Source:** see REQ-SQL-006, REQ-EXP-012, REQ-DATA-001

#### Scenario: Window shows data
- **WHEN** the window shows a chart, a SQL result, a Table view or the Data tab
- **THEN** it receives aggregated or sampled results rather than whole datasets
- **AND** at most 10,000 SQL rows, 500 Table-view rows and 100 Data-tab rows per page

### Requirement: Exports do not hold the dataset in memory
The app SHALL NOT hold the whole dataset in memory while exporting it (see REQ-OUT-006).

**ID:** REQ-NFR-022 · **Source:** see REQ-OUT-006

#### Scenario: Large dataset is exported
- **WHEN** a large dataset is exported
- **THEN** it is streamed, as REQ-OUT-006 describes

## Platform and process

### Requirement: Platform
The app SHALL target Windows x64 for packaging, releases and file associations, while the source builds with a portable Node 22 toolchain (`.tools/`, activated with `. .\env.ps1`).

**ID:** REQ-NFR-030 · **Source:** `package.json`, `env.ps1`, `.nvmrc` · **Test:** CI

#### Scenario: App is packaged and released
- **WHEN** the app is packaged and released
- **THEN** it targets Windows x64 for packaging, releases and file associations

#### Scenario: Developer builds the source
- **WHEN** a developer builds the source
- **THEN** it builds with a portable Node 22 toolchain (`.tools/`, activated with `. .\env.ps1`)

### Requirement: Two test suites
The project SHALL keep Node scripts (`scripts/test-*.mts`, `smoke-*.mts`, `hostile-*.mts`) for everything that needs DuckDB, exceljs or the file system, and Vitest tests (`src/**/*.test.ts` for pure code and the main process with a stand-in for Electron, `src/**/*.test.tsx` for React components in a DOM environment with a stand-in for the `window.sightline` bridge) for everything else, both run by `npm test`, which exits non-zero if either fails.

**ID:** REQ-NFR-031 · **Source:** `scripts/run-tests.mjs`, `vitest.config.mts`, `src/renderer/src/testing/`, `src/main/testing/` · **Test:** CI

#### Scenario: Developer runs `npm test`
- **WHEN** a developer runs `npm test`
- **THEN** both the Node scripts and the Vitest tests run
- **AND** it exits non-zero if either fails

#### Scenario: Developer filters the tests
- **WHEN** a developer runs `npm test -- <substring>`
- **THEN** it filters both suites
- **AND** it fails when it matches nothing

### Requirement: Lint, types and builds
The project SHALL typecheck (`npm run typecheck`), lint (`npm run lint`, separate ESLint install) and build (`npm run build`) cleanly on every pull request.

**ID:** REQ-NFR-032 · **Source:** `.github/workflows/checks.yml`

#### Scenario: Pull request is opened
- **WHEN** a pull request is opened
- **THEN** `npm run typecheck`, `npm run lint` and `npm run build` pass cleanly

### Requirement: UI changes refresh the media
Every change to how the UI looks or behaves SHALL be followed by a GitHub issue to refresh the README screenshots and how-to video (`docs/media/`), except changes with no visible effect.

**ID:** REQ-NFR-033 · **Source:** `CLAUDE.md`

#### Scenario: UI change is made
- **WHEN** a change alters how the UI looks or behaves
- **THEN** a GitHub issue is opened to refresh the README screenshots and how-to video (`docs/media/`)

#### Scenario: Change has no visible effect
- **WHEN** a change has no visible effect
- **THEN** no media-refresh issue is needed

### Requirement: Test coverage is measured
The project SHALL measure how much of the source the two test suites run together (`npm run coverage`), merging the Node scripts and the Vitest tests by line, and SHALL fail the check when the merged line coverage falls below the threshold in `scripts/coverage-threshold.json`.

**ID:** REQ-NFR-034 · **Source:** `scripts/coverage.mjs`, `scripts/coverage-threshold.json`, `vitest.config.mts`, `.github/workflows/checks.yml` · **Test:** CI

#### Scenario: Developer runs the coverage report
- **WHEN** a developer runs `npm run coverage`
- **THEN** the Node scripts and the Vitest tests run with coverage on
- **AND** a merged summary is written to `coverage/summary.md` with the lines covered per area

#### Scenario: Coverage drops below the threshold
- **WHEN** `npm run coverage -- --check` finds the merged line coverage below `scripts/coverage-threshold.json`
- **THEN** it exits non-zero and names the figure and the threshold

#### Scenario: Test helpers are not counted
- **WHEN** coverage is measured
- **THEN** the test helpers in `testing/` folders and the test files themselves are left out of the figures

### Requirement: End-to-end smoke test
The project SHALL provide a smoke test that launches the built app under Electron, opens a small CSV as a launch path and checks that the real window, the preload bridge, DuckDB and the main tabs work together (`npm run test:e2e`). It is run on demand and is not part of `npm test` or CI, because it needs a display and a build.

**ID:** REQ-NFR-035 · **Source:** `scripts/e2e-smoke.cjs`, `scripts/run-e2e.mjs` · **Test:** `scripts/e2e-smoke.cjs`

#### Scenario: Developer runs the smoke test
- **WHEN** a developer runs `npm run test:e2e`
- **THEN** the app is built and launched with its own temporary profile and session folder
- **AND** it checks that the page has the bridge and no Node access, that the CSV loads, and that Profile, Explore (fields and a drawn chart), Data and Insights open without an error screen
- **AND** the command exits non-zero if any check fails

#### Scenario: Electron exits with a native crash code after a clean run
- **WHEN** every check passed but Electron ends with a native crash code during teardown
- **THEN** the run still counts as passed, because the verdict is the `E2E-RESULT` line the script prints

### Requirement: Playwright end-to-end tests in CI
The project SHALL drive the built app through its real window with Playwright (`e2e/*.spec.ts`, `npm run test:e2e:playwright`) and run those tests as the *End-to-end tests* job on a Windows runner in `.github/workflows/checks.yml`, so a broken import, profile, chart or workspace round trip fails the pull request. Every test SHALL use a throwaway profile folder (`--user-data-dir`) and `SIGHTLINE_SESSION_DIR`, so it never touches a real session. Native file dialogs are answered by the main process, because Playwright cannot click them.

**ID:** REQ-NFR-036 · **Source:** `e2e/app.ts`, `e2e/app.spec.ts`, `playwright.config.ts`, `.github/workflows/checks.yml` · **Test:** `e2e/app.spec.ts`

#### Scenario: Import, profile and chart
- **WHEN** a CSV is opened with **Open data…**
- **THEN** it is listed with its row count and the tabs unlock
- **AND** Profile lists its columns, Explore draws a chart, and Data shows every row without an error banner

#### Scenario: File passed on the command line
- **WHEN** the app is launched with a CSV path as an argument
- **THEN** the dataset loads without any dialog

#### Scenario: Workspace round trip
- **WHEN** the workspace is saved, the dataset is closed, and the saved file is opened again
- **THEN** the file is a `sightline-workspace` document holding the dataset, and opening it brings the dataset back with all its rows

#### Scenario: A test never touches the real session
- **WHEN** a test runs
- **THEN** the app's userData folder is the test's own temporary folder and the autosaved session is written to `SIGHTLINE_SESSION_DIR`

#### Scenario: A flow fails
- **WHEN** any flow in the end-to-end tests fails twice on CI
- **THEN** the *End-to-end tests* job fails the pull request and uploads the failure details as an artifact