# 01 · Opening files (import)

Area prefix: `REQ-IMP`. Covers local files, Excel workbooks, import progress and Cancel. Web addresses are in [02](02-open-from-url.md) and databases in [03](03-database.md); both use the same import pipeline (`db.importFile`).

## Requirements

### Requirement: Supported file formats
The app SHALL open CSV, TSV, TXT, Excel (`.xlsx`, `.xlsm`), Parquet, JSON, JSONL and NDJSON files as datasets.

**ID:** REQ-IMP-001 · **Source:** `src/main/db.ts` (`importSource`, `importFile`) · **Test:** `scripts/smoke-db.mts`, `scripts/smoke-excel.mts`

#### Scenario: User opens a file of a supported format
- **WHEN** the user opens a file in any of the supported formats
- **THEN** it loads into a dataset with typed columns and a row count

#### Scenario: User opens a file of an unsupported type
- **WHEN** the user opens a file with any other extension
- **THEN** the app refuses it with `Unsupported file type "<ext>"`
- **AND** no dataset is created

### Requirement: Ways to open a file
The app SHALL let the user open data from a native file dialog (multiple selection), by dropping files anywhere on the window, from the Welcome screen, from the sidebar "Add data" menu, from the command palette, and with Ctrl+O.

**ID:** REQ-IMP-002 · **Source:** `src/main/index.ts` (`open-dialog`, `open-paths`), `src/renderer/src/App.tsx` · **Test:** `scripts/capture-import-cancel.cjs` (drop path), `src/main/index.test.ts`, `src/renderer/src/App.test.tsx`

#### Scenario: User drops a file on the window
- **WHEN** the user drags a file over the window
- **THEN** a "Drop files to open" overlay is shown
- **AND** the file opens when the user releases it

#### Scenario: User opens the file dialog
- **WHEN** the user opens the native file dialog
- **THEN** its filter lists the formats of REQ-IMP-001
- **AND** the user can select several files

### Requirement: Files passed on the command line
The app SHALL open data files, and `.sightline` workspaces, passed as command-line arguments when it starts.

**ID:** REQ-IMP-003 · **Source:** `src/main/index.ts` (`launchPaths`), `src/renderer/src/App.tsx` (launch effect) · **Test:** `scripts/smoke-packaged.mts`

#### Scenario: App starts with file arguments
- **WHEN** the app starts with files on its command line
- **THEN** only existing files with a supported extension are opened
- **AND** the last session is restored first and the command-line files are added on top unless that session already holds them (paths compared case-insensitively on Windows)

### Requirement: File associations
The installed Windows build SHALL register "Open with Sightline" for `.csv`, `.tsv`, `.parquet`, `.jsonl`, `.ndjson`, `.xlsx` and `.xlsm`. The portable build SHALL register none. The `.sightline` extension is not registered.

**ID:** REQ-IMP-004 · **Source:** `package.json` (`build.fileAssociations`) · **Test:** `src/main/packaging.test.ts`

#### Scenario: User opens a file with the installed build
- **WHEN** the installed build has been installed and the user looks at one of the listed extensions in Explorer
- **THEN** Sightline is offered under "Open with"
- **AND** each "Open with" starts a new window

#### Scenario: User runs the portable build
- **WHEN** the user runs the portable build
- **THEN** it registers no file associations

#### Scenario: Workspace files
- **WHEN** the user looks at `.sightline` files in Explorer
- **THEN** the extension is not registered to Sightline

### Requirement: Column types
The app SHALL give every column a type detected by DuckDB and classify it as numeric, temporal, boolean or text.

**ID:** REQ-IMP-005 · **Source:** `src/main/db.ts` (`kindOf`) · **Test:** `scripts/smoke-db.mts`

#### Scenario: CSV type detection
- **WHEN** a CSV file is imported
- **THEN** type detection reads the whole file (`sample_size=-1`)

#### Scenario: Column kinds
- **WHEN** a column's type has been detected
- **THEN** `DATE` and `TIMESTAMP*` are temporal
- **AND** integer, float, double and decimal types are numeric
- **AND** `BOOLEAN` is boolean
- **AND** everything else is text

