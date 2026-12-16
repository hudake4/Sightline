# 01 · Opening files (import)

Area prefix: `REQ-IMP`. Covers local files, Excel workbooks, import progress and Cancel. Web addresses are in [02](02-open-from-url.md) and databases in [03](03-database.md); both use the same import pipeline (`db.importFile`).

## REQ-IMP-001 · Supported file formats
The system shall open CSV, TSV, TXT, Excel (`.xlsx`, `.xlsm`), Parquet, JSON, JSONL and NDJSON files as datasets.
- **Acceptance:** each format loads into a dataset with typed columns and a row count; any other extension is refused with `Unsupported file type "<ext>"` and no dataset is created.
- **Source:** `src/main/db.ts` (`importSource`, `importFile`) · **Test:** `scripts/smoke-db.mts`, `scripts/smoke-excel.mts`

## REQ-IMP-002 · Ways to open a file
The system shall let the user open data from a native file dialog (multiple selection), by dropping files anywhere on the window, from the Welcome screen, from the sidebar "Add data" menu, from the command palette, and with Ctrl+O.
- **Acceptance:** a file dropped on the window shows a "Drop files to open" overlay and opens on release; the dialog filter lists the formats of REQ-IMP-001.
- **Source:** `src/main/index.ts` (`open-dialog`, `open-paths`), `src/renderer/src/App.tsx` · **Test:** `scripts/capture-import-cancel.cjs` (drop path), manual

## REQ-IMP-003 · Files passed on the command line
The system shall open data files, and `.sightline` workspaces, passed as command-line arguments when it starts.
- **Acceptance:** only existing files with a supported extension are opened; the last session is restored first and the command-line files are added on top unless that session already holds them (paths compared case-insensitively on Windows).
- **Source:** `src/main/index.ts` (`launchPaths`), `src/renderer/src/App.tsx` (launch effect) · **Test:** `scripts/smoke-packaged.mjs`

## REQ-IMP-004 · File associations
The installed Windows build shall register "Open with Sightline" for `.csv`, `.tsv`, `.parquet`, `.jsonl`, `.ndjson`, `.xlsx` and `.xlsm`. The portable build shall register none. The `.sightline` extension is not registered.
- **Acceptance:** after installing, the listed extensions offer Sightline in Explorer; each "Open with" starts a new window.
- **Source:** `package.json` (`build.fileAssociations`) · **Test:** manual

## REQ-IMP-005 · Column types
The system shall give every column a type detected by DuckDB and classify it as numeric, temporal, boolean or text.
- **Acceptance:** CSV type detection reads the whole file (`sample_size=-1`); `DATE` and `TIMESTAMP*` are temporal; integer, float, double and decimal types are numeric; `BOOLEAN` is boolean; everything else is text.
- **Source:** `src/main/db.ts` (`kindOf`) · **Test:** `scripts/smoke-db.mts`

## REQ-IMP-006 · Dataset identity
The system shall describe each dataset by an id, a display name (the file name), the source path, a row count and its columns, and shall allow several datasets to be open at once.
- **Acceptance:** the sidebar lists each dataset with its row and column counts; selecting one makes it the active dataset for every tab.
- **Source:** `src/shared/types.ts` (`DatasetInfo`), `src/renderer/src/App.tsx` · **Test:** `scripts/smoke-db.mts`

## REQ-IMP-007 · Source files are never modified
The system shall keep datasets in an in-memory DuckDB database and shall never write to, rename or delete the source file.
- **Acceptance:** after any combination of open, clean, join, export and refresh the source file's bytes and timestamp are unchanged.
- **Source:** `src/main/db.ts` (`:memory:`) · **Test:** `scripts/test-export.mts`, manual

## REQ-IMP-008 · Excel sheet choice
The system shall open a workbook with one data sheet directly, and shall show a sheet picker for a workbook with more than one data sheet.
- **Acceptance:** the picker shows each sheet's name, row and column counts and a preview of up to 10 rows by 8 columns; the user can change the header row (clicking a preview row sets it) and tick the sheets to open; each ticked sheet becomes its own dataset named `file.xlsx / Sheet`.
- **Source:** `src/main/excel.ts`, `src/renderer/src/components/SheetPicker.tsx` · **Test:** `scripts/smoke-excel.mts`

