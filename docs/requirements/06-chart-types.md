# 06 · Chart types and chart overlays

Area prefix: `REQ-CHT`. Twenty chart types: 12 *legacy* types with hand-written branches (`db.ts`, `chartOption.ts`) and 8 *extended* types plugged in through three registries (`src/shared/charts`, `src/main/charts`, `src/renderer/src/lib/charts`). See `docs/chart-types-design.md` for the registries and the field-well model.

## Common rules

## REQ-CHT-001 · Chart type picker
The system shall offer these chart types: bar, line, area, scatter, bubble, histogram, density, pie, heatmap, waterfall, funnel, calendar, Sankey, sunburst, radar, candlestick, parallel coordinates, scatter matrix, KPI and map.
- **Source:** `src/renderer/src/components/ExploreView.tsx`, `src/shared/charts/index.ts` · **Test:** `scripts/test-chart-wells.mts`

## REQ-CHT-002 · Drawn from queried results only
The system shall compute every chart in DuckDB over the dataset's rows (after filters) and shall send only the aggregated or sampled result to the window.
- **Acceptance:** column names pass through `ident` and values through `lit`; an unknown field is refused.
- **Source:** `src/main/db.ts`, `src/main/charts/*` · **Test:** `scripts/smoke-db.mts`, `scripts/test-chart-wells.mts`

## REQ-CHT-003 · Safe text in charts
The system shall escape every data string it puts in a tooltip.
- **Source:** `src/renderer/src/lib/chartKit.ts` (`escapeHtml`) · **Test:** `src/renderer/src/lib/chartKit.test.ts`

## Legacy chart types

## REQ-CHT-010 · Bar, line, area and pie
The system shall draw bar, line, area and pie charts of an aggregated measure by a category or date field, optionally split by color.
- **Acceptance:** dates and numbers stay in X order (capped at 500 points, or 2000 with a color split); text categories are ranked by value and capped at the category limit; a code from *Text as numbers* sorts by code, not alphabetically.
- **Source:** `src/main/db.ts` (`chart`) · **Test:** `scripts/smoke-db.mts`, `src/renderer/src/lib/chartOption.test.ts`

## REQ-CHT-011 · Sorting bar categories
The system shall let the user sort a bar chart's categories by value (high to low or low to high) or by name (A to Z, ignoring case).
- **Acceptance:** the sort is applied in the query before the top-N cut, so "low to high" shows the smallest N; value ties break by name; the sort is saved with the chart and kept by Refresh; the control is hidden for other chart types; the Table view and exports follow the same order.
- **Source:** `src/shared/barSort.ts`, `src/main/db.ts` · **Test:** `scripts/test-bar-sort.mts`, `scripts/capture-sort.cjs`

## REQ-CHT-012 · Scatter and bubble
The system shall draw scatter plots of two numeric fields and bubble charts that add a numeric Size field and an opacity setting (0.1–1).
- **Acceptance:** at most 5,000 rows are sampled and drawn, and the chart says so; rows with an empty X, Y or size are skipped; changing opacity redraws without re-running the query.
- **Source:** `src/main/db.ts` (`chart`), `src/renderer/src/components/ChartView.tsx` · **Test:** `scripts/smoke-plots.mts`

## REQ-CHT-013 · Histogram
The system shall draw a histogram of a numeric field with a bin count of the square root of the row count, between 8 and 40, optionally split by color.
- **Acceptance:** a field with a single value gives one bin; a non-numeric X is refused with a message.
- **Source:** `src/main/db.ts` (`histogramRows`) · **Test:** `scripts/smoke-db.mts`

## REQ-CHT-014 · Density
The system shall draw a smoothed distribution (Gaussian kernel density, Silverman bandwidth, 128 points on a shared grid) of a numeric field, one curve per color series.
- **Acceptance:** each curve integrates to 1, so groups of different sizes compare by shape; the bandwidth is never narrower than a grid cell; accuracy is checked against plain JavaScript maths.
- **Source:** `src/main/db.ts` (`densityRows`) · **Test:** `scripts/smoke-plots.mts`

