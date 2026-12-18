# 05 · Explore (building a chart)

Area prefix: `REQ-EXP`. The chart types themselves are in [06](06-chart-types.md); exports in [13](13-export.md).

## Requirements

### Requirement: Field list and shelves
The app SHALL list the dataset's fields and let the user put them on the shelves of the chosen chart type (X, Y, Color, Size and the multi-field wells of the extended charts) by dragging, by choosing from a shelf's list, or by adding from the field list.

**ID:** REQ-EXP-001 · **Source:** `src/renderer/src/components/ExploreView.tsx` · **Test:** `scripts/test-chart-wells.mts`

#### Scenario: User drags a field
- **WHEN** the user drags a field over the shelves
- **THEN** each shelf shows what it accepts
- **AND** a field of the wrong kind is refused

#### Scenario: Single-field shelf is empty
- **WHEN** a single-field shelf is empty
- **THEN** it has a clear label (for example "Count of records" for Y)

### Requirement: Multi-field wells
The app SHALL draw a well that holds several fields as ordered chips with "move earlier" and "remove" buttons and an "+ Add field" list, and SHALL treat the order as meaningful (ring order, axis order, flow order).

**ID:** REQ-EXP-002 · **Source:** `src/renderer/src/components/ExploreView.tsx` (`MultiShelf`), `src/shared/charts/wells.ts` · **Test:** `scripts/test-chart-wells.mts`

#### Scenario: User fills a multi-field well
- **WHEN** a well holds several fields
- **THEN** they appear as ordered chips with "move earlier" and "remove" buttons and an "+ Add field" list

#### Scenario: User reorders fields
- **WHEN** the user moves a chip earlier
- **THEN** the chart uses the new order (ring order, axis order or flow order)

### Requirement: Switching chart type
The app SHALL keep every field choice the user made while switching chart types and draw only what the current type can use.

**ID:** REQ-EXP-003 · **Source:** `src/shared/charts/wells.ts` (`fitWells`) · **Test:** `scripts/test-chart-wells.mts`

#### Scenario: User switches to a chart type with different wells
- **WHEN** the user switches chart type
- **THEN** wells the chart lacks are cleared in the effective spec
- **AND** unknown, wrong-kind and repeated fields are dropped
- **AND** each well is capped at its maximum
- **AND** an empty Y makes the aggregate count
- **AND** wells with the same id carry over between charts

#### Scenario: User switches back
- **WHEN** the user switches back to the earlier chart type
- **THEN** the earlier choices are restored

### Requirement: Readiness and prompts
The app SHALL not query until the chart's required wells are filled, and SHALL show a one-line prompt saying what to choose.

**ID:** REQ-EXP-004 · **Source:** `src/shared/charts/wells.ts` (`wellsReady`), `src/renderer/src/components/ChartView.tsx` · **Test:** `scripts/test-chart-wells.mts`

#### Scenario: Required wells are empty
- **WHEN** a required well of the chart is not filled
- **THEN** no query runs
- **AND** a one-line prompt says what to choose

#### Scenario: When a chart is ready
- **WHEN** the chart is a map with a region field or a latitude and longitude pair, or any other extended chart with each well at its minimum
- **THEN** the chart is ready to query

### Requirement: Default chart
The app SHALL draw a sensible chart when a dataset first opens: a line over the first date field for the preferred measure; else a bar chart of the preferred measure by the first text field; else a histogram of a measure; else a count by the first text field.

**ID:** REQ-EXP-005 · **Source:** `src/renderer/src/lib/state.ts` (`defaultSpec`) · **Test:** `src/renderer/src/lib/dom.test.tsx`

#### Scenario: Dataset first opens
- **WHEN** a dataset first opens
- **THEN** the chart is a line over the first date field for the preferred measure if there is one
- **AND** otherwise a bar chart of the preferred measure by the first text field, else a histogram of a measure, else a count by the first text field

#### Scenario: Preferred measure
- **WHEN** the app picks the preferred measure
- **THEN** it is the first numeric field whose name suggests sales, revenue, amount, total, price, profit, cost or value, else the first numeric field
- **AND** identifier-like fields (`id`, `_id`) and codes are skipped

### Requirement: Aggregation
The app SHALL aggregate a measure by sum, average, minimum, maximum, median, count or distinct count.

**ID:** REQ-EXP-006 · **Source:** `src/main/db.ts` (`aggExpr`) · **Test:** `scripts/smoke-db.mts`

#### Scenario: Aggregate on a non-numeric field
- **WHEN** the user picks sum, average, minimum, maximum or median on a non-numeric field
- **THEN** the app gives a message

#### Scenario: No Y field
- **WHEN** no Y field is chosen
- **THEN** the aggregate is a row count

### Requirement: Date grouping
The app SHALL group a date field by year, quarter, month, week or day.

