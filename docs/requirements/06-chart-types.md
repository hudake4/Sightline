# 06 · Chart types and chart overlays

Area prefix: `REQ-CHT`. Twenty chart types: 12 *legacy* types with hand-written branches (`db.ts`, `chartOption.ts`) and 8 *extended* types plugged in through three registries (`src/shared/charts`, `src/main/charts`, `src/renderer/src/lib/charts`). See `docs/chart-types-design.md` for the registries and the field-well model.

## Common rules

### Requirement: Chart type picker
The app SHALL offer these chart types: bar, line, area, scatter, bubble, histogram, density, pie, heatmap, waterfall, funnel, calendar, Sankey, sunburst, radar, candlestick, parallel coordinates, scatter matrix, KPI and map.

**ID:** REQ-CHT-001 · **Source:** `src/renderer/src/components/ExploreView.tsx`, `src/shared/charts/index.ts` · **Test:** `scripts/test-chart-wells.mts`

#### Scenario: User opens the chart type picker
- **WHEN** the user opens the chart type picker
- **THEN** it offers all twenty chart types

### Requirement: Drawn from queried results only
The app SHALL compute every chart in DuckDB over the dataset's rows (after filters) and SHALL send only the aggregated or sampled result to the window.

**ID:** REQ-CHT-002 · **Source:** `src/main/db.ts`, `src/main/charts/*` · **Test:** `scripts/smoke-db.mts`, `scripts/test-chart-wells.mts`

#### Scenario: A chart is drawn
- **WHEN** a chart is drawn
- **THEN** DuckDB computes it over the filtered rows and only the aggregated or sampled result reaches the window
- **AND** column names pass through `ident` and values through `lit`

#### Scenario: Unknown field
- **WHEN** a chart names an unknown field
- **THEN** it is refused

### Requirement: Safe text in charts
The app SHALL escape every data string it puts in a tooltip.

**ID:** REQ-CHT-003 · **Source:** `src/renderer/src/lib/chartKit.ts` (`escapeHtml`) · **Test:** `src/renderer/src/lib/chartKit.test.ts`

#### Scenario: Data string contains markup
- **WHEN** a data string appears in a tooltip
- **THEN** it is escaped

## Legacy chart types

### Requirement: Bar, line, area and pie
The app SHALL draw bar, line, area and pie charts of an aggregated measure by a category or date field, optionally split by color.

**ID:** REQ-CHT-010 · **Source:** `src/main/db.ts` (`chart`) · **Test:** `scripts/smoke-db.mts`, `src/renderer/src/lib/chartOption.test.ts`

#### Scenario: Date or number on X
- **WHEN** X is a date or a number
- **THEN** points stay in X order, capped at 500 points (2000 with a color split)

#### Scenario: Text categories on X
- **WHEN** X is a text category
- **THEN** categories are ranked by value and capped at the category limit

#### Scenario: Code from Text as numbers on X
- **WHEN** X is a code from *Text as numbers*
- **THEN** it sorts by code, not alphabetically

### Requirement: Sorting bar categories
The app SHALL let the user sort a bar chart's categories by value (high to low or low to high) or by name (A to Z, ignoring case).

**ID:** REQ-CHT-011 · **Source:** `src/shared/barSort.ts`, `src/main/db.ts` · **Test:** `scripts/test-bar-sort.mts`, `scripts/capture-sort.cjs`

#### Scenario: User sorts a bar chart
- **WHEN** the user chooses a sort
- **THEN** it is applied in the query before the top-N cut, so "low to high" shows the smallest N
- **AND** value ties break by name

#### Scenario: Sort is saved and followed
- **WHEN** the user saves the chart, refreshes the data, or opens the Table view or an export
- **THEN** the sort is saved with the chart and kept by Refresh
- **AND** the Table view and exports follow the same order

#### Scenario: Other chart types
- **WHEN** the chart is not a bar chart
- **THEN** the sort control is hidden

### Requirement: Scatter and bubble
The app SHALL draw scatter plots of two numeric fields and bubble charts that add a numeric Size field and an opacity setting (0.1–1).

**ID:** REQ-CHT-012 · **Source:** `src/main/db.ts` (`chart`), `src/renderer/src/components/ChartView.tsx` · **Test:** `scripts/smoke-plots.mts`

#### Scenario: Many rows
- **WHEN** the data has more than 5,000 rows
- **THEN** at most 5,000 rows are sampled and drawn, and the chart says so

