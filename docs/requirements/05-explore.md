# 05 · Explore (building a chart)

Area prefix: `REQ-EXP`. The chart types themselves are in [06](06-chart-types.md); exports in [13](13-export.md).

## REQ-EXP-001 · Field list and shelves
The system shall list the dataset's fields and let the user put them on the shelves of the chosen chart type (X, Y, Color, Size and the multi-field wells of the extended charts) by dragging, by choosing from a shelf's list, or by adding from the field list.
- **Acceptance:** a shelf shows what it accepts while a field is dragged; a field of the wrong kind is refused; an empty single-field shelf has a clear label (for example "Count of records" for Y).
- **Source:** `src/renderer/src/components/ExploreView.tsx` · **Test:** `scripts/test-chart-wells.mts`

## REQ-EXP-002 · Multi-field wells
The system shall draw a well that holds several fields as ordered chips with "move earlier" and "remove" buttons and an "+ Add field" list, and shall treat the order as meaningful (ring order, axis order, flow order).
- **Source:** `src/renderer/src/components/ExploreView.tsx` (`MultiShelf`), `src/shared/charts/wells.ts` · **Test:** `scripts/test-chart-wells.mts`

## REQ-EXP-003 · Switching chart type
The system shall keep every field choice the user made while switching chart types and draw only what the current type can use.
- **Acceptance:** wells the chart lacks are cleared in the effective spec, unknown, wrong-kind and repeated fields are dropped, each well is capped at its maximum, an empty Y makes the aggregate count; switching back restores the earlier choices; wells with the same id carry over between charts.
- **Source:** `src/shared/charts/wells.ts` (`fitWells`) · **Test:** `scripts/test-chart-wells.mts`

## REQ-EXP-004 · Readiness and prompts
The system shall not query until the chart's required wells are filled, and shall show a one-line prompt saying what to choose.
- **Acceptance:** a map is ready with a region field or a latitude and longitude pair; every other extended chart needs each well at its minimum.
- **Source:** `src/shared/charts/wells.ts` (`wellsReady`), `src/renderer/src/components/ChartView.tsx` · **Test:** `scripts/test-chart-wells.mts`

## REQ-EXP-005 · Default chart
The system shall draw a sensible chart when a dataset first opens: a line over the first date field for the preferred measure; else a bar chart of the preferred measure by the first text field; else a histogram of a measure; else a count by the first text field.
- **Acceptance:** the preferred measure is the first numeric field whose name suggests sales, revenue, amount, total, price, profit, cost or value, else the first numeric field; identifier-like fields (`id`, `_id`) and codes are skipped.
- **Source:** `src/renderer/src/lib/state.ts` (`defaultSpec`) · **Test:** manual

## REQ-EXP-006 · Aggregation
The system shall aggregate a measure by sum, average, minimum, maximum, median, count or distinct count.
- **Acceptance:** sum, average, minimum, maximum and median need a numeric field and give a message otherwise; with no Y field the aggregate is a row count.
- **Source:** `src/main/db.ts` (`aggExpr`) · **Test:** `scripts/smoke-db.mts`

## REQ-EXP-007 · Date grouping
The system shall group a date field by year, quarter, month, week or day.
- **Acceptance:** "none" is read as month; groups are labelled by the first day of the period (`YYYY-MM-DD`).
- **Source:** `src/main/db.ts` (`binExpr`) · **Test:** `scripts/smoke-db.mts`

## REQ-EXP-008 · Category limit
The system shall limit a category chart to a number of categories the user can set between 1 and 500 (default 30), and shall say when categories were cut.
- **Acceptance:** an out-of-range value is clamped; the row-count line notes truncation; with a color split the top categories overall are kept so each series stays comparable.
- **Source:** `src/main/db.ts` (`clampLimit`, `chart`) · **Test:** `scripts/smoke-db.mts`, `scripts/test-bar-sort.mts`

## REQ-EXP-009 · Color split
The system shall split a chart by a Color field, keeping the 7 largest series and folding the rest into "Other".
- **Acceptance:** additive aggregates (sum, count, distinct count) stack in a bar chart; colors come from the user's palette and are stable per series.
- **Source:** `src/main/db.ts` (`colorExpr`, `MAX_COLOR_SERIES`), `src/renderer/src/lib/chartOption.ts` · **Test:** `scripts/smoke-db.mts`, `src/renderer/src/lib/chartOption.test.ts`

## REQ-EXP-010 · Filters
The system shall let the user filter a chart on any field and stack filters.
- **Acceptance:** an "in" filter lists values (`(null)` stands for empty); a "range" filter takes numeric or ISO-date bounds; a filter on a date can match a date group; unknown fields are refused; an empty "in" list is ignored; filters are listed as chips and can be removed or cleared together.
- **Source:** `src/main/db.ts` (`where`), `src/renderer/src/components/FilterBar.tsx` · **Test:** `scripts/smoke-db.mts`, `scripts/test-shared-filters.mts`