### Requirement: Dataset identity
The app SHALL describe each dataset by an id, a display name (the file name), the source path, a row count and its columns, and SHALL allow several datasets to be open at once.

**ID:** REQ-IMP-006 · **Source:** `src/shared/types.ts` (`DatasetInfo`), `src/renderer/src/App.tsx` · **Test:** `scripts/smoke-db.mts`

#### Scenario: Several datasets are open
- **WHEN** more than one dataset is open
- **THEN** the sidebar lists each dataset with its row and column counts

#### Scenario: User selects a dataset
- **WHEN** the user selects a dataset in the sidebar
- **THEN** it becomes the active dataset for every tab

### Requirement: Source files are never modified
The app SHALL keep datasets in an in-memory DuckDB database and SHALL never write to, rename or delete the source file.

**ID:** REQ-IMP-007 · **Source:** `src/main/db.ts` (`:memory:`) · **Test:** `scripts/test-export.mts`, manual

#### Scenario: Any combination of operations
- **WHEN** the user opens, cleans, joins, exports and refreshes a dataset in any combination
- **THEN** the source file's bytes and timestamp are unchanged

### Requirement: Excel sheet choice
The app SHALL open a workbook with one data sheet directly, and SHALL show a sheet picker for a workbook with more than one data sheet.

**ID:** REQ-IMP-008 · **Source:** `src/main/excel.ts`, `src/renderer/src/components/SheetPicker.tsx` · **Test:** `scripts/smoke-excel.mts`

#### Scenario: Workbook with one data sheet
- **WHEN** the user opens a workbook with one data sheet
- **THEN** it opens directly without a picker

#### Scenario: Workbook with several data sheets
- **WHEN** the user opens a workbook with more than one data sheet
- **THEN** the picker shows each sheet's name, row and column counts and a preview of up to 10 rows by 8 columns

#### Scenario: User picks sheets and header row
- **WHEN** the user clicks a preview row, or ticks sheets in the picker
- **THEN** the clicked row becomes the header row
- **AND** each ticked sheet becomes its own dataset named `file.xlsx / Sheet`

### Requirement: Excel header detection and layout warnings
The app SHALL suggest a header row by scanning the first 30 rows (the first row about as wide as the table, skipping title rows), and SHALL report layout problems as warnings instead of importing silently.

**ID:** REQ-IMP-009 · **Source:** `src/main/excel.ts` · **Test:** `scripts/smoke-excel.mts`

#### Scenario: Header row is suggested
- **WHEN** a sheet is opened
- **THEN** the app scans its first 30 rows and suggests the first row about as wide as the table, skipping title rows

#### Scenario: Layout problem in a sheet
- **WHEN** a sheet has merged cells, a multi-row header, a header that looks like data, blank or duplicate column names, or skipped title rows
- **THEN** each produces a warning shown on opening

### Requirement: Excel values
The app SHALL keep Excel dates as dates: a timestamp column whose values are all midnight SHALL be narrowed to `DATE`.

**ID:** REQ-IMP-010 · **Source:** `src/main/db.ts` (`importFile`) · **Test:** `scripts/smoke-excel.mts`

#### Scenario: Excel column of dates without times
- **WHEN** an Excel column of dates without times is imported
- **THEN** it is temporal `DATE`, not `TIMESTAMP`

### Requirement: Sheets are identified by name
The app SHALL identify an Excel dataset by file path plus sheet name wherever a dataset is referred to (pins, joins, shared filters, workspaces).

**ID:** REQ-IMP-011 · **Source:** `src/renderer/src/lib/state.ts` (`pinMatches`), `src/renderer/src/lib/sharedFilters.ts` · **Test:** `scripts/smoke-workspace.mts`, `src/renderer/src/lib/sharedFilters.test.ts`

#### Scenario: Two sheets of one workbook
- **WHEN** two sheets of one workbook are open as datasets
- **THEN** they never share pins or dashboard filters

#### Scenario: Pin without a sheet
- **WHEN** a pin names no sheet
- **THEN** it means the first sheet

### Requirement: Import progress
The app SHALL show, for an import that takes more than a moment, the file name, a progress bar and elapsed time, updated about four times a second.