#### Scenario: Rows with empty values
- **WHEN** a row has an empty X, Y or size
- **THEN** it is skipped

#### Scenario: User changes opacity
- **WHEN** the user changes the opacity
- **THEN** the chart redraws without re-running the query

### Requirement: Histogram
The app SHALL draw a histogram of a numeric field with a bin count of the square root of the row count, between 8 and 40, optionally split by color.

**ID:** REQ-CHT-013 · **Source:** `src/main/db.ts` (`histogramRows`) · **Test:** `scripts/smoke-db.mts`

#### Scenario: Field has a single value
- **WHEN** the field has a single value
- **THEN** the histogram has one bin

#### Scenario: X is not numeric
- **WHEN** X is not numeric
- **THEN** the chart is refused with a message

### Requirement: Density
The app SHALL draw a smoothed distribution (Gaussian kernel density, Silverman bandwidth, 128 points on a shared grid) of a numeric field, one curve per color series.

**ID:** REQ-CHT-014 · **Source:** `src/main/db.ts` (`densityRows`) · **Test:** `scripts/smoke-plots.mts`

#### Scenario: Several groups
- **WHEN** a density chart has groups of different sizes
- **THEN** each curve integrates to 1, so groups compare by shape

#### Scenario: Bandwidth and accuracy
- **WHEN** the bandwidth is computed
- **THEN** it is never narrower than a grid cell
- **AND** accuracy is checked against plain JavaScript maths

### Requirement: Heatmap
The app SHALL draw a heatmap that needs an X field and a Color field, with the aggregate as the cell color.

**ID:** REQ-CHT-015 · **Source:** `src/main/db.ts` (`chart`) · **Test:** `scripts/smoke-db.mts`

#### Scenario: User chooses a heatmap
- **WHEN** the user has chosen an X field and a Color field
- **THEN** a heatmap is drawn with the aggregate as the cell color

### Requirement: Waterfall and funnel
The app SHALL draw a waterfall (changes adding up to a total) and a funnel (stages in decreasing order) of an aggregate by an X field.

**ID:** REQ-CHT-016 · **Source:** `src/main/db.ts` (`flowRows`) · **Test:** `scripts/test-flow.mts`

#### Scenario: Date or number X
- **WHEN** X is a date or a number
- **THEN** values keep their order, capped at 500

#### Scenario: Many categories
- **WHEN** there are more categories than the limit
- **THEN** categories are ranked by size (a waterfall by magnitude)
- **AND** everything past the limit folds into "Other" so the total and first stage stay true

### Requirement: Calendar heatmap
The app SHALL draw a daily calendar heatmap, one calendar per year, for the latest 5 years of a date field.

**ID:** REQ-CHT-017 · **Source:** `src/shared/calendar.ts`, `src/main/db.ts` (`calendarRows`) · **Test:** `scripts/test-calendar.mts`

#### Scenario: Calendar is drawn
- **WHEN** a calendar heatmap is drawn
- **THEN** granularity is daily whatever the date grouping
- **AND** undated rows are skipped

#### Scenario: More than 5 years of data
- **WHEN** years are cut
- **THEN** the chart says so

#### Scenario: X is not a date
- **WHEN** X is not a date
- **THEN** the chart is refused

## Overlays

### Requirement: Trend line
The app SHALL draw a least-squares trend line, with its R², on scatter, bubble, line and area charts (line and area need a numeric or date X, not a code), one per color series.

**ID:** REQ-CHT-020 · **Source:** `src/shared/overlays.ts`, `src/main/overlays.ts` · **Test:** `scripts/test-chart-overlays.mts`

#### Scenario: Trend line is computed
- **WHEN** a trend line is drawn
- **THEN** the fit is computed in DuckDB over every matching row, not just the drawn sample
- **AND** on a date axis the slope is per day

#### Scenario: Trend line is saved and exported
- **WHEN** the chart is saved, pinned or exported
- **THEN** the line is saved with the chart and drawn in the dashboard and in PNG, HTML and PDF exports

### Requirement: Reference lines
The app SHALL draw average, median and constant horizontal reference lines (at most 6 per chart) on bar, line, area, scatter and bubble charts.

**ID:** REQ-CHT-021 · **Source:** `src/shared/overlays.ts` (`fitOverlays`, `sanitizeRefLines`) · **Test:** `scripts/test-chart-overlays.mts`

