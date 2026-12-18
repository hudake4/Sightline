# 13 · Exporting

Area prefix: `REQ-OUT`. Data exports are in `src/main/exportData.ts` and `exportIpc.ts`; dashboard exports in `exportDashboard.ts`, `exportDashboardIpc.ts` and `src/shared/dashboardSnapshot.ts`.

## Data exports

### Requirement: What can be exported
The app SHALL export: the current chart's result (the rows and headings of its Table view) as CSV or Excel; the active dataset's rows that pass the chart's filters (imported columns and calculated fields, original types, no automatic codes) as CSV or Excel; the Insights findings as CSV; and a SQL query's full result as CSV or Excel.

**ID:** REQ-OUT-001 · **Source:** `src/main/exportData.ts`, `src/renderer/src/components/ExportMenu.tsx` · **Test:** `scripts/test-export.mts`, `scripts/capture-export.cjs`

#### Scenario: User exports a chart result
- **WHEN** the user exports the current chart's result as CSV or Excel
- **THEN** a code from *Text as numbers* is saved as its label
- **AND** every column is named as in the table
- **AND** the export holds all of the result (a bar chart's top categories, a scatter plot's sampled points), not only the 500 rows the Table view lists

#### Scenario: Numbers keep precision
- **WHEN** numbers are exported
- **THEN** they keep their precision, trimmed to 15 digits

#### Scenario: Forecast
- **WHEN** the chart has a forecast
- **THEN** a forecast can be added to the export, marked *Forecast*

#### Scenario: User exports dataset rows, findings or a query result
- **WHEN** the user exports the active dataset's rows, the Insights findings, or a SQL query's full result
- **THEN** the dataset export has the rows that pass the chart's filters with imported columns and calculated fields in original types and no automatic codes, in CSV or Excel
- **AND** the findings are exported as CSV
- **AND** the SQL result is exported in full as CSV or Excel

### Requirement: The user chooses the location
The app SHALL obtain every export location from a native save dialog; the window SHALL only say what to export and in which format, never where to write.

**ID:** REQ-OUT-002 · **Source:** `src/main/exportIpc.ts`, `src/main/exportDashboardIpc.ts` · **Test:** `scripts/test-export.mts`, `scripts/test-dashboard-export.mts`

#### Scenario: User cancels the save dialog
- **WHEN** the user cancels the save dialog
- **THEN** the export reports "canceled"
- **AND** nothing is written

### Requirement: Safe writing
The app SHALL write a file under a temporary name and rename it when complete, so a failure (a read-only folder, a file open in Excel) leaves the old file untouched, and SHALL show success or failure under the chart header or the findings filters.

**ID:** REQ-OUT-003 · **Source:** `src/main/exportData.ts` (`atomic`) · **Test:** `scripts/test-export.mts`

#### Scenario: Export fails
- **WHEN** an export fails, for example into a read-only folder or onto a file open in Excel
- **THEN** the old file is untouched
- **AND** the failure is shown under the chart header or the findings filters

#### Scenario: Export succeeds
- **WHEN** an export succeeds
- **THEN** success is shown under the chart header or the findings filters

### Requirement: CSV format
The app SHALL write CSV as UTF-8 with a byte order mark, quote fields containing commas, quotes or line breaks, write a missing value as an empty field, and write dates as `YYYY-MM-DD`.

**ID:** REQ-OUT-004 · **Source:** `src/main/exportData.ts` · **Test:** `scripts/test-export.mts`

#### Scenario: User exports CSV
- **WHEN** the user exports CSV
- **THEN** the file is UTF-8 with a byte order mark
- **AND** fields containing commas, quotes or line breaks are quoted
- **AND** a missing value is an empty field
- **AND** dates are written as `YYYY-MM-DD`

### Requirement: Excel format
The app SHALL write Excel as one sheet with a bold, frozen header row, keeping numbers, dates and booleans typed.

**ID:** REQ-OUT-005 · **Source:** `src/main/exportData.ts` (`XLSX_MAX_ROWS`, `XLSX_MAX_CELL_CHARS`) · **Test:** `scripts/test-export.mts` (`EXPORT_BIG=1` adds a 1.1M-row run)

#### Scenario: User exports Excel
- **WHEN** the user exports Excel
- **THEN** the file has one sheet with a bold, frozen header row
- **AND** numbers, dates and booleans stay typed

#### Scenario: Dataset exceeds a sheet
- **WHEN** a dataset has more rows than a sheet holds (1,048,576)
- **THEN** it is cut after 1,048,575 data rows
- **AND** the message says how many were written and that CSV has them all

#### Scenario: Cell values Excel cannot hold
- **WHEN** a cell has text over 32,767 characters, control characters Excel cannot store, or a date before 1900
- **THEN** the text is shortened and counted in the message
- **AND** the control characters are removed
- **AND** the date is kept as text

### Requirement: Streaming
The app SHALL stream data-row exports so a large dataset is never held in memory at once.

**ID:** REQ-OUT-006 · **Source:** `src/main/db.ts` (`runStream`), `src/main/exportData.ts` · **Test:** `scripts/test-export.mts`

#### Scenario: Large dataset is exported
- **WHEN** a large dataset is exported
- **THEN** CSV goes through DuckDB `COPY … TO`
- **AND** Excel is written row by row from a streamed query
- **AND** a million rows takes roughly ten seconds