## REQ-EXP-011 · Drill into a mark
The system shall add a filter when the user clicks a mark of a chart, and shall do nothing for a mark that stands for no single value.
- **Acceptance:** a bar, line point, pie slice, heatmap cell, histogram bin, or an extended chart's mark (for example both ends of a Sankey link) adds the filter that selects it; a scatter point, a waterfall's total bar and a folded "Other" group add none.
- **Source:** `src/renderer/src/components/ChartView.tsx`, `src/renderer/src/lib/sharedFilters.ts` (`pickFilters`) · **Test:** `scripts/test-flow.mts`, `src/renderer/src/lib/sharedFilters.test.ts`

## REQ-EXP-012 · Chart and Table view
The system shall let the user switch between the chart and its data as a table, and shall build the table from the same result as the chart.
- **Acceptance:** the Table view lists the first 500 rows; a code from *Text as numbers* appears as its label; the export of the chart result uses the same rows and headings.
- **Source:** `src/renderer/src/lib/resultTable.ts` · **Test:** `src/renderer/src/lib/resultTable.test.ts`, `scripts/test-export.mts`

## REQ-EXP-013 · What drives it
The system shall rank which category fields explain a chosen measure, within the current filters.
- **Acceptance:** each text or boolean field with 2 to 60 distinct values (other than the measure) gets a share of variance explained (eta squared, 0–1); fields are ordered by it; each shows its 6 largest groups with their value and share; the aggregate may be sum, average, minimum, maximum or median; the measure must be numeric.
- **Source:** `src/main/db.ts` (`drivers`), `src/renderer/src/components/DriversPanel.tsx` · **Test:** `scripts/smoke-db.mts`

## REQ-EXP-014 · Cancellable queries
The system shall cancel a chart or drivers query that a newer one replaces.
- **Acceptance:** each chart asks on a channel of its own; a newer request interrupts the previous, which rejects with a `[superseded]` message the UI ignores; the chart cancels when it goes away; cancelled queries never touch the shared connection or other charts; at most 4 idle pooled connections are kept.
- **Source:** `src/main/queryChannels.ts`, `src/renderer/src/lib/queryChannel.ts` · **Test:** `scripts/test-query-cancel.mts`

## REQ-EXP-015 · Errors and empty results
The system shall show a readable message when a query fails, and "No rows match the current filters" with a way to clear the filters when a result is empty.
- **Source:** `src/renderer/src/components/ChartView.tsx` · **Test:** `scripts/capture-a11y.cjs`

## REQ-EXP-016 · Pin to the dashboard
The system shall let the user pin the current chart, with a title, to the dashboard.
- **Acceptance:** the pin keeps the chart's spec and follows the dataset by path and sheet; the Dashboard tab opens.
- **Source:** `src/renderer/src/App.tsx` (`pin`) · **Test:** `scripts/capture-dashboard.cjs`

## REQ-EXP-017 · Open a chart from an insight
The system shall open the Explore chart an Insights finding points to, replacing the current chart and clearing its filters.
- **Source:** `src/renderer/src/App.tsx` (`openInsight`) · **Test:** manual

## REQ-EXP-018 · Columns lost by Refresh or cleaning
The system shall draw a chart that used a column which is gone from what is left, and name the lost columns until the chart is edited.
- **Acceptance:** a missing measure becomes a row count; filters on the missing column are dropped for the drawing.
- **Source:** `src/shared/refresh.ts` (`fitSpecToColumns`), `src/renderer/src/components/RemovedNote.tsx` · **Test:** `scripts/test-refresh-helpers.mts`

## REQ-EXP-019 · Jump and palette
The system shall let the user jump to a field in the field list or to a shelf by name (Ctrl+J).
- **Source:** `src/renderer/src/lib/jump.ts` · **Test:** `src/renderer/src/lib/commands.test.ts`

## REQ-EXP-020 · Appearance of charts
The system shall draw charts in the active light or dark theme and with the user's chosen palette, and shall redraw labels when a chart's width settles (changes by 12 px or more).
- **Source:** `src/renderer/src/lib/theme.ts`, `src/renderer/src/components/ChartView.tsx` · **Test:** `scripts/capture-plots.cjs`

## REQ-EXP-021 · Saved chart
The system shall keep one chart per dataset and save it in the workspace.
- **Source:** `src/renderer/src/lib/workspaceState.ts` · **Test:** `scripts/smoke-workspace.mts`
