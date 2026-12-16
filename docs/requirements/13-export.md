# 13 · Exporting

Area prefix: `REQ-OUT`. Data exports are in `src/main/exportData.ts` and `exportIpc.ts`; dashboard exports in `exportDashboard.ts`, `exportDashboardIpc.ts` and `src/shared/dashboardSnapshot.ts`.

## Data exports

## REQ-OUT-001 · What can be exported
The system shall export: the current chart's result (the rows and headings of its Table view) as CSV or Excel; the active dataset's rows that pass the chart's filters (imported columns and calculated fields, original types, no automatic codes) as CSV or Excel; the Insights findings as CSV; and a SQL query's full result as CSV or Excel.
- **Acceptance:** a code from *Text as numbers* is saved as its label; every column is named as in the table; numbers keep their precision, trimmed to 15 digits; the chart result holds all of the result (a bar chart's top categories, a scatter plot's sampled points), not only the 500 rows the Table view lists; a forecast can be added, marked *Forecast*.
- **Source:** `src/main/exportData.ts`, `src/renderer/src/components/ExportMenu.tsx` · **Test:** `scripts/test-export.mts`, `scripts/capture-export.cjs`

## REQ-OUT-002 · The user chooses the location
The system shall obtain every export location from a native save dialog; the window shall only say what to export and in which format, never where to write.
- **Acceptance:** a cancelled dialog reports "canceled" and writes nothing.
- **Source:** `src/main/exportIpc.ts`, `src/main/exportDashboardIpc.ts` · **Test:** `scripts/test-export.mts`, `scripts/test-dashboard-export.mts`

## REQ-OUT-003 · Safe writing
The system shall write a file under a temporary name and rename it when complete, so a failure (a read-only folder, a file open in Excel) leaves the old file untouched, and shall show success or failure under the chart header or the findings filters.
- **Source:** `src/main/exportData.ts` (`atomic`) · **Test:** `scripts/test-export.mts`

## REQ-OUT-004 · CSV format
The system shall write CSV as UTF-8 with a byte order mark, quote fields containing commas, quotes or line breaks, write a missing value as an empty field, and write dates as `YYYY-MM-DD`.
- **Source:** `src/main/exportData.ts` · **Test:** `scripts/test-export.mts`

## REQ-OUT-005 · Excel format
The system shall write Excel as one sheet with a bold, frozen header row, keeping numbers, dates and booleans typed.
- **Acceptance:** a sheet holds 1,048,576 rows, so a larger dataset is cut after 1,048,575 data rows and the message says how many were written and that CSV has them all; text over 32,767 characters is shortened and counted in the message; control characters Excel cannot store are removed; dates before 1900 are kept as text.
- **Source:** `src/main/exportData.ts` (`XLSX_MAX_ROWS`, `XLSX_MAX_CELL_CHARS`) · **Test:** `scripts/test-export.mts` (`EXPORT_BIG=1` adds a 1.1M-row run)

## REQ-OUT-006 · Streaming
The system shall stream data-row exports so a large dataset is never held in memory at once.
- **Acceptance:** CSV goes through DuckDB `COPY … TO`; Excel is written row by row from a streamed query; a million rows takes roughly ten seconds.
- **Source:** `src/main/db.ts` (`runStream`), `src/main/exportData.ts` · **Test:** `scripts/test-export.mts`

## REQ-OUT-007 · Spreadsheet formula injection
The system shall prevent a cell that starts with `=`, `+`, `-`, `@`, a tab or a carriage return from running as a formula.
- **Acceptance:** in CSV such text (headings included) gets a leading apostrophe (`=1+1` becomes `'=1+1`); numbers, dates and booleans are never changed; in Excel the text is stored as a string cell.
- **Source:** `src/main/exportData.ts` (`FORMULA_START`, `neutralize`) · **Test:** `scripts/test-export.mts`

## Dashboard exports

## REQ-OUT-010 · Dashboard formats
The system shall export the dashboard as PDF, PNG or HTML from the dashboard's Export menu.
- **Acceptance:** all three follow the on-screen layout in a light theme whatever the app theme, leave out the editing controls, include a `Dashboard filters: …` line when dashboard filters are active, and export a card in Table view as its chart.
- **Source:** `src/main/index.ts` (`export-pdf`), `src/main/exportDashboardIpc.ts` · **Test:** `scripts/test-dashboard-export.mts`, `scripts/capture-dashboard-export.cjs`

## REQ-OUT-011 · PDF
The system shall write the PDF on A4 landscape pages and never split a card across pages.
- **Acceptance:** the dashboard is re-rendered for paper (page width, light theme, no animation) while it is captured and is put back in every case, including a failed print or write.
- **Source:** `src/main/index.ts`, `src/main/exportDashboard.ts` (`withPaper`) · **Test:** `scripts/test-dashboard-export.mts`, `scripts/capture-dashboard.cjs`

## REQ-OUT-012 · PNG
The system shall write one PNG of the whole dashboard at the paper width, at 2× and full height.
- **Acceptance:** a dashboard so tall that 2× would pass 16,384 pixels is saved at a lower scale (down to 0.5×) and the status line says so; beyond that the user is told to use HTML or PDF.
- **Source:** `src/shared/dashboardSnapshot.ts`, `src/main/exportDashboard.ts` · **Test:** `scripts/test-dashboard-export.mts`, `scripts/capture-dashboard-export.cjs` (`SIGHTLINE_CAPTURE_STRESS=1`)

## REQ-OUT-013 · HTML
The system shall write the HTML export as one self-contained file with inline styles, every chart as a `data:` image, no script and nothing loaded from elsewhere, so it opens offline.
- **Acceptance:** titles, text blocks and filter values are HTML-escaped; a very long card title is cut with an ellipsis as on screen.
- **Source:** `src/shared/dashboardSnapshot.ts`, `src/main/exportDashboard.ts` · **Test:** `scripts/test-dashboard-export.mts`

## REQ-OUT-014 · Snapshot validation
The system shall validate the snapshot the window sends before writing it: at most 500 items, images only `data:image/png` or `data:image/jpeg` base64 within size limits, control characters stripped.
- **Source:** `src/shared/dashboardSnapshot.ts` · **Test:** `scripts/test-dashboard-export.mts`

## REQ-OUT-015 · Overlays in exports
The system shall draw trend lines, reference lines and forecasts in dashboard cards and in the PNG, HTML and PDF exports.
- **Source:** `src/renderer/src/lib/snapshotDom.ts` · **Test:** `scripts/capture-overlays.cjs`

## REQ-OUT-016 · Chart picture
The system shall let the user save the current Explore chart as a PNG.
- **Source:** `src/renderer/src/components/ChartView.tsx` (`ChartHandle.png`) · **Test:** manual