## REQ-IMP-009 · Excel header detection and layout warnings
The system shall suggest a header row by scanning the first 30 rows (the first row about as wide as the table, skipping title rows), and shall report layout problems as warnings instead of importing silently.
- **Acceptance:** merged cells, a multi-row header, a header that looks like data, blank or duplicate column names and skipped title rows each produce a warning shown on opening.
- **Source:** `src/main/excel.ts` · **Test:** `scripts/smoke-excel.mts`

## REQ-IMP-010 · Excel values
The system shall keep Excel dates as dates: a timestamp column whose values are all midnight shall be narrowed to `DATE`.
- **Acceptance:** an Excel column of dates without times is temporal `DATE`, not `TIMESTAMP`.
- **Source:** `src/main/db.ts` (`importFile`) · **Test:** `scripts/smoke-excel.mts`

## REQ-IMP-011 · Sheets are identified by name
The system shall identify an Excel dataset by file path plus sheet name wherever a dataset is referred to (pins, joins, shared filters, workspaces).
- **Acceptance:** two sheets of one workbook never share pins or dashboard filters; a pin without a sheet means the first sheet.
- **Source:** `src/renderer/src/lib/state.ts` (`pinMatches`), `src/renderer/src/lib/sharedFilters.ts` · **Test:** `scripts/smoke-workspace.mts`, `src/renderer/src/lib/sharedFilters.test.ts`

## REQ-IMP-012 · Import progress
The system shall show, for an import that takes more than a moment, the file name, a progress bar and elapsed time, updated about four times a second.
- **Acceptance:** Parquet and JSON show a percentage; CSV and Excel show an indeterminate bar (DuckDB cannot report during CSV type detection); once a percentage is shown it never goes backwards or falls back to unknown; no progress event arrives after the import has settled; a batch shows "n of m".
- **Source:** `src/main/db.ts`, `src/main/importIpc.ts`, `src/renderer/src/lib/importProgress.ts` · **Test:** `scripts/test-import-progress.mts`, `scripts/test-import-cancel.mts`

## REQ-IMP-013 · Cancelling an import
The system shall let the user cancel a running import.
- **Acceptance:** Cancel rejects the import at once and skips the rest of the batch; files loaded before the cancel stay open; the half-built table, view and Excel temporary folder are removed as soon as DuckDB lets go; a notice says what was and was not loaded; focus returns to the Open control; the shared database connection stays free throughout.
- **Source:** `src/main/db.ts`, `src/main/importIpc.ts` · **Test:** `scripts/test-import-cancel.mts`, `scripts/capture-import-cancel.cjs`

## REQ-IMP-014 · One import at a time
The system shall allow only one import (or refresh) at a time.
- **Acceptance:** while one runs, a dropped file, the Open button, Ctrl+O, Ctrl+Shift+O and Refresh are ignored with a single notice; progress and Cancel stay available; two concurrent imports (internally) never cancel each other.
- **Source:** `src/renderer/src/lib/importGuard.ts`, `src/renderer/src/App.tsx` · **Test:** `src/renderer/src/lib/importGuard.test.ts`, `scripts/capture-import-cancel.cjs`

## REQ-IMP-015 · Import failures are contained
The system shall report a file that cannot be read by name and with a readable reason, and shall still open the other files of the same action.
- **Acceptance:** one corrupt file in a multi-file open produces one error line and the remaining files load.
- **Source:** `src/main/index.ts` (`openPaths`) · **Test:** `scripts/smoke-db.mts`

## REQ-IMP-016 · Closing a dataset
The system shall let the user close a dataset, dropping its tables, views and cached results.
- **Acceptance:** the dataset disappears from the sidebar; its calculated fields, cleaning steps and Explore chart are forgotten; its pins remain on the dashboard and say which file to open.
- **Source:** `src/main/db.ts` (`closeDataset`), `src/renderer/src/App.tsx` · **Test:** `scripts/smoke-workspace.mts`

## REQ-IMP-017 · Known limitation: CSV cancel
Cancelling a CSV import frees the app at once, but DuckDB keeps scanning in the background until type detection ends, then discards the result.
- **Acceptance:** documented; quitting during that window can end the process with a native crash code.
- **Status:** Limitation · **Source:** `README.md` (Known limitations) · **Test:** `scripts/test-import-cancel.mts`