### Requirement: Spreadsheet formula injection
The app SHALL prevent a cell that starts with `=`, `+`, `-`, `@`, a tab or a carriage return from running as a formula.

**ID:** REQ-OUT-007 · **Source:** `src/main/exportData.ts` (`FORMULA_START`, `neutralize`) · **Test:** `scripts/test-export.mts`

#### Scenario: CSV text starts with a formula character
- **WHEN** CSV text, headings included, starts with `=`, `+`, `-`, `@`, a tab or a carriage return
- **THEN** it gets a leading apostrophe (`=1+1` becomes `'=1+1`)

#### Scenario: Numbers, dates and booleans
- **WHEN** a value is a number, date or boolean
- **THEN** it is never changed

#### Scenario: Excel text starts with a formula character
- **WHEN** Excel text starts with such a character
- **THEN** it is stored as a string cell

## Dashboard exports

### Requirement: Dashboard formats
The app SHALL export the dashboard as PDF, PNG or HTML from the dashboard's Export menu.

**ID:** REQ-OUT-010 · **Source:** `src/main/index.ts` (`export-pdf`), `src/main/exportDashboardIpc.ts` · **Test:** `scripts/test-dashboard-export.mts`, `scripts/capture-dashboard-export.cjs`

#### Scenario: User exports the dashboard
- **WHEN** the user exports the dashboard as PDF, PNG or HTML
- **THEN** all three follow the on-screen layout in a light theme whatever the app theme
- **AND** the editing controls are left out
- **AND** a card in Table view is exported as its chart

#### Scenario: Dashboard filters are active
- **WHEN** dashboard filters are active
- **THEN** a `Dashboard filters: …` line is included

### Requirement: PDF
The app SHALL write the PDF on A4 landscape pages and never split a card across pages.

**ID:** REQ-OUT-011 · **Source:** `src/main/index.ts`, `src/main/exportDashboard.ts` (`withPaper`) · **Test:** `scripts/test-dashboard-export.mts`, `scripts/capture-dashboard.cjs`

#### Scenario: User exports a PDF
- **WHEN** the user exports a PDF
- **THEN** the pages are A4 landscape and no card is split across pages

#### Scenario: Dashboard is captured for paper
- **WHEN** the dashboard is captured
- **THEN** it is re-rendered for paper (page width, light theme, no animation)
- **AND** it is put back in every case, including a failed print or write

### Requirement: PNG
The app SHALL write one PNG of the whole dashboard at the paper width, at 2× and full height.

**ID:** REQ-OUT-012 · **Source:** `src/shared/dashboardSnapshot.ts`, `src/main/exportDashboard.ts` · **Test:** `scripts/test-dashboard-export.mts`, `scripts/capture-dashboard-export.cjs` (`SIGHTLINE_CAPTURE_STRESS=1`)

#### Scenario: Dashboard is very tall
- **WHEN** a dashboard is so tall that 2× would pass 16,384 pixels
- **THEN** it is saved at a lower scale (down to 0.5×)
- **AND** the status line says so

#### Scenario: Dashboard is too tall even at 0.5×
- **WHEN** the dashboard is taller than the lowest scale allows
- **THEN** the user is told to use HTML or PDF

### Requirement: HTML
The app SHALL write the HTML export as one self-contained file with inline styles, every chart as a `data:` image, no script and nothing loaded from elsewhere, so it opens offline.

**ID:** REQ-OUT-013 · **Source:** `src/shared/dashboardSnapshot.ts`, `src/main/exportDashboard.ts` · **Test:** `scripts/test-dashboard-export.mts`

#### Scenario: Text in the HTML
- **WHEN** the HTML is written
- **THEN** titles, text blocks and filter values are HTML-escaped
- **AND** a very long card title is cut with an ellipsis as on screen

### Requirement: Snapshot validation
The app SHALL validate the snapshot the window sends before writing it: at most 500 items, images only `data:image/png` or `data:image/jpeg` base64 within size limits, control characters stripped.

**ID:** REQ-OUT-014 · **Source:** `src/shared/dashboardSnapshot.ts` · **Test:** `scripts/test-dashboard-export.mts`

#### Scenario: Window sends a snapshot
- **WHEN** the window sends a snapshot to be written
- **THEN** it has at most 500 items
- **AND** images are only `data:image/png` or `data:image/jpeg` base64 within size limits
- **AND** control characters are stripped

### Requirement: Overlays in exports
The app SHALL draw trend lines, reference lines and forecasts in dashboard cards and in the PNG, HTML and PDF exports.

**ID:** REQ-OUT-015 · **Source:** `src/renderer/src/lib/snapshotDom.ts` · **Test:** `scripts/capture-overlays.cjs`

#### Scenario: Chart has overlays
- **WHEN** a chart has trend lines, reference lines or forecasts
- **THEN** they are drawn in dashboard cards and in the PNG, HTML and PDF exports

### Requirement: Chart picture
The app SHALL let the user save the current Explore chart as a PNG.

**ID:** REQ-OUT-016 · **Source:** `src/renderer/src/components/ChartView.tsx` (`ChartHandle.png`) · **Test:** `src/renderer/src/components/ChartView.test.tsx`

#### Scenario: User saves the chart picture
- **WHEN** the user saves the current Explore chart as a PNG
- **THEN** a PNG of the chart is written
