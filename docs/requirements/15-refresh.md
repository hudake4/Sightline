# 15 · Refresh

Area prefix: `REQ-RFR`. Introduced by issue #50. `src/main/refresh.ts`, `src/shared/refresh.ts`, `src/renderer/src/App.tsx` (`refresh`).

## Requirements

### Requirement: Which datasets can refresh
The app SHALL offer **Refresh** (the ↻ button beside a dataset, and a command-palette entry) for a dataset read from a file on this computer, from an `https://` address (downloaded again) or from a database table (read again).

**ID:** REQ-RFR-001 · **Source:** `src/shared/refresh.ts` (`refreshSource`, `canRefresh`) · **Test:** `scripts/test-refresh-helpers.mts`

#### Scenario: Dataset can be refreshed
- **WHEN** a dataset was read from a file on this computer, from an `https://` address or from a database table
- **THEN** the ↻ button and a command-palette entry offer Refresh

#### Scenario: Dataset cannot be refreshed
- **WHEN** a dataset is a join, a saved SQL result, or from any other kind of source
- **THEN** it has no Refresh button
- **AND** the reason is given if refresh is requested (for a join: refresh the files it was built from, then close the join and create it again)

### Requirement: Same dataset, new data
The app SHALL re-read the source into the same dataset id so the open tab, Explore chart, filters, calculated fields, dashboard (pins, layout, dashboard filters) and the workspace's saved state stay as they were.

**ID:** REQ-RFR-002 · **Source:** `src/main/refresh.ts`, `src/main/db.ts` (`replaceId`) · **Test:** `scripts/test-refresh.mts`

#### Scenario: User refreshes a dataset
- **WHEN** the user refreshes a dataset
- **THEN** the source is re-read into the same dataset id
- **AND** the open tab, Explore chart, filters, calculated fields, dashboard and the workspace's saved state stay as they were
- **AND** the dataset keeps its name

#### Scenario: Excel dataset
- **WHEN** an Excel dataset is refreshed
- **THEN** it is read again from the same worksheet and header row

#### Scenario: Source changes on disk
- **WHEN** the source file changes on disk
- **THEN** nothing happens until the user refreshes, because Refresh is never automatic (no file watcher)

### Requirement: All-or-nothing swap
The app SHALL build the new table next to the old one and swap it in only when complete.

**ID:** REQ-RFR-003 · **Source:** `src/main/db.ts`, `src/main/refresh.ts` · **Test:** `scripts/test-refresh.mts`, `scripts/test-refresh-integration.mts`

#### Scenario: Refresh fails or is cancelled
- **WHEN** the file is missing or unreadable, the download fails, the sheet is gone, the dataset was closed, or the user clicks **Cancel**
- **THEN** the old data is exactly as it was
- **AND** one readable message ends "The data on screen is unchanged."

### Requirement: Progress and Cancel
The app SHALL use the same progress panel and Cancel as opening a file (and, for a URL dataset, the download progress).

**ID:** REQ-RFR-004 · **Source:** `src/main/refreshIpc.ts` · **Test:** `scripts/test-refresh-integration.mts`, `scripts/capture-refresh.cjs`

#### Scenario: User refreshes
- **WHEN** a refresh runs
- **THEN** the same progress panel and Cancel as opening a file are shown
- **AND** for a URL dataset the download progress is shown too

### Requirement: One notice
The app SHALL report what happened in one notice: row counts before and after; columns added, removed or retyped; calculated fields that no longer work (with the reason); cleaning steps that no longer apply; the charts that used removed columns; dashboard filters now ignored; and joined datasets now out of date.

**ID:** REQ-RFR-005 · **Source:** `src/shared/refresh.ts` (`summarizeRefresh`) · **Test:** `scripts/test-refresh-helpers.mts`

#### Scenario: Refresh finishes
- **WHEN** a refresh finishes
- **THEN** one notice reports row counts before and after; columns added, removed or retyped; calculated fields that no longer work (with the reason); cleaning steps that no longer apply; the charts that used removed columns; dashboard filters now ignored; and joined datasets now out of date

### Requirement: Removed columns stay visible
The app SHALL draw a chart that used a removed column from what is left (a missing measure becomes a row count) and say which columns it lost, in Explore and on each dashboard card, without changing the pin.

**ID:** REQ-RFR-006 · **Source:** `src/shared/refresh.ts` (`fitSpecToColumns`) · **Test:** `scripts/test-refresh-helpers.mts`, `scripts/capture-refresh.cjs`

#### Scenario: Chart used a column the refresh removed
- **WHEN** a refresh removes a column a chart used
- **THEN** the chart is drawn from what is left, and a missing measure becomes a row count
- **AND** the lost columns are named in Explore and on each dashboard card
- **AND** the pin is not changed

### Requirement: Calculated fields, cleaning and codes
The app SHALL re-apply cleaning steps first and then each calculated field one by one (a field that cannot be applied is reported and dropped, the others keep working), and SHALL derive the text-as-number codes again from the new data.

**ID:** REQ-RFR-007 · **Source:** `src/main/refresh.ts` · **Test:** `scripts/test-refresh.mts`

#### Scenario: Refresh completes
- **WHEN** a refresh completes
- **THEN** cleaning steps are re-applied first, then each calculated field one by one
- **AND** a field that cannot be applied is reported and dropped while the others keep working
- **AND** the text-as-number codes are derived again from the new data

### Requirement: Sorted bar charts stay sorted
The app SHALL keep a bar chart's sort across a refresh; new categories appear in the chosen order.

**ID:** REQ-RFR-008 · **Source:** `src/shared/barSort.ts` · **Test:** `scripts/test-refresh-integration.mts`

#### Scenario: Sorted bar chart is refreshed
- **WHEN** a sorted bar chart's dataset is refreshed
- **THEN** the sort is kept
- **AND** new categories appear in the chosen order

### Requirement: No double refresh
The app SHALL refuse a second refresh of a dataset already being refreshed, and SHALL NOT start one while an import is running.

**ID:** REQ-RFR-009 · **Source:** `src/main/refresh.ts` (`running`) · **Test:** `scripts/test-refresh.mts`

#### Scenario: Refresh is requested while busy
- **WHEN** a refresh is requested for a dataset already being refreshed, or while an import is running
- **THEN** it is refused or not started

### Requirement: Views are refreshed
The app SHALL remount the Data, Profile and Insights views of a refreshed dataset and drop its older Explore undo steps, which may name columns the file no longer has.

**ID:** REQ-RFR-010 · **Source:** `src/renderer/src/App.tsx` · **Test:** `scripts/capture-refresh.cjs`

#### Scenario: Dataset is refreshed
- **WHEN** a dataset is refreshed
- **THEN** its Data, Profile and Insights views are remounted
- **AND** its older Explore undo steps are dropped, because they may name columns the file no longer has

### Requirement: Refresh and joins
Refreshing an input of a join SHALL NOT rebuild the join; the notice SHALL list the joins that were built, directly or through other joins, from the refreshed dataset.

**ID:** REQ-RFR-011 · **Source:** `src/shared/refresh.ts` (`staleJoins`) · **Test:** `scripts/test-refresh-helpers.mts`

#### Scenario: Input of a join is refreshed
- **WHEN** an input of a join is refreshed
- **THEN** the join is not rebuilt
- **AND** the notice lists the joins built from the refreshed dataset, directly or through other joins