**ID:** REQ-EXP-007 · **Source:** `src/main/db.ts` (`binExpr`) · **Test:** `scripts/smoke-db.mts`

#### Scenario: User groups dates
- **WHEN** the user groups a date field
- **THEN** groups are labelled by the first day of the period (`YYYY-MM-DD`)

#### Scenario: Grouping is "none"
- **WHEN** the date grouping is "none"
- **THEN** it is read as month

### Requirement: Category limit
The app SHALL limit a category chart to a number of categories the user can set between 1 and 500 (default 30), and SHALL say when categories were cut.

**ID:** REQ-EXP-008 · **Source:** `src/main/db.ts` (`clampLimit`, `chart`) · **Test:** `scripts/smoke-db.mts`, `scripts/test-bar-sort.mts`

#### Scenario: Limit is out of range
- **WHEN** the limit is outside 1 to 500
- **THEN** it is clamped

#### Scenario: Categories were cut
- **WHEN** categories were cut by the limit
- **THEN** the row-count line notes the truncation

#### Scenario: Color split with a limit
- **WHEN** the chart has a color split
- **THEN** the top categories overall are kept so each series stays comparable

### Requirement: Color split
The app SHALL split a chart by a Color field, keeping the 7 largest series and folding the rest into "Other".

**ID:** REQ-EXP-009 · **Source:** `src/main/db.ts` (`colorExpr`, `MAX_COLOR_SERIES`), `src/renderer/src/lib/chartOption.ts` · **Test:** `scripts/smoke-db.mts`, `src/renderer/src/lib/chartOption.test.ts`

#### Scenario: User splits by a Color field
- **WHEN** the user splits a chart by a Color field
- **THEN** the 7 largest series are kept and the rest are folded into "Other"
- **AND** colors come from the user's palette and are stable per series

#### Scenario: Additive aggregate on a bar chart
- **WHEN** a bar chart uses sum, count or distinct count with a Color field
- **THEN** the series stack

### Requirement: Filters
The app SHALL let the user filter a chart on any field and stack filters.

**ID:** REQ-EXP-010 · **Source:** `src/main/db.ts` (`where`), `src/renderer/src/components/FilterBar.tsx` · **Test:** `scripts/smoke-db.mts`, `scripts/test-shared-filters.mts`

#### Scenario: "In" filter
- **WHEN** the user adds an "in" filter
- **THEN** it lists values, with `(null)` standing for empty
- **AND** an empty "in" list is ignored

#### Scenario: "Range" filter
- **WHEN** the user adds a "range" filter
- **THEN** it takes numeric or ISO-date bounds
- **AND** a filter on a date can match a date group

#### Scenario: Unknown field
- **WHEN** a filter names an unknown field
- **THEN** it is refused

#### Scenario: Managing filters
- **WHEN** filters are applied
- **THEN** they are listed as chips and can be removed or cleared together

### Requirement: Drill into a mark
The app SHALL add a filter when the user clicks a mark of a chart, and SHALL do nothing for a mark that stands for no single value.

**ID:** REQ-EXP-011 · **Source:** `src/renderer/src/components/ChartView.tsx`, `src/renderer/src/lib/sharedFilters.ts` (`pickFilters`) · **Test:** `scripts/test-flow.mts`, `src/renderer/src/lib/sharedFilters.test.ts`

#### Scenario: User clicks a mark with a single value
- **WHEN** the user clicks a bar, line point, pie slice, heatmap cell, histogram bin, or an extended chart's mark (for example either end of a Sankey link)
- **THEN** a filter that selects it is added

#### Scenario: User clicks a mark with no single value
- **WHEN** the user clicks a scatter point, a waterfall's total bar or a folded "Other" group
- **THEN** no filter is added

### Requirement: Chart and Table view
The app SHALL let the user switch between the chart and its data as a table, and SHALL build the table from the same result as the chart.

**ID:** REQ-EXP-012 · **Source:** `src/renderer/src/lib/resultTable.ts` · **Test:** `src/renderer/src/lib/resultTable.test.ts`, `scripts/test-export.mts`

#### Scenario: User switches to Table view
- **WHEN** the user switches to the Table view
- **THEN** the first 500 rows are listed
- **AND** a code from *Text as numbers* appears as its label

#### Scenario: User exports the chart result
- **WHEN** the user exports the chart result
- **THEN** the export uses the same rows and headings as the table

### Requirement: What drives it
The app SHALL rank which category fields explain a chosen measure, within the current filters.

**ID:** REQ-EXP-013 · **Source:** `src/main/db.ts` (`drivers`), `src/renderer/src/components/DriversPanel.tsx` · **Test:** `scripts/smoke-db.mts`

#### Scenario: User asks what drives a measure
- **WHEN** the user chooses a numeric measure and the aggregate (sum, average, minimum, maximum or median)
- **THEN** each text or boolean field with 2 to 60 distinct values (other than the measure) gets a share of variance explained (eta squared, 0–1)
- **AND** fields are ordered by that share
- **AND** each field shows its 6 largest groups with their value and share