#### Scenario: Average or median line
- **WHEN** the user adds an average or median line
- **THEN** it describes every category or period including those cut off by the top-N
- **AND** it is drawn once per series (the stack total for stacked bars)

#### Scenario: Constant line
- **WHEN** the user adds a constant line
- **THEN** no query is needed

#### Scenario: Duplicate or stale lines
- **WHEN** the user adds a duplicate line, or the chart type or X field changes so that an overlay no longer applies
- **THEN** duplicates are not added
- **AND** overlays that stop applying are dropped

### Requirement: Forecast
The app SHALL project a line chart over dates forward as an estimate with a 95% prediction band, series by series.

**ID:** REQ-CHT-022 · **Source:** `src/shared/forecast.ts`, `src/main/overlays.ts` · **Test:** `scripts/test-forecast.mts`, `src/shared/forecast.test.ts`

#### Scenario: Series can be forecast
- **WHEN** a series has at least 8 periods with values and at most 25% of the periods between its first and last are filled in by interpolation
- **THEN** it is forecast with Holt's linear smoothing
- **AND** the horizon is a quarter of the history, between 3 and 12 periods
- **AND** the line is labelled "(estimate)" and a note explains the band
- **AND** the forecast is never part of the data rows

#### Scenario: Series cannot be forecast
- **WHEN** a series cannot be forecast
- **THEN** it is named with the reason

#### Scenario: History was cut
- **WHEN** the chart's history was cut by the category cap
- **THEN** a forecast is refused

## Extended chart types

### Requirement: Sankey
The app SHALL draw a Sankey diagram of the measure flowing between the values of 2 to 4 category fields, in order.

**ID:** REQ-CHT-030 · **Source:** `src/shared/charts/sankey.ts`, `src/main/charts/sankey.ts`, `src/main/charts/shapes.ts` · **Test:** `scripts/test-sunburst-sankey.mts`

#### Scenario: Sankey is drawn
- **WHEN** a Sankey diagram is drawn
- **THEN** each level keeps its largest values and folds the rest into "Other"
- **AND** only positive flows are drawn
- **AND** the result is capped at 5,000 rows

#### Scenario: User clicks a link
- **WHEN** the user clicks a link
- **THEN** it filters on both ends

### Requirement: Sunburst
The app SHALL draw a sunburst of 2 to 4 category fields (inner to outer) sized by a measure or a row count, where a slice is its value's share of its parent and a click zooms in.

**ID:** REQ-CHT-031 · **Source:** `src/shared/charts/sunburst.ts`, `src/main/charts/sunburst.ts` · **Test:** `scripts/test-sunburst-sankey.mts`

#### Scenario: Sunburst is drawn
- **WHEN** a sunburst is drawn
- **THEN** small values fold into "Other"
- **AND** only positive totals are drawn

#### Scenario: User clicks a slice
- **WHEN** the user clicks a slice
- **THEN** the chart zooms in

### Requirement: Radar
The app SHALL draw a radar chart of 3 to 8 measures, one polygon per value of an optional category (the 7 most frequent) or one for all rows.

**ID:** REQ-CHT-032 · **Source:** `src/shared/charts/radar.ts`, `src/main/charts/radar.ts` · **Test:** `scripts/test-kpi-radar.mts`

#### Scenario: Radar is drawn
- **WHEN** a radar chart is drawn
- **THEN** each spoke is scaled to its own range and shown under its name

### Requirement: Candlestick
The app SHALL draw a candlestick chart from a date field and open, high, low and close measures, one candle per date bin.

**ID:** REQ-CHT-033 · **Source:** `src/shared/charts/candlestick.ts`, `src/main/charts/candlestick.ts` · **Test:** `scripts/test-ohlc-multi.mts`

#### Scenario: Candles are drawn
- **WHEN** a candlestick chart is drawn
- **THEN** the body runs from the first open to the last close
- **AND** the wicks reach the highest high and lowest low and are widened to cover the open and close when the data disagree
- **AND** the latest 500 bins are shown

### Requirement: Parallel coordinates
The app SHALL draw parallel coordinates of 2 to 12 measures with an optional color split, one line per sampled row (about 2,000), and let the user brush an axis to keep only the lines through a range.

**ID:** REQ-CHT-034 · **Source:** `src/shared/charts/parallel.ts`, `src/main/charts/parallel.ts` · **Test:** `scripts/test-ohlc-multi.mts`

#### Scenario: Parallel coordinates are drawn
- **WHEN** parallel coordinates of 2 to 12 measures are drawn
- **THEN** one line is drawn per sampled row (about 2,000)

