# Extended chart types: design

Issue #27 adds eight specialised charts: Sankey, sunburst, radar, candlestick, parallel coordinates, scatter matrix, KPI cards and maps. Most of them need more than one measure or more than one dimension. This note covers the field-well model they share, what each chart needs, and which files each chart owns, so the charts can be built in parallel without merge conflicts.

## Two families of chart types

- **Legacy types** (`LegacyChartType`: bar … calendar) keep their hand-written branches in `db.ts`, `chartOption.ts`, `ChartView.tsx` and `ExploreView.tsx`. Nothing about them changed.
- **Extended types** (`ExtendedChartType`: the eight above) go through three registries, one per process. Each chart type has one module in each registry:

| Layer | Registry (lists the modules; already complete) | Per-chart module | Contract |
|---|---|---|---|
| Shared | `src/shared/charts/index.ts` → `CHART_DEFS` | `src/shared/charts/<type>.ts` | `ChartDef` in `src/shared/charts/types.ts` |
| Main (DuckDB) | `src/main/charts/index.ts` → `CHART_QUERIES` | `src/main/charts/<type>.ts` | `ChartQuery` / `QueryContext` in `src/main/charts/types.ts` |
| Renderer (ECharts) | `src/renderer/src/lib/charts/index.ts` → `CHART_RENDERERS` | `src/renderer/src/lib/charts/<type>.ts` | `ChartRenderer` in `src/renderer/src/lib/charts/types.ts` |

`db.chart()`, `buildOption()`, `ChartView` (readiness, prompt, click, Table view) and `ExploreView` (shelves, fit, Aggregate / time-bin controls, row-count note, hints, picker) check `isExtendedChart(spec.chart)` first and dispatch to the registries. For the legacy types they fall through to the code that was already there.

All eight types are built: each definition has `status: 'ready'` and its own query and renderer module, and every one is in the chart-type picker. The `planned('<type>')` helpers in `src/main/charts/planned.ts` and `src/renderer/src/lib/charts/planned.ts` are the way to register a type that is not built yet (a placeholder whose query rejects with "<Label> charts are not available yet" and whose renderer shows a short message); no type uses them now. The picker lists only types whose `status` is `ready`, so a type registered that way stays out of it until it is built.

## The field-well model

`ChartSpec` gained two optional fields. Saved workspaces and pins from before this change load unchanged, so there is no migration and no format version bump:

```ts
interface ChartSpec {
  datasetId: string
  chart: ChartType               // LegacyChartType | ExtendedChartType
  x?: string                     // top-level single-field wells, unchanged
  y?: string
  color?: string
  size?: string
  agg: Agg
  timeBin: TimeBin
  opacity?: number
  wells?: Record<string, string[]>                    // NEW: multi-field and named wells, keyed by well id
  options?: Record<string, string | number | boolean> // NEW: per-chart settings
  filters: Filter[]
  limit: number
}
```

- A **well** is identified by an id. The ids `x`, `y`, `color` and `size` bind to the existing top-level fields and hold one field each. Any other id (`levels`, `measures`, `open`, `lat`…) is a key of `spec.wells` and holds an ordered list. Order matters: it is the ring order, the axis order or the flow order.
- A chart's `ChartDef.wells` lists its shelves: `{ id, label, accepts, min, max, emptyLabel? }`. `accepts` is one of:
  - `dimension`: text, dates, booleans and text-as-number codes
  - `measure`: numbers that are not codes
  - `temporal`
  - `numeric`: any number
  - `any`
- When `max === 1`, Explore draws the familiar single-select shelf. When `max > 1`, it draws a `MultiShelf`: ordered chips with "move earlier" and "remove" buttons, plus an "+ Add field" list. Fields can also be dragged onto it.
- **Fitting.** `fitWells(spec, def, columns)` produces the effective spec. It clears wells the chart lacks, drops unknown, wrong-kind and repeated fields, and caps each well at `max`. If the chart has a `y` well and it is empty, the aggregate becomes count. The stored spec keeps everything, as before, so switching chart types restores choices. Wells with the same id, such as `measures` and `levels`, carry over between charts.
- **Readiness.** `wellsReady()` requires `status: 'ready'` and every well at its `min`. A chart can override this with `isReady`; the map uses that for "region or lat+lon".
- **Aggregate.** `def.agg` shows the Aggregate selector, which applies `spec.agg` to the chart's measures. It is enabled once any measure well has a field. Adding the first measure switches Count to Sum.
- **Persistence.** `sanitizeSpec` keeps text-only well lists and primitive options. `reconcileSpec` (when a file changed) and `pruneSpec` (calculated-field renames and deletes) map fields inside `wells` too. All of this is shared code (`src/shared/charts/wells.ts`).
- **Drill-down.** `ChartPick` and `MarkPick` gained `filters?: Filter[]`. A renderer's `pick()` can return explicit filters, such as both ends of a Sankey link. Explore and dashboards apply them as they are.

### Result shape

`ChartRow` gained `path?: string[]` (several dimension values, in well order) and `v?: (number | null)[]` (several measure values, in well order). `ChartResult` gained `stats?: Record<string, number | null>` for scalar results. The Table view falls back to `defaultTable()`, which names the `path` and `v` columns after the wells; a renderer can supply `table()` instead.

### Shared query shapes (`src/main/charts/shapes.ts`, tested)

- `pathRows(ctx, dims, perLevel?)` returns `{ path: [d1, d2…], y }`.
  - It is a multi-level group-by on `ctx.yAgg`.
  - Each level keeps its top `perLevel` values and folds the rest into "Other", so totals stay true.
  - Rows come largest first, capped at 5,000.
  - Dates are binned by `spec.timeBin`, and codes read as their labels.
  - Used by Sankey and sunburst.