#### Scenario: Measure is not numeric
- **WHEN** the chosen measure is not numeric
- **THEN** the request is refused

### Requirement: Cancellable queries
The app SHALL cancel a chart or drivers query that a newer one replaces.

**ID:** REQ-EXP-014 · **Source:** `src/main/queryChannels.ts`, `src/renderer/src/lib/queryChannel.ts` · **Test:** `scripts/test-query-cancel.mts`

#### Scenario: A newer request replaces an older one
- **WHEN** a newer query arrives on a chart's channel while an older one runs
- **THEN** the older query is interrupted and rejects with a `[superseded]` message the UI ignores

#### Scenario: Channels are isolated
- **WHEN** a query is cancelled, or a chart goes away
- **THEN** each chart asks on a channel of its own, and the chart cancels its query when it goes away
- **AND** cancelled queries never touch the shared connection or other charts
- **AND** at most 4 idle pooled connections are kept

### Requirement: Errors and empty results
The app SHALL show a readable message when a query fails, and "No rows match the current filters" with a way to clear the filters when a result is empty.

**ID:** REQ-EXP-015 · **Source:** `src/renderer/src/components/ChartView.tsx` · **Test:** `scripts/capture-a11y.cjs`

#### Scenario: Query fails
- **WHEN** a chart query fails
- **THEN** a readable message is shown

#### Scenario: Result is empty
- **WHEN** a chart's result is empty
- **THEN** "No rows match the current filters" is shown with a way to clear the filters

### Requirement: Pin to the dashboard
The app SHALL let the user pin the current chart, with a title, to the dashboard.

**ID:** REQ-EXP-016 · **Source:** `src/renderer/src/App.tsx` (`pin`) · **Test:** `scripts/capture-dashboard.cjs`

#### Scenario: User pins a chart
- **WHEN** the user pins the current chart with a title
- **THEN** the pin keeps the chart's spec and follows the dataset by path and sheet
- **AND** the Dashboard tab opens

### Requirement: Open a chart from an insight
The app SHALL open the Explore chart an Insights finding points to, replacing the current chart and clearing its filters.

**ID:** REQ-EXP-017 · **Source:** `src/renderer/src/App.tsx` (`openInsight`) · **Test:** `src/renderer/src/App.test.tsx`

#### Scenario: User opens an insight's chart
- **WHEN** the user opens the chart an Insights finding points to
- **THEN** the Explore chart is replaced by that chart
- **AND** its filters are cleared

### Requirement: Columns lost by Refresh or cleaning
The app SHALL draw a chart that used a column which is gone from what is left, and name the lost columns until the chart is edited.

**ID:** REQ-EXP-018 · **Source:** `src/shared/refresh.ts` (`fitSpecToColumns`), `src/renderer/src/components/RemovedNote.tsx` · **Test:** `scripts/test-refresh-helpers.mts`

#### Scenario: Chart used a column that is now gone
- **WHEN** a refresh or cleaning step removes a column the chart used
- **THEN** the chart is drawn from what is left and the lost columns are named until the chart is edited
- **AND** a missing measure becomes a row count
- **AND** filters on the missing column are dropped for the drawing

### Requirement: Jump and palette
The app SHALL let the user jump to a field in the field list or to a shelf by name (Ctrl+J).

**ID:** REQ-EXP-019 · **Source:** `src/renderer/src/lib/jump.ts` · **Test:** `src/renderer/src/lib/commands.test.ts`

#### Scenario: User presses Ctrl+J
- **WHEN** the user presses Ctrl+J and names a field or a shelf
- **THEN** the field in the field list or the shelf is jumped to

### Requirement: Appearance of charts
The app SHALL draw charts in the active light or dark theme and with the user's chosen palette, and SHALL redraw labels when a chart's width settles (changes by 12 px or more).

**ID:** REQ-EXP-020 · **Source:** `src/renderer/src/lib/theme.ts`, `src/renderer/src/components/ChartView.tsx` · **Test:** `scripts/capture-plots.cjs`

#### Scenario: Theme or palette changes
- **WHEN** the active theme or the chosen palette changes
- **THEN** charts are drawn in the active light or dark theme and with the chosen palette

#### Scenario: Chart width changes
- **WHEN** a chart's width settles after changing by 12 px or more
- **THEN** its labels are redrawn

### Requirement: Saved chart
The app SHALL keep one chart per dataset and save it in the workspace.

**ID:** REQ-EXP-021 · **Source:** `src/renderer/src/lib/workspaceState.ts` · **Test:** `scripts/smoke-workspace.mts`

#### Scenario: User saves a workspace
- **WHEN** the user saves a workspace
- **THEN** each dataset's one chart is saved in it