#### Scenario: User brushes an axis
- **WHEN** the user brushes an axis
- **THEN** only the lines through the range are kept

### Requirement: Scatter matrix
The app SHALL draw a scatter-plot matrix of 2 to 6 measures with an optional color split, one point per sampled row (about 1,500), the distribution on the diagonal and each pair's correlation in the upper triangle.

**ID:** REQ-CHT-035 · **Source:** `src/shared/charts/scatterMatrix.ts`, `src/main/charts/scatterMatrix.ts` · **Test:** `scripts/test-ohlc-multi.mts`

#### Scenario: Scatter matrix is drawn
- **WHEN** a scatter matrix of 2 to 6 measures is drawn
- **THEN** one point is drawn per sampled row (about 1,500)
- **AND** the diagonal shows each measure's distribution
- **AND** the upper triangle shows each pair's correlation

### Requirement: KPI tile
The app SHALL draw a big-number tile of an aggregated measure.

**ID:** REQ-CHT-036 · **Source:** `src/shared/charts/kpi.ts`, `src/main/charts/kpi.ts` · **Test:** `scripts/test-kpi-radar.mts`

#### Scenario: No date field
- **WHEN** the KPI has no date field
- **THEN** it shows the value over all filtered rows

#### Scenario: With a date field
- **WHEN** the KPI has a date field
- **THEN** rows are binned by the date grouping
- **AND** the latest bin is shown compared with the bin right before it, with no comparison when that bin has no rows
- **AND** a sparkline of up to 500 periods is shown

### Requirement: Map: regions
The app SHALL draw a map colored by a region field holding country or state names, ISO codes or postal codes (US states, DC and territories included).

**ID:** REQ-CHT-037 · **Source:** `src/shared/charts/map.ts`, `src/shared/geo/*`, `src/main/charts/map.ts` · **Test:** `scripts/test-map.mts`, `scripts/capture-map.cjs`

#### Scenario: Region values match
- **WHEN** region values are names or codes
- **THEN** they match regions by name or by code

#### Scenario: Values match no region
- **WHEN** values match no region
- **THEN** they are counted under the map and listed in the Table view

#### Scenario: Color scale
- **WHEN** the user picks a color scale
- **THEN** it is linear, logarithmic or quantile classes, and can be reversed

### Requirement: Map: points
The app SHALL draw a map of points from a latitude and longitude field pair anywhere in the world, with US state borders, optionally colored by a field, as points or as a density heatmap.

**ID:** REQ-CHT-038 · **Source:** `src/shared/charts/map.ts` (`mapDefaults`), `src/main/charts/map.ts`, `src/renderer/src/components/ChartView.tsx` · **Test:** `scripts/test-map.mts`

#### Scenario: More than 5,000 locations
- **WHEN** there are more than 5,000 locations
- **THEN** nearby ones are grouped into the finest grid of cells that fits, so every row still counts

#### Scenario: User zooms and pans
- **WHEN** the user scrolls or drags on the map
- **THEN** scroll zooms and drag pans
- **AND** the view is kept across redraws of the same map

#### Scenario: User chooses the map type
- **WHEN** the user chooses the map and X is not already a geographic field
- **THEN** geographic fields are suggested by name

### Requirement: Map display settings
The app SHALL keep a map's style (points or heatmap), color scale and reverse setting in the chart's options, and treat any unknown saved value as the default.

**ID:** REQ-CHT-039 · **Source:** `src/shared/charts/map.ts` · **Test:** `scripts/test-map.mts`

#### Scenario: Saved value is unknown
- **WHEN** a saved map style, color scale or reverse setting has an unknown value
- **THEN** the default is used

### Requirement: Spec persistence
The app SHALL save a chart's multi-field wells and options with the workspace and drop anything malformed when it is read.

**ID:** REQ-CHT-040 · **Source:** `src/shared/workspace.ts` (`sanitizeSpec`), `src/shared/charts/wells.ts` · **Test:** `scripts/smoke-workspace.mts`, `src/shared/workspace.test.ts`

#### Scenario: Workspace is read
- **WHEN** a saved workspace is read
- **THEN** wells keep only lists of field names
- **AND** options keep only text, finite numbers and switches
- **AND** anything malformed is dropped

#### Scenario: Workspace from before the extended charts
- **WHEN** a workspace saved before the extended charts is opened
- **THEN** it loads unchanged
