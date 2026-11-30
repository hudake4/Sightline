# Sightline

Desktop app for exploring data: import a file, profile it, build charts by dragging fields, and let the app point out outliers, relationships, trends and what drives your numbers. Built with Electron, React, TypeScript and DuckDB.

## Run it

Sightline uses its own portable Node 22 in `.tools/` so it does not depend on the Node installed on your machine.

```powershell
. .\env.ps1        # puts the portable Node on PATH for this shell
npm run dev        # start the app with hot reload
npm run build      # production build into out/
npm run start      # run the production build
npm run typecheck
```

Open a file from the app, drop one onto the window, or pass it on the command line (`npm run dev -- path\to\data.csv`). Try `sample-data/retail-orders.csv` (regenerate with `node scripts/make-sample-data.mjs`).

If the app exits immediately with `Cannot read properties of undefined (reading 'whenReady')`, your shell has `ELECTRON_RUN_AS_NODE` set; clear it with `Remove-Item Env:ELECTRON_RUN_AS_NODE`.

## What it does

| Tab | Purpose |
| --- | --- |
| Data | First 200 rows of the file |
| Profile | Per-column type, missing values, distinct counts, distribution, quartiles, outliers, top values; duplicate rows |
| Explore | Drag fields to X / Y / Color shelves; bar, line, area, scatter, histogram, pie, heatmap; aggregation, date grouping, filters; click a mark to drill in; Chart / Table view; PNG export |
| Insights | Automatic findings: missing data, duplicates, outliers, skew, correlations, trends over time |
| Dashboard | Pin charts, rename them, export to PDF. Pins are remembered per file |

The "What drives it?" panel in Explore ranks each category field by the share of variance in the chosen measure that it explains (eta squared), within the current filters.

Formats: CSV, TSV, TXT, Excel (.xlsx, first sheet), Parquet, JSON / JSONL.

## Layout

- `src/main`: Electron main process. `db.ts` holds all DuckDB work (import, profiling, chart queries, insights, drivers). Column names are checked against the dataset and values are escaped before they reach SQL.
- `src/preload`: the typed bridge exposed as `window.sightline`.
- `src/shared/types.ts`: types shared by both sides.
- `src/renderer`: the React UI; `lib/chartOption.ts` turns query results into ECharts options.
- `scripts/`: sample data generator, a data-layer smoke test (`node --experimental-strip-types scripts/smoke-db.mts`) and `capture.cjs`, which drives the built app and saves screenshots.

## Not built yet

Joins across files, calculated fields, saved workspaces, dashboard layout editing and filters shared across charts, other Excel sheets, packaging into an installer.
