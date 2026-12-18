# 04 · Data and Profile tabs

Area prefixes: `REQ-DATA` (Data tab) and `REQ-PRO` (Profile tab).

## Data tab

### Requirement: Paged view of all rows
The app SHALL show every row of the active dataset, 100 rows per page.

**ID:** REQ-DATA-001 · **Source:** `src/main/db.ts` (`dataPage`, `DATA_PAGE_DEFAULT`, `DATA_PAGE_MAX`) · **Test:** `scripts/test-data-page.mts`

#### Scenario: User opens the Data tab
- **WHEN** the user opens the Data tab
- **THEN** the first 100 rows are shown
- **AND** the total row count is shown

#### Scenario: Larger page requested
- **WHEN** a request asks for more than 500 rows per page
- **THEN** the value is capped at 500

### Requirement: Sorting
The app SHALL sort by a column when its header is clicked, cycling ascending, descending and off.

**ID:** REQ-DATA-002 · **Source:** `src/main/db.ts` (`dataPage`) · **Test:** `scripts/test-data-page.mts`, `scripts/capture-data.cjs`

#### Scenario: User sorts a column
- **WHEN** the user clicks a column header repeatedly
- **THEN** the sort cycles ascending, descending and off

#### Scenario: Sort order details
- **WHEN** a column is sorted
- **THEN** empty values always come last
- **AND** text sorts ignoring case
- **AND** ties are broken by every column in order, so equal keys come out in the same order and pages never overlap or skip rows

#### Scenario: Unknown column
- **WHEN** a sort names an unknown column
- **THEN** it is refused

### Requirement: Search
The app SHALL search every shown column at once.

**ID:** REQ-DATA-003 · **Source:** `src/main/db.ts` (`dataPage`, `DATA_SEARCH_MAX`) · **Test:** `scripts/test-data-page.mts`