## REQ-CHT-015 · Heatmap
The system shall draw a heatmap that needs an X field and a Color field, with the aggregate as the cell color.
- **Source:** `src/main/db.ts` (`chart`) · **Test:** `scripts/smoke-db.mts`

## REQ-CHT-016 · Waterfall and funnel
The system shall draw a waterfall (changes adding up to a total) and a funnel (stages in decreasing order) of an aggregate by an X field.
- **Acceptance:** date and number X values keep their order (capped at 500); categories are ranked by size (a waterfall by magnitude) and everything past the limit folds into "Other" so the total and first stage stay true.
- **Source:** `src/main/db.ts` (`flowRows`) · **Test:** `scripts/test-flow.mts`

## REQ-CHT-017 · Calendar heatmap
The system shall draw a daily calendar heatmap, one calendar per year, for the latest 5 years of a date field.
- **Acceptance:** granularity is always daily whatever the date grouping; undated rows are skipped; when years are cut the chart says so; a non-date X is refused.
- **Source:** `src/shared/calendar.ts`, `src/main/db.ts` (`calendarRows`) · **Test:** `scripts/test-calendar.mts`

## Overlays

## REQ-CHT-020 · Trend line
The system shall draw a least-squares trend line, with its R², on scatter, bubble, line and area charts (line and area need a numeric or date X, not a code), one per color series.
- **Acceptance:** the fit is computed in DuckDB over every matching row, not just the drawn sample; on a date axis the slope is per day; the line is saved with the chart and drawn in the dashboard and in PNG, HTML and PDF exports.
- **Source:** `src/shared/overlays.ts`, `src/main/overlays.ts` · **Test:** `scripts/test-chart-overlays.mts`

## REQ-CHT-021 · Reference lines
The system shall draw average, median and constant horizontal reference lines (at most 6 per chart) on bar, line, area, scatter and bubble charts.
- **Acceptance:** average and median describe every category or period including those cut off by the top-N, one per series (the stack total for stacked bars); a constant line needs no query; duplicates are not added; overlays that stop applying when the chart type or X field changes are dropped.
- **Source:** `src/shared/overlays.ts` (`fitOverlays`, `sanitizeRefLines`) · **Test:** `scripts/test-chart-overlays.mts`

## REQ-CHT-022 · Forecast
The system shall project a line chart over dates forward as an estimate with a 95% prediction band, series by series.
- **Acceptance:** Holt's linear smoothing; a series needs at least 8 periods with values and at most 25% of the periods between its first and last may be filled in by interpolation; the horizon is a quarter of the history, between 3 and 12 periods; the line is labelled "(estimate)" and a note explains the band; a series that cannot be forecast is named with the reason; a chart whose history was cut by the category cap refuses a forecast; the forecast is never part of the data rows.
- **Source:** `src/shared/forecast.ts`, `src/main/overlays.ts` · **Test:** `scripts/test-forecast.mts`, `src/shared/forecast.test.ts`

## Extended chart types

## REQ-CHT-030 · Sankey
The system shall draw a Sankey diagram of the measure flowing between the values of 2 to 4 category fields, in order.
- **Acceptance:** each level keeps its largest values and folds the rest into "Other"; only positive flows are drawn; the result is capped at 5,000 rows; clicking a link filters on both ends.
- **Source:** `src/shared/charts/sankey.ts`, `src/main/charts/sankey.ts`, `src/main/charts/shapes.ts` · **Test:** `scripts/test-sunburst-sankey.mts`

## REQ-CHT-031 · Sunburst
The system shall draw a sunburst of 2 to 4 category fields (inner to outer) sized by a measure or a row count, where a slice is its value's share of its parent and a click zooms in.
- **Acceptance:** small values fold into "Other"; only positive totals are drawn.
- **Source:** `src/shared/charts/sunburst.ts`, `src/main/charts/sunburst.ts` · **Test:** `scripts/test-sunburst-sankey.mts`

