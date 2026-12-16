# 15 · Refresh

Area prefix: `REQ-RFR`. Introduced by issue #50. `src/main/refresh.ts`, `src/shared/refresh.ts`, `src/renderer/src/App.tsx` (`refresh`).

## REQ-RFR-001 · Which datasets can refresh
The system shall offer **Refresh** (the ↻ button beside a dataset, and a command-palette entry) for a dataset read from a file on this computer, from an `https://` address (downloaded again) or from a database table (read again).
- **Acceptance:** a joined dataset, a saved SQL result and a dataset from any other kind of source has no button; the reason is given if refresh is requested (for a join: refresh the files it was built from, then create the join again).
- **Source:** `src/shared/refresh.ts` (`refreshSource`, `canRefresh`) · **Test:** `scripts/test-refresh-helpers.mts`

## REQ-RFR-002 · Same dataset, new data
The system shall re-read the source into the same dataset id so the open tab, Explore chart, filters, calculated fields, dashboard (pins, layout, dashboard filters) and the workspace's saved state stay as they were.
- **Acceptance:** an Excel dataset is read again from the same worksheet and header row; the dataset keeps its name; Refresh is never automatic (no file watcher).
- **Source:** `src/main/refresh.ts`, `src/main/db.ts` (`replaceId`) · **Test:** `scripts/test-refresh.mts`

## REQ-RFR-003 · All-or-nothing swap
The system shall build the new table next to the old one and swap it in only when complete.
- **Acceptance:** a missing or unreadable file, a failed download, a sheet that is gone, a closed dataset, or **Cancel** leaves the old data exactly as it was, with one readable message that ends "The data on screen is unchanged."
- **Source:** `src/main/db.ts`, `src/main/refresh.ts` · **Test:** `scripts/test-refresh.mts`, `scripts/test-refresh-integration.mts`

## REQ-RFR-004 · Progress and Cancel
The system shall use the same progress panel and Cancel as opening a file (and, for a URL dataset, the download progress).
- **Source:** `src/main/refreshIpc.ts` · **Test:** `scripts/test-refresh-integration.mts`, `scripts/capture-refresh.cjs`

## REQ-RFR-005 · One notice
The system shall report what happened in one notice: row counts before and after; columns added, removed or retyped; calculated fields that no longer work (with the reason); cleaning steps that no longer apply; the charts that used removed columns; dashboard filters now ignored; and joined datasets now out of date.
- **Source:** `src/shared/refresh.ts` (`summarizeRefresh`) · **Test:** `scripts/test-refresh-helpers.mts`

## REQ-RFR-006 · Removed columns stay visible
The system shall draw a chart that used a removed column from what is left (a missing measure becomes a row count) and say which columns it lost, in Explore and on each dashboard card, without changing the pin.
- **Source:** `src/shared/refresh.ts` (`fitSpecToColumns`) · **Test:** `scripts/test-refresh-helpers.mts`, `scripts/capture-refresh.cjs`

## REQ-RFR-007 · Calculated fields, cleaning and codes
The system shall re-apply cleaning steps first and then each calculated field one by one (a field that cannot be applied is reported and dropped, the others keep working), and shall derive the text-as-number codes again from the new data.
- **Source:** `src/main/refresh.ts` · **Test:** `scripts/test-refresh.mts`

## REQ-RFR-008 · Sorted bar charts stay sorted
The system shall keep a bar chart's sort across a refresh; new categories appear in the chosen order.
- **Source:** `src/shared/barSort.ts` · **Test:** `scripts/test-refresh-integration.mts`

## REQ-RFR-009 · No double refresh
The system shall refuse a second refresh of a dataset already being refreshed, and shall not start one while an import is running.
- **Source:** `src/main/refresh.ts` (`running`) · **Test:** `scripts/test-refresh.mts`

## REQ-RFR-010 · Views are refreshed
The system shall remount the Data, Profile and Insights views of a refreshed dataset and drop its older Explore undo steps, which may name columns the file no longer has.
- **Source:** `src/renderer/src/App.tsx` · **Test:** `scripts/capture-refresh.cjs`

## REQ-RFR-011 · Refresh and joins
Refreshing an input of a join shall not rebuild the join; the notice lists the joins that were built, directly or through other joins, from the refreshed dataset.
- **Source:** `src/shared/refresh.ts` (`staleJoins`) · **Test:** `scripts/test-refresh-helpers.mts`
