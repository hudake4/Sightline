# 04 · Data and Profile tabs

Area prefixes: `REQ-DATA` (Data tab) and `REQ-PRO` (Profile tab).

## Data tab

## REQ-DATA-001 · Paged view of all rows
The system shall show every row of the active dataset, 100 rows per page.
- **Acceptance:** a request may ask for up to 500 rows per page; a larger value is capped at 500; the total row count is shown.
- **Source:** `src/main/db.ts` (`dataPage`, `DATA_PAGE_DEFAULT`, `DATA_PAGE_MAX`) · **Test:** `scripts/test-data-page.mts`

## REQ-DATA-002 · Sorting
The system shall sort by a column when its header is clicked, cycling ascending, descending and off.
- **Acceptance:** empty values always come last; text sorts ignoring case; ties are broken by every column in order so equal keys come out in the same order and pages never overlap or skip rows; an unknown column is refused.
- **Source:** `src/main/db.ts` (`dataPage`) · **Test:** `scripts/test-data-page.mts`, `scripts/capture-data.cjs`

## REQ-DATA-003 · Search
The system shall search every shown column at once.
- **Acceptance:** the match ignores case; the search text is trimmed, limited to 200 characters and treated literally (`%`, `_` and `\` are ordinary characters); the total reflects the matching rows; an empty result has its own message.
- **Source:** `src/main/db.ts` (`dataPage`, `DATA_SEARCH_MAX`) · **Test:** `scripts/test-data-page.mts`

## REQ-DATA-004 · Paging
The system shall page with Previous / Next and let the user jump to a page number.
- **Acceptance:** the jump clamps to the available pages.
- **Source:** `src/renderer/src/components/DataView.tsx` · **Test:** `scripts/capture-data.cjs`

## REQ-DATA-005 · Column layout
The system shall let the user resize a column by dragging its header edge, and hide columns, pin columns and use compact rows from a Columns menu.
- **Acceptance:** a hidden column stays hidden while paging and searching; a pinned column stays visible while scrolling sideways.
- **Source:** `src/renderer/src/components/DataView.tsx`, `src/renderer/src/components/DataColumnsMenu.tsx`, `src/renderer/src/lib/dataColumns.ts` · **Test:** `src/renderer/src/lib/dataColumns.test.ts`, `scripts/capture-data.cjs`

## REQ-DATA-006 · Which columns appear
The Data tab shall show the imported columns and calculated fields, and shall leave out the automatic *Text as numbers* columns.
- **Source:** `src/main/db.ts` (`dataPage`) · **Test:** `scripts/smoke-codes.mts`

## REQ-DATA-007 · Hostile input
The system shall treat column names and search text containing quotes or SQL fragments as plain text.
- **Source:** `src/main/db.ts` (`ident`, `lit`) · **Test:** `scripts/test-data-page.mts`

## Profile tab

## REQ-PRO-001 · Per-column summary
The system shall show, for every column except the automatic codes: its type, number of values, missing values, distinct values and a distribution.
- **Source:** `src/main/db.ts` (`profile`, `profileColumn`) · **Test:** `scripts/smoke-db.mts`

## REQ-PRO-002 · Numeric columns
The system shall show minimum, maximum, mean, standard deviation, quartiles, median, a histogram, and the number of outliers (values beyond 1.5 × the interquartile range).
- **Source:** `src/main/db.ts` (`profileColumn`) · **Test:** `scripts/smoke-db.mts`

## REQ-PRO-003 · Date and text columns
The system shall show the earliest and latest value of a date column, and the 8 most common values (with counts) of a text or boolean column.
- **Source:** `src/main/db.ts` (`profileColumn`, `MAX_PROFILE_TOP`) · **Test:** `scripts/smoke-db.mts`

## REQ-PRO-004 · Duplicate rows
The system shall report how many rows are exact copies of another row, treating empty values as equal.
- **Source:** `src/main/db.ts` (`profile`) · **Test:** `scripts/smoke-db.mts`

## REQ-PRO-005 · Caching
The system shall compute a dataset's profile once and reuse it until the data changes (refresh, calculated field edit, cleaning).
- **Source:** `src/main/db.ts` (`ds.profile`), `src/main/calcFields.ts` (`rebuild`) · **Test:** `scripts/smoke-db.mts`

## REQ-PRO-006 · Jump to a chart
The system shall let the user open a chart of a column from the Profile tab: a histogram for a numeric column, a count-by-value bar chart for any other.
- **Acceptance:** the Explore tab opens with that chart.
- **Source:** `src/renderer/src/App.tsx` (`ProfileView` `onExplore`) · **Test:** manual