## REQ-CHT-032 · Radar
The system shall draw a radar chart of 3 to 8 measures, one polygon per value of an optional category (the 7 most frequent) or one for all rows.
- **Acceptance:** each spoke is scaled to its own range, shown under its name.
- **Source:** `src/shared/charts/radar.ts`, `src/main/charts/radar.ts` · **Test:** `scripts/test-kpi-radar.mts`

## REQ-CHT-033 · Candlestick
The system shall draw a candlestick chart from a date field and open, high, low and close measures, one candle per date bin.
- **Acceptance:** the body runs from the first open to the last close; the wicks reach the highest high and lowest low and are widened to cover the open and close when the data disagree; the latest 500 bins are shown.
- **Source:** `src/shared/charts/candlestick.ts`, `src/main/charts/candlestick.ts` · **Test:** `scripts/test-ohlc-multi.mts`

## REQ-CHT-034 · Parallel coordinates
The system shall draw parallel coordinates of 2 to 12 measures with an optional color split, one line per sampled row (about 2,000), and let the user brush an axis to keep only the lines through a range.
- **Source:** `src/shared/charts/parallel.ts`, `src/main/charts/parallel.ts` · **Test:** `scripts/test-ohlc-multi.mts`

## REQ-CHT-035 · Scatter matrix
The system shall draw a scatter-plot matrix of 2 to 6 measures with an optional color split, one point per sampled row (about 1,500), the distribution on the diagonal and each pair's correlation in the upper triangle.
- **Source:** `src/shared/charts/scatterMatrix.ts`, `src/main/charts/scatterMatrix.ts` · **Test:** `scripts/test-ohlc-multi.mts`

## REQ-CHT-036 · KPI tile
The system shall draw a big-number tile of an aggregated measure.
- **Acceptance:** without a date field it shows the value over all filtered rows; with one it bins rows by the date grouping, shows the latest bin compared with the bin right before it (no comparison when that bin has no rows) and a sparkline of up to 500 periods.
- **Source:** `src/shared/charts/kpi.ts`, `src/main/charts/kpi.ts` · **Test:** `scripts/test-kpi-radar.mts`

## REQ-CHT-037 · Map: regions
The system shall draw a map colored by a region field holding country or state names, ISO codes or postal codes (US states, DC and territories included).
- **Acceptance:** region names match by name or code; values that match no region are counted under the map and listed in the Table view; the color scale is linear, logarithmic or quantile classes, and can be reversed.
- **Source:** `src/shared/charts/map.ts`, `src/shared/geo/*`, `src/main/charts/map.ts` · **Test:** `scripts/test-map.mts`, `scripts/capture-map.cjs`

## REQ-CHT-038 · Map: points
The system shall draw a map of points from a latitude and longitude field pair anywhere in the world, with US state borders, optionally colored by a field, as points or as a density heatmap.
- **Acceptance:** with more than 5,000 locations nearby ones are grouped into the finest grid of cells that fits, so every row still counts; scroll zooms and drag pans, and the view is kept across redraws of the same map; choosing the map suggests geographic fields by name when X is not already one.
- **Source:** `src/shared/charts/map.ts` (`mapDefaults`), `src/main/charts/map.ts`, `src/renderer/src/components/ChartView.tsx` · **Test:** `scripts/test-map.mts`

## REQ-CHT-039 · Map display settings
The system shall keep a map's style (points or heatmap), color scale and reverse setting in the chart's options, and treat any unknown saved value as the default.
- **Source:** `src/shared/charts/map.ts` · **Test:** `scripts/test-map.mts`

## REQ-CHT-040 · Spec persistence
The system shall save a chart's multi-field wells and options with the workspace and drop anything malformed when it is read.
- **Acceptance:** wells keep only lists of field names, options only text, finite numbers and switches; workspaces from before the extended charts load unchanged.
- **Source:** `src/shared/workspace.ts` (`sanitizeSpec`), `src/shared/charts/wells.ts` · **Test:** `scripts/smoke-workspace.mts`, `src/shared/workspace.test.ts`