#### Scenario: User searches
- **WHEN** the user types search text
- **THEN** the match ignores case
- **AND** the text is trimmed, limited to 200 characters and treated literally (`%`, `_` and `\` are ordinary characters)
- **AND** the total reflects the matching rows

#### Scenario: Search finds nothing
- **WHEN** no row matches
- **THEN** an empty-result message is shown

### Requirement: Paging
The app SHALL page with Previous / Next and let the user jump to a page number.

**ID:** REQ-DATA-004 · **Source:** `src/renderer/src/components/DataView.tsx` · **Test:** `scripts/capture-data.cjs`

#### Scenario: User jumps to a page
- **WHEN** the user enters a page number outside the available pages
- **THEN** the jump clamps to the available pages

### Requirement: Column layout
The app SHALL let the user resize a column by dragging its header edge, and hide columns, pin columns and use compact rows from a Columns menu.

**ID:** REQ-DATA-005 · **Source:** `src/renderer/src/components/DataView.tsx`, `src/renderer/src/components/DataColumnsMenu.tsx`, `src/renderer/src/lib/dataColumns.ts` · **Test:** `src/renderer/src/lib/dataColumns.test.ts`, `scripts/capture-data.cjs`

#### Scenario: User hides a column
- **WHEN** the user hides a column and then pages or searches
- **THEN** the column stays hidden

#### Scenario: User pins a column
- **WHEN** the user pins a column and scrolls sideways
- **THEN** the pinned column stays visible

### Requirement: Which columns appear
The Data tab SHALL show the imported columns and calculated fields, and SHALL leave out the automatic *Text as numbers* columns.

**ID:** REQ-DATA-006 · **Source:** `src/main/db.ts` (`dataPage`) · **Test:** `scripts/smoke-codes.mts`

#### Scenario: Dataset has calculated fields and codes
- **WHEN** the user opens the Data tab on a dataset with calculated fields and automatic codes
- **THEN** the imported columns and calculated fields are shown
- **AND** the automatic *Text as numbers* columns are not

### Requirement: Hostile input
The app SHALL treat column names and search text containing quotes or SQL fragments as plain text.

**ID:** REQ-DATA-007 · **Source:** `src/main/db.ts` (`ident`, `lit`) · **Test:** `scripts/test-data-page.mts`

#### Scenario: Search text contains SQL
- **WHEN** a column name or the search text contains quotes or SQL fragments
- **THEN** it is treated as plain text

## Profile tab

### Requirement: Per-column summary
The app SHALL show, for every column except the automatic codes: its type, number of values, missing values, distinct values and a distribution.

**ID:** REQ-PRO-001 · **Source:** `src/main/db.ts` (`profile`, `profileColumn`) · **Test:** `scripts/smoke-db.mts`

#### Scenario: User opens the Profile tab
- **WHEN** the user opens the Profile tab
- **THEN** every column except the automatic codes shows its type, number of values, missing values, distinct values and a distribution

### Requirement: Numeric columns
The app SHALL show minimum, maximum, mean, standard deviation, quartiles, median, a histogram, and the number of outliers (values beyond 1.5 × the interquartile range).

**ID:** REQ-PRO-002 · **Source:** `src/main/db.ts` (`profileColumn`) · **Test:** `scripts/smoke-db.mts`

#### Scenario: Profile of a numeric column
- **WHEN** the Profile tab shows a numeric column
- **THEN** it shows the minimum, maximum, mean, standard deviation, quartiles, median, a histogram and the number of outliers (values beyond 1.5 × the interquartile range)

### Requirement: Date and text columns
The app SHALL show the earliest and latest value of a date column, and the 8 most common values (with counts) of a text or boolean column.

**ID:** REQ-PRO-003 · **Source:** `src/main/db.ts` (`profileColumn`, `MAX_PROFILE_TOP`) · **Test:** `scripts/smoke-db.mts`

#### Scenario: Profile of a date column
- **WHEN** the Profile tab shows a date column
- **THEN** it shows the earliest and latest value

#### Scenario: Profile of a text or boolean column
- **WHEN** the Profile tab shows a text or boolean column
- **THEN** it shows the 8 most common values with counts

### Requirement: Duplicate rows
The app SHALL report how many rows are exact copies of another row, treating empty values as equal.

**ID:** REQ-PRO-004 · **Source:** `src/main/db.ts` (`profile`) · **Test:** `scripts/smoke-db.mts`

#### Scenario: Dataset has duplicate rows
- **WHEN** the Profile tab is shown for a dataset with exact copies of rows
- **THEN** it reports how many rows are copies of another row, with empty values counted as equal

### Requirement: Caching
The app SHALL compute a dataset's profile once and reuse it until the data changes (refresh, calculated field edit, cleaning).

**ID:** REQ-PRO-005 · **Source:** `src/main/db.ts` (`ds.profile`), `src/main/calcFields.ts` (`rebuild`) · **Test:** `scripts/smoke-db.mts`

#### Scenario: Profile is requested again
- **WHEN** the profile is requested again and the data has not changed
- **THEN** the stored profile is reused

#### Scenario: Data changes
- **WHEN** the data changes through a refresh, a calculated field edit or cleaning
- **THEN** the profile is computed again

### Requirement: Jump to a chart
The app SHALL let the user open a chart of a column from the Profile tab: a histogram for a numeric column, a count-by-value bar chart for any other.

**ID:** REQ-PRO-006 · **Source:** `src/renderer/src/App.tsx` (`ProfileView` `onExplore`) · **Test:** `src/renderer/src/App.test.tsx`

#### Scenario: User opens a chart from a column
- **WHEN** the user opens a chart of a column from the Profile tab
- **THEN** the Explore tab opens with that chart
- **AND** the chart is a histogram for a numeric column and a count-by-value bar chart for any other

### Requirement: Rearrange the column cards
The app SHALL let the user put the Profile tab's column cards in any order, by dragging a card's handle onto another card or by moving it with the arrow keys, and SHALL remember the order for that file.

**ID:** REQ-PRO-007 · **Source:** `src/renderer/src/components/ProfileView.tsx`, `src/renderer/src/lib/profileOrder.ts` · **Test:** `src/renderer/src/components/ProfileView.test.tsx`, `src/renderer/src/lib/profileOrder.test.ts`

#### Scenario: User drags a card
- **WHEN** the user drags a card's handle over the left or right half of another card and drops it
- **THEN** the dragged card moves to just before or just after that card
- **AND** a marker at the card's edge shows where it would land while dragging

#### Scenario: User moves a card with the keyboard
- **WHEN** the user focuses a card's handle and presses an arrow key
- **THEN** the card moves one place earlier (left or up) or later (right or down), stopping at either end
- **AND** the handle keeps keyboard focus
- **AND** the new position is announced to screen readers

#### Scenario: Order is remembered
- **WHEN** the user has rearranged the cards and opens the same file's Profile tab again, in this or a later session
- **THEN** the cards are in the order the user gave them
- **AND** a column added since is shown after the others, and a column that is gone is left out

#### Scenario: User resets the order
- **WHEN** the cards are not in the order of the file's columns and the user chooses *Reset card order*
- **THEN** the cards go back to the order of the file's columns
- **AND** the button is shown only while the order differs