**ID:** REQ-IMP-012 · **Source:** `src/main/db.ts`, `src/main/importIpc.ts`, `src/renderer/src/lib/importProgress.ts` · **Test:** `scripts/test-import-progress.mts`, `scripts/test-import-cancel.mts`

#### Scenario: Parquet or JSON import
- **WHEN** a Parquet or JSON file is importing
- **THEN** the progress bar shows a percentage

#### Scenario: CSV or Excel import
- **WHEN** a CSV or Excel file is importing
- **THEN** the progress bar is indeterminate, because DuckDB cannot report progress during CSV type detection

#### Scenario: Progress behaves consistently
- **WHEN** a percentage has been shown
- **THEN** it never goes backwards or falls back to unknown
- **AND** no progress event arrives after the import has settled

#### Scenario: Batch import
- **WHEN** several files are imported in one action
- **THEN** progress shows "n of m"

### Requirement: Cancelling an import
The app SHALL let the user cancel a running import.

**ID:** REQ-IMP-013 · **Source:** `src/main/db.ts`, `src/main/importIpc.ts` · **Test:** `scripts/test-import-cancel.mts`, `scripts/capture-import-cancel.cjs`

#### Scenario: User cancels an import
- **WHEN** the user clicks Cancel during an import
- **THEN** the import is rejected at once and the rest of the batch is skipped
- **AND** files loaded before the cancel stay open
- **AND** the half-built table, view and Excel temporary folder are removed as soon as DuckDB lets go
- **AND** a notice says what was and was not loaded
- **AND** focus returns to the Open control
- **AND** the shared database connection stays free throughout

### Requirement: One import at a time
The app SHALL allow only one import (or refresh) at a time.

**ID:** REQ-IMP-014 · **Source:** `src/renderer/src/lib/importGuard.ts`, `src/renderer/src/App.tsx` · **Test:** `src/renderer/src/lib/importGuard.test.ts`, `scripts/capture-import-cancel.cjs`

#### Scenario: User starts another import while one runs
- **WHEN** an import is running and the user drops a file, clicks the Open button, presses Ctrl+O or Ctrl+Shift+O, or clicks Refresh
- **THEN** the action is ignored with a single notice
- **AND** progress and Cancel stay available

#### Scenario: Concurrent imports inside the app
- **WHEN** two imports run concurrently (internally)
- **THEN** they never cancel each other

### Requirement: Import failures are contained
The app SHALL report a file that cannot be read by name and with a readable reason, and SHALL still open the other files of the same action.

**ID:** REQ-IMP-015 · **Source:** `src/main/index.ts` (`openPaths`) · **Test:** `scripts/smoke-db.mts`

#### Scenario: One corrupt file in a multi-file open
- **WHEN** the user opens several files and one of them is corrupt
- **THEN** one error line names that file and gives a readable reason
- **AND** the remaining files load

### Requirement: Closing a dataset
The app SHALL let the user close a dataset, dropping its tables, views and cached results.

**ID:** REQ-IMP-016 · **Source:** `src/main/db.ts` (`closeDataset`), `src/renderer/src/App.tsx` · **Test:** `scripts/smoke-workspace.mts`

#### Scenario: User closes a dataset
- **WHEN** the user closes a dataset
- **THEN** it disappears from the sidebar
- **AND** its calculated fields, cleaning steps and Explore chart are forgotten
- **AND** its pins remain on the dashboard and say which file to open

### Requirement: Known limitation: CSV cancel
Cancelling a CSV import SHALL free the app at once, but DuckDB keeps scanning in the background until type detection ends, then discards the result.

**ID:** REQ-IMP-017 · **Status:** Limitation · **Source:** `README.md` (Known limitations) · **Test:** `scripts/test-import-cancel.mts`

#### Scenario: User cancels a CSV import
- **WHEN** the user cancels a CSV import
- **THEN** the app is free at once
- **AND** DuckDB keeps scanning in the background until type detection ends, then discards the result

#### Scenario: User quits during the background scan
- **WHEN** the user quits while DuckDB is still scanning after a cancel
- **THEN** the process can end with a native crash code (documented)