- `aggregateMeasures(ctx, measures, { by?, agg?, top? })` returns `{ x: category | 'All', v: [...] }`: measures aggregated per category (the `top` most frequent categories) or over all rows. Used by radar.
- `sampleMeasures(ctx, measures, { color?, sample })` returns `{ v: [...], c? }`: sampled rows that have every measure, with an optional color split (top 7 plus "Other"). Used by parallel coordinates and the scatter matrix.

`QueryContext` gives every query module:

- the fitted `spec`
- `ds` (`ds.table`, `ds.columns`)
- `where` (the filters as a WHERE clause)
- `matched`, `limit`, `agg` and `yAgg`
- `well(id)`, which resolves a well to `ColumnInfo[]` and throws on unknown fields
- `sql`: `run`, `ident`, `lit`, `num`, `and`, `aggExpr`, `dimExpr` and `colorExpr`, the same helpers the legacy charts use

Every field name must go through `sql.ident`, and every value through `sql.lit`.

## Per-chart wells and where each plugs in

| Type (`ChartType`) | Wells (id · accepts · min–max) | Agg / bin | Result | Notes |
|---|---|---|---|---|
| `sankey` | `levels` · dimension · 2–4; `y` · measure · 0–1 | agg | `pathRows` → `{ path, y }` | Renderer: a node per (level, value) and a link per adjacent pair. A `pick` can return filters for both ends. |
| `sunburst` | `levels` · dimension · 2–4 (inner → outer); `y` · measure · 0–1 | agg | `pathRows` → `{ path, y }` (leaves) | The renderer builds the tree and sums the parents. Keep `perLevel` small (about 8). |
| `radar` | `measures` · measure · 3–8; `x` · dimension · 0–1 | agg | `aggregateMeasures(by: x, top: 7)` → `{ x, v }` | Scale each spoke to its own range. |
| `candlestick` | `x` · temporal · 1; `open`, `high`, `low`, `close` · measure · 1 each | bin | `{ x: date, v: [o, h, l, c] }` | Own SQL: open is `arg_min(open, date)`, close is `arg_max(close, date)`, plus max(high) and min(low) per bin. ECharts wants `[o, c, l, h]`. |
| `parallel` | `measures` · measure · 2–12; `color` · dimension · 0–1 | none | `sampleMeasures(sample: ~2000)` → `{ v, c? }` | |
| `scatterMatrix` | `measures` · measure · 2–6; `color` · dimension · 0–1 | none | `sampleMeasures(sample: ~1500)` → `{ v, c? }` | One grid and scatter series per pair. |
| `kpi` | `y` · measure · 0–1; `x` · temporal · 0–1 | agg + bin | `stats: { value, prior }` plus sparkline rows `{ x, y }` | Mainly for dashboards. The comparison period can go in `spec.options`. |
| `map` | `x` · dimension · 0–1, or `lat` + `lon` · numeric · 0–1 each; `y` · measure · 0–1; `color` · dimension · 0–1 (points only) | agg | `{ x: region, y }` or `{ v: [lat, lon], y, n, c? }` | Custom `isReady`. Bundled GeoJSON is registered in the renderer. Put region-name matching in a shared helper. More than 5,000 locations are grouped into the finest grid of cells that fits (`stats.cell`), so every row counts. Display settings live in `spec.options`: `mapStyle` (`heat` for a density heatmap), `mapScale` (`log`, `quantile`) and `mapReverse`; see `shared/charts/map.ts`. |

### Building one chart type: checklist

This is how the eight types were built, and how another type would be added: register it as a placeholder first, then follow the steps.

1. `src/main/charts/<type>.ts`: replace `planned('<type>')` with a `ChartQuery`. Prefer the shapes in `shapes.ts`. Throw readable errors for unusable input.
2. `src/renderer/src/lib/charts/<type>.ts`: replace `planned('<type>')` with `{ option, pick?, table? }`. Build on `../chartKit.ts` (`base`, `groups`, axes, `escapeHtml` for every data string in tooltips, `rampColor`), and on `CATEGORICAL`, `SEQUENTIAL` and `CHROME` from `../theme.ts`. Check both light and dark.
3. `src/shared/charts/<type>.ts`: adjust the wells if needed, set `status: 'ready'`, and add `hint`, `drill`, `title` or `truncatedNote` as needed.
4. Tests: add `scripts/test-<type>.mts` (data layer, following `test-chart-wells.mts`) and list it in the README. Screenshot with `electron scripts/capture-wells.cjs <data> <out> "<Label>,<field>,..."`.

Steps 1 to 3 touch only that chart's three files. Change the shared contracts (`ChartSpec`, `ChartRow`, `QueryContext`, `ChartRenderer`, `chartKit.ts`) only additively, and say so in the PR, because the other charts build on them too.

## Conventions and gotchas

- Relative imports in code reachable from the test scripts use explicit `.ts` extensions; some scripts run under plain `node --experimental-strip-types` without a resolver hook.
- Query modules import only *types* from `db.ts` and reach DuckDB through `ctx.sql`, so there is no import cycle. Renderer modules import `chartKit.ts`, never `chartOption.ts`.
- A cosmetic setting in `spec.options` still re-runs the query, because ChartView keys queries on the whole spec except `opacity` and the overlays (`trend`, `forecast` and `refLines`; a constant reference line needs no query, so only the overlays that do are kept in the key). If that matters, add the key to the exclusion where `key` is built in `ChartView.tsx` (one line).
- Legacy types could move into the registries later, one at a time, by giving them a `ChartDef` and modules. Nothing depends on that happening.
