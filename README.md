# Sightline

Desktop app for exploring data: import a file (or a table from a SQLite or PostgreSQL database), profile it, build charts by dragging fields, and let the app point out outliers, relationships, trends and what drives your numbers. Combine files with joins, add your own calculated fields, lay out a dashboard, and save the whole session as a workspace. Built with Electron, React, TypeScript and DuckDB.

## See it in action

[![Watch the 4-minute how-to video](docs/media/screenshots/04-explore-bar.png)](docs/media/sightline-how-to.mp4)

**[Watch the how-to video](docs/media/sightline-how-to.mp4)** (4 minutes, no sound): open a file, profile it (and drag the column cards into your own order), browse and arrange the data, build and filter charts (including a colored and heat-mapped Map), add a calculated field, read the Insights, and assemble a dashboard.

| | |
| --- | --- |
| ![Profile tab: type, missing values and distribution of every column](docs/media/screenshots/02-profile.png) | ![Explore tab: a bar chart with a filter added by clicking a bar](docs/media/screenshots/06-explore-filter.png) |
| **Profile**: every column at a glance | **Explore**: drag fields onto shelves, click a mark to drill in, stack filters |
| ![A calculated field with a live preview](docs/media/screenshots/07-calculated-field.png) | ![Average arrest rate by crime type, with the What drives it panel](docs/media/screenshots/08-explore-arrest-rate.png) |
| **Calculated fields** with a live preview | **What drives it?** ranks the fields that explain a measure |
| ![Calendar heatmap of crimes per day](docs/media/screenshots/10-explore-calendar.png) | ![Scatter plot of longitude against latitude, drawing the map of Chicago](docs/media/screenshots/11-explore-scatter.png) |
| **Calendar heatmap**, one square per day | **Scatter**: latitude against longitude draws the city |
| ![Map of crimes as points colored by crime type, with a legend](docs/media/screenshots/18-explore-map-colored.png) | ![Map of crimes as a density heatmap](docs/media/screenshots/19-explore-map-heat.png) |
| **Map**: color points by a field; a crowded map groups nearby locations into cells so every row counts | **Heatmap**: where the crimes concentrate |
| ![Map of country populations on a logarithmic color scale](docs/media/screenshots/20-explore-map-log.png) | ![Map of country populations in quantile classes](docs/media/screenshots/21-explore-map-quantile.png) |
| **Region maps** on a logarithmic scale, so a few huge countries do not wash out the rest | **Quantiles**: every color covers about the same number of countries |
| ![Insights tab: data quality findings with the numbers behind them](docs/media/screenshots/12-insights.png) | ![Dashboard with pinned charts, a heading and renamed cards](docs/media/screenshots/13-dashboard.png) |
| **Insights**: findings with the numbers and what to do next | **Dashboard**: pin, rename, arrange and export to PDF |
| ![Data tab with the Columns menu open: one column hidden, one pinned](docs/media/screenshots/16-data-columns.png) | ![The command palette (Ctrl+K) over the dashboard](docs/media/screenshots/17-command-palette.png) |
| **Data**: sort, search, hide and pin columns, compact rows | **Command palette** (Ctrl+K): every action in one searchable list |
| ![Dashboard in the dark theme](docs/media/screenshots/14-dashboard-dark.png) | ![Explore in the dark theme](docs/media/screenshots/15-explore-dark.png) |
| **Dark theme** (or follow Windows) | Charts follow the theme |

The video and screenshots use the City of Chicago's public crimes data (the export described under [Run it from source](#run-it-from-source)), except the two region maps, which use `sample-data/country-population.csv` (`scripts/capture-map.cjs`, see [Tests and scripts](#tests-and-scripts)). Regenerate them with `scripts/record-howto.cjs` and `scripts/encode-howto.mjs` after a UI change (see [Tests and scripts](#tests-and-scripts)).

## Install (Windows)

Windows x64 builds are attached to each [GitHub release](../../releases):

- `Sightline-Setup-<version>.exe`: per-user installer. It registers "Open with Sightline" for `.csv`, `.tsv`, `.parquet`, `.jsonl`, `.ndjson`, `.xlsx` and `.xlsm`.
- `Sightline-Portable-<version>.exe`: runs without installing. It does not register file associations.

Neither is code-signed yet, so Windows SmartScreen will warn on first run.

## Run it from source

Sightline uses its own portable Node 22 in `.tools/` so it does not depend on the Node installed on your machine.

```powershell
. .\env.ps1        # puts the portable Node, Git and GitHub CLI on PATH for this shell
npm run dev        # start the app with hot reload
npm run build      # production build into out/
npm run start      # run the production build
npm run typecheck
npm run dist       # build the Windows installer and portable exe into release/
```

Open a file from the app, drop one onto the window, or pass it on the command line (`npm run dev -- path\to\data.csv`). Try `sample-data/retail-orders.csv` (regenerate with `node scripts/make-sample-data.mjs`) and `sample-data/products.csv` (regenerate with `node scripts/make-join-sample.mjs`), which joins to it on `product`. `sample-data/country-population.csv` (rounded 2021 populations) is a country field and a measure for the Map chart; try its logarithmic and quantile color scales.

For a larger real-world file, try the Chicago crimes export from the City of Chicago data portal (about 211k rows, 22 columns). It is too big to commit, so keep it outside the repo. `node scripts/smoke-crimes.mts <path>` (or set `SIGHTLINE_EXAMPLE_CSV`) imports, profiles and charts it as a quick check, and the capture scripts take any file as their `<data-file>` argument.

If the app exits immediately with `Cannot read properties of undefined (reading 'whenReady')`, your shell has `ELECTRON_RUN_AS_NODE` set; clear it with `Remove-Item Env:ELECTRON_RUN_AS_NODE`.

## What it does

| Tab | Purpose |
| --- | --- |
| Data | The whole dataset, 100 rows per page: click a column header to sort (ascending, descending, off; empty values always last), search every column at once (ignores case), page with Previous / Next or jump to a page, drag a header edge to resize a column |
| Profile | Per-column type, missing values, distinct counts, distribution, quartiles, outliers, top values; duplicate rows |
| Explore | Drag fields to X / Y / Color shelves; bar, line, area, scatter, bubble (third numeric field sets point size, with an opacity slider), histogram, density (smoothed distribution, optionally split by a field), pie, heatmap, waterfall, funnel, calendar heatmap (daily, one calendar per year), and eight charts with several field shelves each: Sankey, sunburst, radar, candlestick, parallel coordinates, scatter matrix, KPI card and Map (regions, or latitude / longitude points; see the screenshots above); aggregation, date grouping, filters; sort a bar chart's categories by value (high to low or low to high) or by name (A to Z), saved with the chart, and the top-N is taken in that order (so low to high shows the smallest N); add a **trend line** (least squares, with its R squared, per color series) to scatter, bubble, line and area charts, and **average, median or constant reference lines** to bar, line, area, scatter and bubble charts: the numbers are computed in DuckDB over every matching row (not the sampled points), saved with the chart, and drawn in the dashboard and in the PNG, HTML and PDF exports; add a **forecast** to a line chart over dates (Holt's linear smoothing, drawn as an estimate with a 95% band, series by series; a series needs at least 8 periods, at most a quarter of them filled in, and a series that cannot be forecast is named with the reason; the forecast is added to a CSV or Excel export only through the menu entries that say "with forecast"); click a mark to drill in; Chart / Table view; PNG, CSV and Excel export; calculated fields |
| Insights | Automatic findings, each with the numbers behind it, examples and what to do next: duplicates, missing data (and where it clusters), numbers or dates stored as text, placeholder text, inconsistent spellings, outliers and skew, statistically tested correlations, differences between groups, trends and gaps over time. Filter by importance or type; checks that fail are reported instead of hiding the rest; export the list to CSV. **One-click cleaning:** findings that have a fix get a button (remove duplicate rows, convert text to numbers or dates, merge inconsistent spellings, fill or drop empty values); a dialog previews the rows and cells that would change before you apply it. Applied steps are listed at the top of the tab, can be switched off or removed at any time, are saved in the workspace and re-applied on open and Refresh. Your file on disk is never changed |
| Dashboard | Pin charts, arrange and resize them, add headings and notes, filter them together, export to PDF, PNG or HTML |

The "What drives it?" panel in Explore ranks each category field by the share of variance in the chosen measure that it explains (eta squared), within the current filters.

Formats: CSV, TSV, TXT, Excel (`.xlsx`, `.xlsm`), Parquet, JSON / JSONL / NDJSON. **Open from URL…** (sidebar and welcome screen) opens a CSV, TSV, TXT, Parquet or JSON file from a public `https://` address, see below. **Open database…** (sidebar, welcome screen and command palette) opens a table or view of a SQLite file or a PostgreSQL server, see below.

### Open from URL

**Open from URL…** takes one `https://` address, downloads the file in the main process to a temporary folder and loads it like a local file, so Profile, Explore, Insights, joins and the dashboard work on it as usual. The dataset is named after the last part of the address's path (`https://example.org/data/orders.csv?v=2` is `orders.csv`) and its tooltip in the sidebar is the address.

- **What is accepted.** `https://` only, a public host, no `user:password@` in the address. **Blocked (also over https):** `localhost` and `*.localhost`, single-word and local-network names (`router`, `*.local`, `*.internal`, `*.localdomain`, `*.home.arpa`), and any address in loopback (127.0.0.0/8, ::1), private (10/8, 172.16/12, 192.168/16, fc00::/7), link-local (169.254/16 incl. the cloud metadata address 169.254.169.254, fe80::/10), carrier-grade NAT (100.64/10), unspecified (0.0.0.0, ::), multicast or otherwise reserved ranges, in every notation (`127.1`, `0x7f.1`, `2130706433`, `[::ffff:127.0.0.1]`, a trailing dot, upper case). The main process also **resolves the name itself** and refuses it when ANY of its addresses is in those ranges, then connects to exactly the addresses it checked (no second lookup, so DNS cannot change its answer in between; the certificate is still checked against the name), and repeats all of this for every redirect. The type comes from the end of the path (`.csv`, `.tsv`, `.txt`, `.parquet`, `.json`, `.jsonl`, `.ndjson`; the query string and `#fragment` are ignored), or from the server's `Content-Type` when the path says nothing; if neither tells, the dialog says so. Excel workbooks, archives (zip, gzip, ...) and web pages are refused with a reason. Up to 500 MB; no answer, or no data, for 60 seconds ends the download; at most 5 redirects, each one checked like a typed address (a redirect to `http://` is refused).
- **What is sent.** A plain `GET` with `User-Agent: Sightline`. No cookies, no `Authorization` or other headers, nothing about your files or user name, so a file that needs a sign-in cannot be opened this way (the message says so). The window only passes the text to the main process; the rules live in `src/shared/importUrl.ts` (pure, unit-tested) and `src/main/openUrl.ts`.
- **Ports.** The ports browsers refuse (mail, chat, file sharing, X11, ... e.g. 25, 110, 143, 465, 587, 993, 995, 6000-6063, 6665-6669, 6697) are refused with a message. 443, 8443, 8080 and other ordinary ports are fine.
- **Progress and Cancel.** The dialog shows the bytes received (and a percentage when the server announced the size) and a **Cancel download** button (Esc cancels too), then the usual import progress. A cancel or any failure leaves no dataset and no temporary file. Messages are specific: not found (404), refused connection, timeout, a redirect to a non-https address, a web page instead of data, too large.
- **Workspaces.** A saved workspace stores the address verbatim (`source: { "kind": "url", "url": ... }`), never made relative. **If the address holds a token or key in its query string, the workspace file holds it too**; the dialog warns about this. Opening the workspace (and the launch-time restore) downloads the file again; if that fails the dataset sits under **Not loaded** with the reason and **Try again** / **Skip** (there is no file to Locate). Pins and shared dashboard filters follow the dataset by its address, as they follow a file by its path. A build that predates this keeps the entry under Not loaded ("Needs a newer version") and writes it back unchanged.
- **For tests.** `http://` and loopback hosts are refused. Only an unpackaged build started with `SIGHTLINE_TEST_ALLOW_LOOPBACK_HTTP=1` accepts them (loopback only: `localhost`, `*.localhost`, 127.0.0.0/8 and `::1`; every other private address, such as 10.x, 192.168.x or 169.254.169.254, and a name that resolves to one, is still refused, also as a redirect target) (the tests and `scripts/capture-open-url.cjs` use a loopback server); nothing in the window can turn it on.

### Open database

**Open database…** reads tables and views of a **SQLite** file (picked with a file dialog) or a **PostgreSQL** server (host, port, database, user, password and an encryption mode: `verify` by default, `no-verify` or `off`). The dialog lists what the database holds, and every table or view you pick becomes a dataset like any other, so Profile, Explore, Insights, joins, the SQL console and the dashboard work on it. A database dataset is a snapshot taken when it was read.

- **Read-only.** SQLite is opened read-only and PostgreSQL is read inside `BEGIN READ ONLY`, so Sightline never changes your database.
- **Passwords.** The password is sent once to the main process and kept in memory for the session only. It is never written to a workspace, a dataset path, a log or an error message; anything in a saved database source that looks like a secret is dropped when a workspace is read and again when it is written.
- **How it is read.** The main process reads the table and hands it to the normal import (so progress and Cancel work as for a file), with each column typed from the database's own type. No DuckDB extension is downloaded or loaded. Connecting gives up after 15 seconds, and a table of more than 1 GiB (as text) is refused with a message that suggests a smaller table or view.
- **Workspaces and Refresh.** A workspace stores the connection (never the password) and the table, and reads the table again when it opens. Without a remembered password, or if the database cannot be reached, the dataset sits under **Not loaded** with the reason and **Connect…** (it opens the dialog prefilled); a connection that is down is tried once, not once per table. **Refresh** reads the table again with the password the session remembers.
- **Code:** `src/main/database.ts` (connections and reading), `openDatabase.ts` (import and cleanup), `databaseIpc.ts`, `dbCredentials.ts` (the session's passwords) and `src/shared/database.ts` (validation, types, the dataset's reference).

### Refreshing a dataset from disk

When a file changed, the **↻** button next to a dataset's **×** in the sidebar (labelled "Refresh *name* from disk") reads it again; for a dataset opened with **Open from URL…** the same button downloads the address again ("Refresh *name* by downloading it again", with the download's progress and Cancel), and for a database table it reads the table again. The dataset keeps its identity, so the open tab, the Explore chart, filters, calculated fields, the dashboard (pins, layout, dashboard filters) and the workspace's saved state stay as they were. Excel files are re-read from the same worksheet and header row they were opened with. Refresh is not automatic: there is no file watcher.

- **One notice** says what happened: the row counts, columns added, removed or retyped, calculated fields that no longer work (with the reason), the charts that used removed columns, dashboard filters that are now ignored, and joined datasets that are now out of date.
- **Removed columns stay visible.** A chart that used a column the file no longer has is drawn from what is left (a missing measure becomes a row count) and says which columns it lost, in Explore and on each dashboard card. The pin itself is not changed, so the chart comes back if the column returns in a later refresh.
- **Calculated fields** are applied again one by one: one whose input column vanished is reported and dropped, the others keep working. Text-as-number codes are derived from the new data.
- **Sorted bar charts stay sorted.** A bar chart's sort (see Explore) is part of its spec and is kept by a refresh; the new categories appear in the chosen order.
- **Failures are harmless.** A missing or unreadable file, a failed download, a sheet that is gone, or **Cancel** leaves the old data exactly as it was and shows one readable message. Refresh uses the same progress panel and Cancel as opening a file.
- **Not everything can be refreshed.** A joined dataset is a snapshot and has no button (refresh the files it was built from, then close the join and create it again); neither does a dataset that did not come from a file on this computer, an `https://` address or a database table (a saved SQL result, for example).

### Workspaces

The sidebar's **Open**, **Save** and **Save as…** (Ctrl+Shift+O, Ctrl+S, Ctrl+Shift+S) store the session in a `.sightline` file: the open datasets, each one's chart and filters, calculated fields, cleaning steps, joins, saved SQL results, the dashboard (charts, text blocks and their layout) and the active tab. A dataset from a database is stored as its connection and table, never with a password (see Open database). A `.sightline` file passed on the command line opens directly (the installer does not register the `.sightline` extension).

- **Paths.** Data files are stored relative to the workspace file, with the absolute path as a fallback, so you can move a project folder or only the workspace file.
- **Missing files.** A file that cannot be found is listed under **Not loaded** with **Locate…** and **Skip**. The rest of the workspace opens normally, its dashboard charts say which file they need, and nothing is lost on the next save.
- **Autosave.** The session is autosaved to `last-session.sightline` in the app's user data folder and restored on launch, so closing the app never loses work. A restored session counts as unsaved until you save it. A data file passed on the command line is added on top of it.
- **Format.** Versioned JSON. Fields this version does not know about survive a save, and a file saved by a newer format version is refused with a clear message. Dashboards stored by earlier versions in the browser's local storage are migrated once.

### Excel workbooks

A workbook with more than one sheet of data opens a **sheet picker**: each sheet's name, row and column counts and a preview, a header-row number you can change (click a preview row to set it), and a checkbox per sheet. Each chosen sheet becomes its own dataset named `file.xlsx / Sheet`. A workbook with a single data sheet opens straight away.

Title rows above the header are skipped. Merged cells, a header that spans several rows, a header that looks like data, and blank or duplicate column names are reported as warnings instead of being imported silently. Sheets are matched by name wherever Sightline refers to a dataset: pins, joins, shared filters and workspaces.

### Calculated fields

In Explore, **+ New calculated field** defines a field from a name and an expression, for example `profit / sales` or `CASE WHEN [Order Date] >= DATE('2024-01-01') THEN 'Recent' ELSE 'Older' END`. A live preview shows the result type (Measure or Dimension), how many rows have a value, and the first rows; errors point at the offending character. Calculated fields work wherever a column does: shelves, filters, Profile, Insights and drivers, and they can use the calculated fields defined before them.

- **Language.** Arithmetic, `||`, comparisons, `AND` / `OR` / `NOT`, `IS [NOT] NULL`, `[NOT] IN (...)`, `CASE WHEN` and `IF`, plus a fixed set of numeric, null-handling, text, date and conversion functions (`ROUND`, `BIN`, `CLAMP`, `COALESCE`, `UPPER`, `LPAD`, `SUBSTR`, `YEAR`, `DATETRUNC`, `DATEADD`, `MAKEDATE`, `NUMBER`, `TEXT`, `DATE`, ...) and regular expressions (`REGEXP_MATCH`, `REGEXP_EXTRACT`, `REGEXP_REPLACE`; the pattern is quoted text, never a field, and starts with `(?i)` to ignore case). Names with spaces go in `[brackets]`, text in `'single quotes'`. Division by zero, an impossible date (`MAKEDATE(2023, 2, 29)`) or a `DATEADD` that overflows gives an empty value.
- **Safety.** An expression is tokenized and parsed in `src/main/calc.ts`, and SQL is generated only from the parse tree: your text is never pasted into SQL. Semicolons, comments, subqueries, SQL keywords, unknown functions and casts are rejected. Limits: 4000 characters per expression, 100 fields per dataset.
- **Scope.** Calculated fields are row-level: there is no `SUM()` or `AVG()` inside an expression, and no level-of-detail calculations. They are saved in the workspace and re-applied when it is opened.

### Text as numbers

Text columns can't go where a number is needed (a scatter axis, an average, a correlation). So every text column with 2 to 30 distinct values gets a numeric twin automatically, listed under **Text as numbers** in the field list as `region #`, `segment #` and so on. Nothing to set up, and the imported data is untouched.

- **Dictionary.** Value *n* of a code stands for the *n*-th label of its dictionary, which is A to Z, or the natural order when every value belongs to a known scale: `Low` / `Medium` / `High`, `Never` ... `Always`, `Strongly disagree` ... `Strongly agree`, weekdays and months. Hover a field to see its dictionary.
- **Charts keep the words.** A code used as the color names the legend with its labels, a code on a bar, line, area, pie or heatmap axis shows its labels in code order, and on a scatter axis (or as the average of a code) the ticks and tooltips name the nearest label. Filters list labels, and clicking a mark drills into the right code.
- **What is left out.** Unique columns (identifiers) and columns with more than 30 values are not coded; neither are the codes shown in the Data tab, Profile or Insights, so they never add noise or correlations between categories. Histograms take real numbers only. Calculated fields can read a code, but cannot reuse its name.
- **Workspaces.** The dictionary is derived from the data every time a file loads, so workspaces do not store it, and a joined dataset derives its own from the joined text.

### Joining files

With two datasets loaded, **Join datasets…** in the sidebar combines them on one or more key columns (inner, left, right or full). The dialog previews the result and shows how many rows matched and how many exist on only one side. It warns when duplicate keys would inflate the row count and when columns are renamed (a column on both sides gets the dataset name as a suffix), and it refuses key columns of different types or a join with no matching rows instead of casting silently. The result is a new dataset that works in every tab.

A joined dataset is a snapshot taken when it was created, and an existing join cannot be edited (create a new one). Refreshing one of its input files does not rebuild it: the notice lists joins that are now out of date, and you close the join and create it again (creating a join that is already open returns the open one). It is saved in a workspace as its definition, never as rows, and rebuilt from the files when the workspace opens; if a file it reads is not open, the join stays in the workspace under **Not loaded** and the dashboard offers **Re-create join**. A join is capped at 50 million rows.

### SQL console

The **SQL** tab runs read-only queries against the datasets that are open, for the questions the chart builder cannot ask. Datasets are tables named after their file (`retail-orders.csv` is `retail_orders`; a name that is already taken gets `_2`, `_3`, in the order the datasets were opened). The list beside the editor shows every table and its columns, with the type; clicking a name puts it into the query at the cursor. Calculated fields are columns; the numeric codes Sightline derives from text columns are not. **Ctrl+Enter** runs the query and **Cancel** stops one that is running.

- **What is allowed.** One statement that reads: `SELECT`, `WITH`, `VALUES`, `FROM …`, joins between datasets, window functions, subqueries, `PIVOT`/`UNPIVOT` clauses, and the table functions `range`, `generate_series`, `unnest`, `repeat_row`, `json_each` and `json_tree`. Everything else is refused with a message that says why: writes (`INSERT`, `UPDATE`, `DELETE`, `CREATE`, `DROP`, `ALTER`, `COPY`), commands (`ATTACH`, `INSTALL`, `LOAD`, `SET`, `PRAGMA`, `CALL`, `EXPLAIN`, `DESCRIBE`, `SHOW`, `SUMMARIZE`), more than one statement, reading files or web addresses (`read_csv`, `read_parquet`, `glob`, `FROM 'file.csv'` …), the database catalog (`information_schema`, `duckdb_tables()`), and functions that are not built in.
- **How that is enforced** (`src/main/sqlConsole.ts`, tried by `scripts/hostile-sql.mts`): DuckDB's own parser accepts only a `SELECT`-style statement and gives a syntax tree; an allow-list over that tree accepts only the open datasets (or a query's own CTEs) as tables, only the table functions above, and only built-in functions; the query then runs in a read-only transaction on a connection of its own, so even a statement that got past both could not write; extension autoload and autoinstall are switched off for the whole app. Nothing is judged by searching the text, so comments, quoting and letter case hide nothing.
- **Limits.** The window shows up to 10,000 rows (and at most a million cells); a query still running after 30 seconds is stopped; text cells over 10,000 characters are shortened on screen; a query is at most 20,000 characters.
- **Export result** writes every row of the query (not only the rows shown) to CSV or Excel, with the same formula protection as the other exports. **Save as dataset…** runs the query again and keeps the whole result as a new dataset, which works in every tab and can be queried by its name. A saved result is stored in a workspace as its query, never as rows, and rebuilt after the datasets it reads are loaded; if one of them is not open it stays under **Not loaded**. Like a join it is a snapshot: refreshing a dataset does not rebuild a result made from it.

### Dashboard

- **Layout.** The page is a 12-column grid. Drag a card's right edge to snap its width to whole columns (3 to 12), or pick a width in the card's **Options** (⋯) menu, which also sets Normal or Tall height. Drag a card by its handle to reorder it, or focus the handle and use the arrow keys (Earlier/Later in Options work too). The tools show when you point at a card or tab to it. **Add heading** and **Add text** insert notes between charts.
- **Command palette.** Ctrl+K opens a palette of every action; Ctrl+J jumps to a field or shelf on the Explore tab.
- **Dashboard filters.** A filter bar above the grid applies to every chart from the same file (or worksheet). A chart's own filter on the same field overrides the shared one, and a chart can opt out. Optionally, clicking a mark on one chart sets a dashboard filter that the others follow.
- **Card actions.** Each chart card's **Options** (⋯) menu has **Click a mark**, which sets what clicking a mark on that card does: **Filter other charts** (sets a dashboard filter, as above), **Highlight related marks** (dims the marks that do not match on the bar, line, area and pie charts from the same file, without filtering anything; click the mark again or choose **Clear highlight** to stop), or **Nothing**. A card with no choice follows the **Click a mark to filter other charts** switch, so existing dashboards behave as before. The choice is saved with the card in the workspace; a highlight is not, and is not drawn in the exports. **Open in Explore** in the same menu shows the card's chart in Explore, with the filters it is drawn with (it replaces that dataset's Explore chart; Undo brings the old one back).
- **Export.** The **Export** menu in the dashboard bar saves the dashboard as PDF, PNG or HTML. All three follow the on-screen layout in a light theme (whatever the app theme), leave out the editing controls, and include a `Dashboard filters: ...` line when dashboard filters are active. A card in Table view is exported as its chart.
  - **PDF.** A4 landscape; a card is never split across pages.
  - **PNG.** One picture of the whole dashboard at the paper width, at 2x and full height, however tall it is. A dashboard so tall that 2x would pass 16,384 pixels is saved at a lower scale (down to 0.5x) and the status line says so; beyond that, use HTML or PDF.
  - **HTML.** One self-contained file: styles inline, every chart a `data:` image, no script and nothing loaded from elsewhere, so it opens offline. Titles, text blocks and filter values are HTML-escaped. A very long card title is cut with an ellipsis, as on screen.

### Exporting data

(The dashboard has its own Export menu; see **Dashboard** above.)

- **Chart result.** In Explore, **Export ▾** next to Save PNG writes the current chart's result to CSV or Excel (`.xlsx`): the rows and headings of the Table view, so a code from *Text as numbers* is saved as its label ("Medium", "1.7 (≈ Medium)") and every column is named as in the table. The Table view lists the first 500 rows; the file has all of the result (a bar chart's top categories, a scatter plot's 5,000 sampled points). Numbers keep their full precision, trimmed to the 15 digits Excel holds.
- **Data rows.** *Data rows as CSV / Excel* writes the active dataset's rows that pass the chart's current filters: the imported columns and your calculated fields, in their original types. The automatic *Text as numbers* columns are left out, as in the Data tab. CSV goes straight through DuckDB (`COPY ... TO`) and Excel is written row by row from a streamed query, so a large dataset is never held in memory at once (a million rows takes roughly ten seconds).
- **Findings.** The Insights tab's **Export CSV** saves the listed findings (after the importance and type filters) with their title, type, importance, summary, the numbers behind them, the fields involved, examples and what to do next.
- **Where files go.** The location always comes from the native save dialog (also for the dashboard PDF, PNG and HTML): the page only says what to export and in which format, never where to write. Files are written under a temporary name and renamed when complete, so a failure (a read-only folder, a file open in Excel) leaves the old file untouched. Success and failure are shown under the chart header or the findings filters.
- **CSV details.** UTF-8 with a byte order mark so Excel shows accents and non-Latin text correctly; fields containing commas, quotes or line breaks are quoted; a missing value is an empty field. Dates are `YYYY-MM-DD`.
- **Excel details.** One sheet with a bold, frozen header row; numbers, dates and booleans keep their types. A sheet holds 1,048,576 rows, so a larger dataset is cut after 1,048,575 rows and the message says how many rows were written and that CSV has them all (the file is complete and opens normally). Text longer than Excel's 32,767-character cell limit is shortened and counted in the message, control characters Excel cannot store are removed, and dates before 1900 are kept as text.
- **Spreadsheet formula injection.** A cell that starts with `=`, `+`, `-`, `@`, a tab or a carriage return can run as a formula when a file is opened in Excel, LibreOffice or Sheets. In CSV, such **text** (including column headings) gets a leading apostrophe, so `=1+1` is saved as `'=1+1` and shown as text. Numbers, dates and booleans are never touched, so a negative number stays a number; the price is that a text value such as `-5` or `+1 555 0100` gains the apostrophe. In xlsx the same text is stored as a string cell, which Excel does not evaluate, so the value is kept exactly.

### Undo and redo

**Ctrl+Z** undoes and **Ctrl+Shift+Z** (or **Ctrl+Y**) redoes the last change to a chart or the dashboard, with two buttons that name the step ("Undo Change chart type"). The undoable document is each dataset's chart, the dashboard's pins and layout, and the dashboard filters. The history holds 100 steps for the session only; a run of related edits (typing a constant, dragging a card, renaming) is one step, and undo takes you to the place where the step was made. A text field keeps its own Ctrl+Z. Loading or refreshing a dataset is never rolled back, and undo is paused while data loads. Each step is announced to screen readers. The code is `src/renderer/src/lib/history.ts` and `undoDoc.ts`.

### Appearance

The theme follows Windows or is set to light or dark, and the chart colors come from one of five palettes (Default, Colorblind-safe, Vivid, Earth, Ocean) or eight custom colors, set in the **Chart colors…** dialog (sidebar, or the command palette). These choices are kept on this computer, not in workspace files. Exports are always drawn in the light theme.

### Accessibility

Charts are drawn on a canvas, which a screen reader cannot read, so every chart (in Explore and on dashboard cards) carries a text alternative:

- **Label.** The chart is an `img` whose `aria-label` gives its title, kind and fields, then a one-line reading of the drawn result: for a bar chart `Sum of Sales by Region (bar chart). Fields: Region, Sales. 3 categories; highest East (1,200.5), lowest West (30).` Other chart types say what fits them (a line chart also says where it starts and ends, a histogram its tallest bin, a scatter plot the range of each axis, a KPI its number). The label follows the data: it changes with filters and fields, and an empty result reads "No rows match the current filters". A chart that is not drawn yet (for example it is waiting for a field) says "Not drawn yet:" followed by the on-screen prompt. A dashboard card uses the card's own title. The sentence is built from the Table view's data (`lib/chartSummary.ts`), so it matches the table.
- **Table view as the equivalent.** The Table view lists every value (the first 500 rows) as a real table: captioned with the chart's title, with column headers, inside a named region that can take keyboard focus and be scrolled with the arrow keys. In Explore it is the **Chart / Table** switch above the chart. Each dashboard card has the same **Chart / Table** switch in its controls. A card's view is not saved with the workspace, and the PDF always shows the chart.
- **ECharts' own `aria` option is not turned on.** It writes its own generic description to the same attribute, which would replace the label above, and its optional decal patterns would change how every chart looks.

This has been checked against the DOM (roles, names and the table's structure) and through Windows UI Automation, the interface Narrator and NVDA read: the built app exposes each chart as a graphic with the full label as its name. Nobody has yet listened to Narrator, NVDA or JAWS read the labels aloud, so how they sound is untested.

## Layout

- `src/main`: Electron main process. `db.ts` holds the DuckDB work (import, profiling, chart queries, drivers). Column names are checked against the dataset and values are escaped before they reach SQL. Alongside it: `insights.ts` and `insightStats.ts` (the independent checks behind the Insights tab and their statistics), `excel.ts` (sheets and header detection), `calc.ts` and `calcFields.ts` (calculated fields and the automatic codes of text columns), `join.ts`, `cleaning.ts` and `cleanSql.ts` (one-click cleaning steps, and the SQL that Insights and cleaning share for what counts as a number, a date or the same spelling), `overlays.ts` (trend lines, reference-line levels and forecasts, worked out in DuckDB), `charts/` (the query of each extended chart type; see `docs/chart-types-design.md`), `sqlConsole.ts` (the read-only SQL console, see above), `queryChannels.ts` (cancellable queries, below), `importIpc.ts` (import progress and cancel, below), `workspaceFile.ts` / `workspaceIpc.ts` (workspace files, autosave and dialogs), `exportData.ts` / `exportIpc.ts` (CSV and Excel export; the first knows nothing of Electron, the second asks where to save), `exportDashboard.ts` / `exportDashboardIpc.ts` (dashboard PNG and HTML export), `refresh.ts` / `refreshIpc.ts` (Refresh, below), `openUrl.ts` / `openUrlIpc.ts` / `hostGuard.ts` (Open from URL; the last judges a host name by the addresses it resolves to), `database.ts` / `openDatabase.ts` / `databaseIpc.ts` / `dbCredentials.ts` (Open database: connections, reading, the session's passwords), and `updater.ts` / `updateController.ts` (auto-update, see Packaging below; the controller knows nothing of Electron, `src/shared/updateState.ts` holds the pure decisions and the prompt wording).
- `src/preload`: the typed bridge exposed as `window.sightline`. Its main-to-window events (`onImportProgress`, `onUpdateState`) are made by one `subscribe` helper; a new event follows that pattern.
- `src/shared`: code used by both sides: `types.ts`, `codes.ts` (code dictionaries and their ordering), `workspace.ts` (the workspace file format and its validation) `join.ts` (how a join and its inputs are identified), `sql.ts` (the SQL console's table names, limits and result type), `database.ts` (database connection checks, column types and the dataset's reference), `forecast.ts`, `cleaning.ts` and `insightExport.ts` (the findings as a table, and their labels), `overlays.ts` (which charts can draw trend and reference lines, and what is saved for them), `importUrl.ts` (the Open from URL rules), `refresh.ts` (what Refresh re-reads and what it reports), `barSort.ts` and `calendar.ts` (bar-chart sort orders and the calendar heatmap's helpers), `dashboardSnapshot.ts` (the dashboard as data for the PNG and HTML exports), `charts/` (each extended chart type's definition and field wells) and `geo/` (finding and matching the regions of a map).
- `src/renderer`: the React UI. `lib/chartOption.ts` turns query results into ECharts options for the older chart types, and `lib/charts/` with `lib/chartKit.ts` does the same for each extended one; `lib/workspaceState.ts` maps app state to and from the workspace format; `lib/dashLayout.ts` and `lib/sharedFilters.ts` hold the dashboard's ordering and filter logic as pure functions; `lib/resultTable.ts` builds the Table view's data, which both the view and the export use; `lib/chartSummary.ts` turns that data into the chart's text alternative (see Accessibility).
- **Cancellable queries.** The shared DuckDB connection runs one statement at a time, so a stale query used to make every newer one wait. A chart (and the "What drives it?" panel) now sends its requests on a channel of its own (`window.sightline.chart(spec, channel)`). A new request on a channel interrupts the previous one, which rejects with a `[superseded]` message that the UI ignores; the chart also cancels when it goes away. Such requests run on a connection borrowed from a small pool (not the shared one), so an interrupt never reaches other work. Requests without a channel behave as before. A cleaning preview uses a channel in the same way. Insights, profiles and filter values are not cancellable.
- **Import progress and Cancel.** Loading a file (Open data, chosen sheets, the files of a workspace) is an *operation*: `importIpc.ts` gives it an id and an `AbortController`, `db.importFile(path, sheet, { signal, onProgress, ... })` does the work on a connection of its own (the same pool as above, one channel per import so two imports never cancel each other), and the window gets `import-progress` events (`window.sightline.onImportProgress`) and can call `window.sightline.cancelImport(op)`. After a short delay the sidebar shows the file, a progress bar and **Cancel**. DuckDB reports a percentage where it can (Parquet and JSON scans); for CSV it cannot during type detection, which reads the whole file first, so the bar is indeterminate and shows elapsed time. Cancel rejects the import at once with `ImportCanceledError`, skips the rest of the batch, and removes the half-built table, view and Excel temp folder as soon as DuckDB lets go. The shared connection is free throughout. In a workspace, files not loaded yet appear under **Not loaded** (Locate brings them back) instead of being lost. `importFile` also takes `replaceId` (re-import into an existing dataset id, swapped in only when complete), `origin` (name and path to record when the file read is a temp copy, e.g. of a download) and `format`; see the comment above `ImportOptions` in `db.ts`.
- **Open from URL.** `src/shared/importUrl.ts` holds the pure rules (`validateImportUrl`, `resolveFormat`, `sniffContent`, messages); `src/main/openUrl.ts` downloads to a temp folder and imports it with `db.importFile(file, undefined, { format, origin: { path: url, name } })`, so the dataset's `path` is the address. `openUrlDataset(url, { run }, replaceId?)` is the one call for download plus import (the workspace loader uses it, and so does Refresh of a URL dataset, with `replaceId`); `openUrlIpc.ts` registers `open-url`.
- `scripts/`: sample data generators, the Node test scripts, and the driver scripts (`record-howto.cjs` and `encode-howto.mjs` make the media in `docs/media/`). Vitest tests (`*.test.ts`, `*.test.tsx`) sit beside the code in `src/` (see Tests and scripts).
- `build/`: the app icon (`node scripts/make-icon.mjs` regenerates it).

## Tests and scripts

There are two suites. `npm test` runs both and exits non-zero if either fails (CI runs it on every pull request):

| Suite | Where | Covers | Run on its own |
| --- | --- | --- | --- |
| Node scripts | `scripts/test-*.mts`, `smoke-*.mts`, `hostile-*.mts` | Everything that needs DuckDB, exceljs or the file system, plus the older pure-logic checks. They stay the source of truth for data-layer behaviour. | `node --experimental-strip-types scripts/<name>.mts` |
| Vitest | `src/**/*.test.ts` and `src/**/*.test.tsx`, beside the code they test | Pure renderer and shared code (for example `lib/dashLayout`, `lib/chartOption`, `shared/workspace`, `shared/cleaning`), the main-process IPC handlers and window setup against a stand-in for Electron (`src/main/testing/electronMock.ts`), the preload bridge, and the React components and `App` in a DOM environment (happy-dom and Testing Library). Component tests start with `// @vitest-environment happy-dom` and install a stand-in for the `window.sightline` bridge (`src/renderer/src/testing/sightline.ts`); ECharts is mocked. Every `*.test.ts` and `*.test.tsx` file in `src/` is run. | `npm run test:unit` |

Filters: `npm test -- <substring> ...` applies the substrings to both suites. A script runs when its file name contains one, and Vitest runs the test files whose path contains one, so `npm test -- dash` runs `scripts/test-dash-layout.mts` and `dashLayout.test.ts`. A run fails when the substrings match nothing in either suite. To run just Vitest: `npm run test:unit -- <substring>` (or `npx vitest` for watch mode).

Vitest tests import `describe`, `it` and `expect` from `vitest` explicitly (there are no globals), so test types do not reach the app's type surface. They are typechecked with the app by `npm run typecheck` and linted by `npm run lint`, and they are never part of the build output. The config is `vitest.config.mts`. Test the structure of what a function returns rather than incidental details such as the order of bar categories, which the chart sort controls.

Coverage: `npm run coverage` runs the Node scripts under c8 and Vitest with V8 coverage, merges them by line (a line counts if either suite ran it) and writes `coverage/summary.md` (`coverage/` is git-ignored). `npm run coverage -- --check` also fails when the merged figure, or an area's, is below `scripts/coverage-threshold.json`; CI runs that as the *Coverage* job. Raise the threshold when coverage rises; do not lower it to make a change pass.

End-to-end: `npm run test:e2e` builds the app, launches it under Electron on a small generated CSV (`scripts/e2e-smoke.cjs`, started by `scripts/run-e2e.mjs`) and checks that the window, the preload bridge, DuckDB and the Profile, Explore, Data and Insights tabs work together. It needs a display, so it is not part of `npm test` or CI.

Playwright end-to-end tests: `npm run test:e2e:playwright` builds the app and runs `e2e/*.spec.ts`, which drive the built app through its real window with Playwright's Electron support: import a CSV (also as a launch path), profile it, draw a chart in Explore, and save and open a workspace. Each test uses a throwaway profile (`--user-data-dir`) and `SIGHTLINE_SESSION_DIR`, so it never touches your real session. The native file dialogs cannot be clicked, so the tests make the main process answer them (`e2e/app.ts`). No browser download is needed. CI runs these as the *End-to-end tests* job on a Windows runner, and failure details (`test-results/`) are uploaded as an artifact.

### Node scripts

The scripts run on Node directly and need no Electron:

```powershell
node --experimental-strip-types scripts/smoke-db.mts           # data layer: import, profile, charts, insights, drivers
node --experimental-strip-types scripts/test-data-page.mts     # Data tab paging: sort, search, totals, hostile names and search text
node --experimental-strip-types scripts/test-insights.mts      # insights: statistics, planted data problems, hostile inputs
node --experimental-strip-types scripts/smoke-excel.mts        # sheets, header detection, layout warnings
node --experimental-strip-types scripts/smoke-calc.mts         # calculated fields
node --experimental-strip-types scripts/smoke-codes.mts        # numeric codes for text columns and their dictionaries
node --experimental-strip-types scripts/hostile-calc.mts       # injection and oversized-input attempts on expressions
node --experimental-strip-types scripts/hostile-sql.mts        # the SQL console: writes, files, the catalog, extensions, extra statements, limits, cancelling; nothing is left changed
node --experimental-strip-types scripts/test-sql-console.mts   # the SQL console: names, result types and order, calculated fields, save as dataset, CSV / Excel export, workspace round trip
node --experimental-strip-types scripts/smoke-join.mts         # joins, key checks, collisions, hostile names
node --experimental-strip-types scripts/smoke-workspace.mts    # workspace format and the save / open round trip
node --experimental-strip-types scripts/smoke-plots.mts        # bubble and density charts: sampling, KDE accuracy, workspace round trip
node --experimental-strip-types scripts/test-dash-layout.mts   # dashboard ordering and layout
node --experimental-strip-types scripts/test-shared-filters.mts
node --experimental-strip-types scripts/test-chart-summary.mts # the text alternative of each chart type
node --experimental-strip-types scripts/test-flow.mts          # waterfall / funnel shaping and queries
node --experimental-strip-types scripts/test-chart-wells.mts   # extended chart registries, field wells, multi-field query shapes
node --experimental-strip-types scripts/test-chart-overlays.mts # trend and reference lines: fits and levels checked against plain JavaScript maths, sampling, series, dates, saved specs
node --experimental-strip-types scripts/test-sunburst-sankey.mts   # sunburst and Sankey queries and options
node --experimental-strip-types scripts/test-kpi-radar.mts     # KPI cards and radar queries and options
node --experimental-strip-types scripts/test-ohlc-multi.mts    # candlestick, parallel coordinates, scatter matrix
node --experimental-strip-types scripts/test-map.mts           # map: geo detection, region matching, queries, options
node --experimental-strip-types scripts/test-query-cancel.mts  # stale chart queries are interrupted, not queued (builds a table of up to 60M rows)
node --experimental-strip-types scripts/test-import-cancel.mts  # import progress and Cancel on a generated 6M-row CSV and an 18M-row Parquet file (SIGHTLINE_TEST_ROWS=n to resize): no leftovers, concurrent imports, Excel, workspace restore
node --experimental-strip-types scripts/test-import-progress.mts  # the renderer's progress helper (percent, label, indeterminate)
node --experimental-strip-types scripts/test-refresh-helpers.mts  # Refresh: column diff, what to re-read, chart specs fitted to new columns, the notice text
node --experimental-strip-types scripts/test-refresh.mts       # Refresh on real DuckDB: same id, calculated fields, codes, missing or unreadable file, Excel sheet and header row, cancel, a chart reading the old table
node --experimental-strip-types scripts/test-refresh-integration.mts  # Refresh of a dataset opened from a URL (loopback server): same id, progress, failure and Cancel keep the old data; a bar chart's sort survives a refresh
node --experimental-strip-types scripts/test-open-url.mts      # the pure URL rules: scheme, credentials, type from path / Content-Type, messages, download progress text
node --experimental-strip-types scripts/test-open-url-download.mts  # Open from URL against a loopback HTTP server: CSV / Parquet / JSON, 404, refused, timeout, redirects, HTML, size, request headers, names that resolve to private addresses (stub DNS) and per-hop re-checks, cancel, no temp leftovers
node --experimental-strip-types scripts/test-open-url-malformed.mts  # Open from URL against a raw TCP server answering badly: status 999 / 600 / 101, 1xx, a cut-off answer, garbage, Cancel and the timers; always settles, no uncaught exception, nothing left behind
node --experimental-strip-types scripts/test-open-url-tls.mts  # a self-signed https server (certificate generated at run time) and the certificate failure message
node --experimental-strip-types scripts/test-open-url-workspace.mts # URL datasets in workspaces: verbatim save, reopen by download, pins, shared filters, failure, old-build format
node --experimental-strip-types scripts/test-export.mts        # CSV / xlsx export: quoting, filters, formula injection, round trips, Excel's row limit (EXPORT_BIG=1 adds a 1.1M-row run)
node --experimental-strip-types scripts/test-calendar.mts      # calendar heatmap: the year and layout helpers and the daily query
node --experimental-strip-types scripts/test-dashboard-export.mts  # dashboard PNG / HTML export: snapshot validation, escaping, offline HTML, save-dialog and failure handling
node --experimental-strip-types scripts/test-bar-sort.mts      # bar chart sort: order and top-N in the query, drawing order, Table view / export order, workspace round trip
node --experimental-strip-types scripts/test-cleaning.mts      # cleaning: the DuckDB syntax it relies on, then every step kind against a planted dataset
node --experimental-strip-types scripts/test-forecast.mts      # forecast: per series, with a band, never among the rows, refused with a reason for a short, gappy, stopped or cut-off series
node --experimental-strip-types scripts/test-database-sqlite.mts     # Open database, SQLite: types, values (leading zeros, NULL vs empty, 64-bit integers), bad file or table, Cancel leaves nothing behind
node --experimental-strip-types scripts/test-database-postgres.mts    # Open database, PostgreSQL: types, values, errors that never contain the password, Cancel. Needs a server you can write to (SIGHTLINE_TEST_PG=postgres://user:password@host:5432/database); without one it says so and passes
node --experimental-strip-types --no-warnings scripts/test-database-workspace.mts  # databases in workspaces: a source is saved without a password, reopens by reading the table, Refresh, Not loaded with the reason when the database is down
node --experimental-strip-types scripts/test-open-url-memory.mts    # Open from URL streams: memory stays flat while about 160 MB arrives and the file on disk is what the server sent (loopback only)
node --experimental-strip-types scripts/test-updater.mts       # auto-update flow: a real electron-updater against a local feed (available, downloaded, error, portable, one check per launch)
```

`npm test` runs all of them first (`scripts/run-tests.mjs`: every `test-*.mts`, `smoke-*.mts` and `hostile-*.mts`), carries on after a failure, then runs Vitest and exits non-zero if any script or Vitest failed. Pass substrings to run a subset: `npm test -- calc join`.

### Lint

`npm run lint:install` once (installs ESLint into `tools/lint`, kept apart from the app because typescript-eslint cannot use the TypeScript 7 compiler the app builds with), then `npm run lint`. Only real problems are errors (for example `react-hooks/rules-of-hooks`); `exhaustive-deps` and the stylistic rules are warnings. The config is `tools/lint/eslint.config.mjs`.

Scripts that drive the built app (`npm run build` first) and save screenshots:

| Script | What it does |
| --- | --- |
| `capture.cjs`, `capture-calc.cjs`, `capture-codes.cjs` | Screenshots of the tabs, of the calculated-field flow, and of charts that use text-as-number codes. They use their own profile and session folder under `<out>`, so your real session is left alone. |
| `capture-plots.cjs <data> <out> chart,x,y[,agg[,bin]] ...` | Draws the given charts in Explore in light and dark and saves a screenshot of each. Uses its own profile and session. |
| `capture-a11y.cjs <data> <out> [--x=F --y=F --hist=F]` | Accessibility check of charts: prints and asserts the `aria-label` of the dashboard and Explore charts, the Chart / Table switches and the Table view's region, caption and headers (exit code 1 on a failure); saves screenshots. Needs a category, a numeric measure and a numeric field (defaults suit `sample-data/retail-orders.csv`). Uses its own profile. |
| `capture-overlays.cjs <data> <out> chart,x,y[,agg[,bin]]+trend+average+median+constant=<n> ...` | Draws charts with trend and reference lines in light and dark. With `SIGHTLINE_CAPTURE_PIN=1` it also pins each chart and checks what the dashboard exports read (picture and text alternative) and that the autosaved session holds the settings on the chart and its pin. Uses its own profile and session. |
| `capture-wells.cjs <data> <out> "Label[,field...]" ...` | Screenshots of extended chart types with the given fields added to their multi-field wells. See `docs/chart-types-design.md`. |
| `capture-calendar.cjs <data> <out> <light or dark> <date-field> <measure> <text-field>` | The calendar heatmap in the chosen theme, its Table view, and a pinned calendar whose X is not a date (empty state). |
| `capture-kpi-radar.cjs <data> <out>` | The KPI and radar charts in light and dark at several chart sizes (a KPI is a dashboard tile, so how it scales down matters). Wants a file with sales, profit, quantity, region, category and order_date. |
| `capture-ohlc-multi.cjs <data> <out> <shot> [<shot> ...]` | The candlestick, parallel-coordinates and scatter-matrix charts in light and dark; a shot is `<Chart label>;<shelf label>=<field>;...`, so single-field shelves can be filled too. |
| `capture-sql.cjs <scratch> <out> <data>` | The SQL tab: a query in light and dark, an error, refused queries (a file read, a write), save as a dataset and CSV export, with the native dialogs stubbed. |
| `capture-open-database.cjs <out> [light or dark] [dialog or restore]` | Open database: validation, a wrong password, the table picker and opening tables from a SQLite file it makes (the PostgreSQL half runs when `SIGHTLINE_TEST_PG` names a server you can write to); `restore` checks a saved session's tables, **Not loaded** and **Connect…**. |
| `capture-undo.cjs <main or restart or cap> <data> <out> [light or dark]` | Undo and redo in the built app, checked against the screen and the autosaved session: the acceptance checks, a restart on the saved session, and the 100-step cap. |
| `capture-ui-round2.cjs <scratch> <out> <data>`, `capture-ui-round3.cjs <scratch> <out> <data>` | The UI passes of issues #90 and #96 (tab order and the locked-tab reason, toasts, empty states, the collapsible Explore panels, the icon rail, shortcuts, the command palette, Ctrl+J, Data tab column controls, the dashboard grid, narrow windows). Print PASS / FAIL lines and exit 1 on a failure. |
| `capture-data.cjs <data> <out>` | The Data tab: sort cycle, search, paging, jump to page, empty result and column resizing. Uses its own profile and session. |
| `capture-export.cjs <data> <out>` | The export menu, success, failure and cancelled-dialog messages, and the findings export, with the save dialog answered by a file in `<out>/files`. Uses its own profile. |
| `capture-dashboard.cjs <data> <out>` | Dashboard layout editing, reload and PDF export. Uses its own profile. |
| `capture-card-actions.cjs <data> <out>` | Dashboard card actions (#59): clicks real chart marks with the three click actions (filter, highlight, nothing), checks the highlight note, the filters and the announcement, the saved action after a reload, and **Open in Explore** (exit code 1 on a failure); saves screenshots. Needs the columns of `sample-data/retail-orders.csv`. Uses its own profile and session folder. |
| `capture-dashboard-export.cjs <data> <out>` | Dashboard PNG, HTML and PDF export through the Export menu with the keyboard: checks the files (full height, light theme, filter line, offline HTML, layout against the live paper layout), cancel and failure, and saves screenshots. `SIGHTLINE_CAPTURE_THEME=dark` for the dark app theme; `SIGHTLINE_CAPTURE_STRESS=1` for a dashboard too tall for 2x. Uses its own profile. |
| `capture-sort.cjs <phase> <scratch> <out> <data>` | The bar chart's **Sort categories** control (phases `explore`, `build`, `open`): each sort in light and dark, the Table view in the same order, the control hidden for other chart types, a keyboard-only change, and the sort restored from a saved workspace. Written for `sample-data/retail-orders.csv`. Uses its own profile. |
| `capture-map.cjs <data> <out> <shot> [<shot> ...]` | The Map chart in light and dark: each shot picks shelves (`Region=country`), display settings (`opt Color scale=Logarithmic`), a zoom (`zoom=8`) and a shorter chart (`shorter=3`). `CAPTURE_HEIGHT=900` gives the README stills' window size. Behind the README's two region-map screenshots. Uses its own profile and session. |
| `record-howto.cjs <data> <out>` then `node scripts/encode-howto.mjs <out>/frames <out>/sightline-how-to.mp4` | The guided tour behind the README's video and screenshots: opens the file, drives Explore (including the Map), Insights and the dashboard with a visible cursor and captions, writes frames to `<out>/frames` and clean stills to `<out>/stills`. Written for the Chicago crimes export (it uses its column names). Encoding needs ffmpeg (on PATH, or `SIGHTLINE_FFMPEG`); it is not a project dependency. Uses its own profile and session. |
| `capture-workspace.cjs <phase> <scratch> <out> [data]` | Save, open, restore, missing-file and migration flows, one app launch per phase. Uses its own profile. |
| `capture-update.cjs <data> <out>` | The "update ready" prompt (installed build) and the release-page link (portable build) in light and dark, with the keyboard and dismissal checked. Plays the main process, so no release is needed. |
| `capture-import-cancel.cjs <data> <out> [light or dark] [open or restore or drop]` | (`drop`: drops a file on the window while a large import runs and checks that it is ignored with one notice, that progress and Cancel stay, and that the Welcome Open data button and Ctrl+Shift+O are refused too.) Opens a generated 14M-row CSV, checks and photographs the progress panel (progressbar role, status region, focus on Cancel), cancels it, checks that no dataset is left and focus returns to Open data, then opens `<data>` to show the app still works. Exit code 1 on a failure. Uses its own profile. |
| `capture-refresh.cjs <data> <out> [light or dark]` | Restores a session (calculated fields, five pins, a dashboard filter), then edits a copy of `<data>` and refreshes it by keyboard: rows added, columns removed / added / retyped, a large file with Cancel, a deleted file. Checks the notice, the per-card notes, that the tab, dashboard layout and workspace state survive; saves screenshots. Exit code 1 on a failure. Uses its own profile. |
| `capture-open-url.cjs <data> <out> [light or dark] [dialog or restore]` | Serves `<data>` from a loopback HTTP server and photographs the Open from URL dialog (empty, invalid address, downloading with and without a known size, canceled, 404 failure, success with the address as tooltip), checking focus trap, Esc and that no request carried cookies or credentials; `restore` starts with a saved address that is down and checks Not loaded and Try again. Exit code 1 on a failure. Uses its own profile. |
| `smoke-packaged.mjs [exe] [out] [files...]` | Launches a packaged exe with a data file and checks that it loads, profiles and draws a chart. Windows only. |
| `smoke-update-packaged.mjs [exe] [out]` | Launches a packaged exe against a local update feed and checks that it finds, downloads and offers the update (installed variant), or only links to the release page (portable variant), and that an empty or broken feed is silent. Never installs. Windows only. |

`SIGHTLINE_SESSION_DIR` redirects the autosaved session, for tests.

## Packaging and releases

`npm run dist` writes `Sightline-Setup-<version>.exe` and `Sightline-Portable-<version>.exe` to `release/`. The native DuckDB binaries are unpacked from the asar. To sign the installers, set `CSC_LINK` (a path to, or base64 of, the `.pfx`) and `CSC_KEY_PASSWORD`; without them signing is skipped.

Releases are automated with release-please. Commits to `main` use conventional commit messages (`feat:`, `fix:`, ...). A push to `main` runs the checks, then opens or updates a **Release PR**; merging it tags the release, builds both Windows exes and uploads them to the GitHub release. The repository setting *Allow GitHub Actions to create and approve pull requests* must be on for that Release PR to be created.

### Auto-update

Sightline checks GitHub for a newer release once per launch (about 8 seconds after start, so it never competes with opening your session) using [electron-updater](https://www.electron.build/auto-update) with the GitHub provider; `build.publish` in `package.json` names the repository. Nothing is asked or shown while it checks.

| Build | What happens when a newer release exists |
| --- | --- |
| Installed (`Sightline-Setup-<version>.exe`) | The installer is downloaded in the background (electron-updater tries a differential download with the `.blockmap` first and falls back to the whole file). A notice then says **Update ready: Sightline x.y.z. It installs when you restart.** with **Restart now** (silent install, then Sightline starts again) and **Later**. If you choose Later, the update installs when you next quit. |
| Portable (`Sightline-Portable-<version>.exe`) | A portable exe cannot replace itself, so the notice only says a newer version is available and offers **Open release page**. The portable launcher sets `PORTABLE_EXECUTABLE_FILE`, which is how the app knows. |
| Development (`npm run dev`, not packaged) | No check. |

Failures (offline, a rate-limited or empty release, a bad download) never show a dialog or a notice: the check just ends, and the reason goes to `updater.log` in the app's user-data folder (`%APPDATA%\Sightline`). The notice is dismissable (Later, Dismiss or Esc) and comes back on the next launch.

How it fits the release workflow: electron-updater reads `latest.yml` from the *latest* GitHub release, so the workflow uploads `Sightline-Setup-<version>.exe.blockmap` next to the two exes and `latest.yml` last (in a second call, so it never exists before the installer it names), and checks that `latest.yml` names this version's installer. The file names are produced by `npm run dist` and must not be renamed. release-please creates the release first and the build job uploads the files a few minutes later; a launch in that window finds no `latest.yml`, quietly does nothing, and tries again on the next launch. Rebuilding an older tag with the *workflow_dispatch* run needs a tag that already has the `publish` config (the first updater release or newer), because older tags produce no `latest.yml`.

**Unsigned builds.** The builds are not code signed and `build.publish` has no `publisherName`, so electron-updater skips the signature check on the downloaded installer (it still verifies the SHA-512 from `latest.yml`, which comes from the same GitHub release) and Windows SmartScreen may warn when the installer starts. Signing the builds (issue #61) is what makes automatic updates trustworthy; add `publisherName` then.

**Testing an update by hand** (it needs two published releases, so it cannot run in CI; the build that first contains the updater is the oldest that can update itself, v0.8.0 and earlier cannot):

1. Publish release *A* (any version containing the updater) the normal way and install `Sightline-Setup-A.exe` on a test machine. Start it once and quit: no prompt, and `updater.log` ends with `state: current` after the check.
2. Publish a newer *stable* release *B* (electron-updater ignores pre-releases when the installed version is not one, and a *draft* release is invisible to it: the test release must be published, not a draft). Wait until the workflow has uploaded `latest.yml`, `Sightline-Setup-B.exe`, `Sightline-Setup-B.exe.blockmap` and `Sightline-Portable-B.exe`, and check that `latest.yml` names `Sightline-Setup-B.exe`.
3. Start the installed copy of *A*. Within about 10 seconds plus the download time, the **Update ready** notice appears. Tab reaches **Restart now** and **Later**; Esc or Later hides it.
4. Click **Restart now**: the app closes, installs silently into the same folder, and starts again showing version B in the sidebar footer. (Or choose Later and quit: the next start is B.)
5. Run `Sightline-Portable-A.exe`: it shows the "portable version cannot update itself" notice with **Open release page**, which opens the release page of B in the browser. Nothing is downloaded or installed.
6. Error paths: start A offline, or while B's `latest.yml` is not uploaded yet, and confirm there is no dialog, no notice and the app works normally.
7. **SmartScreen and UAC.** Do steps 3-4 on a clean Windows profile (or machine) and write down whether Restart now, and the install after Later + quit, show a SmartScreen warning or a UAC prompt for the unsigned installer. Nothing has verified this yet; the answer decides how prominently the release notes must warn about it.
8. **Differential download.** After step 3, read `updater.log`: a download from a real GitHub release should fetch only the changed blocks through the `.blockmap` (a few MB instead of the whole installer), or say it fell back to the full file. The local smoke test only ever exercises the whole-file fallback, so this needs a real release.
9. **The session comes back.** Before step 4, leave an unsaved session open (a dataset, a chart, a dashboard pin) and choose Restart now: after the restart the same session must be restored (it is autosaved when the window closes, and `quitAndInstall` has not been checked against that). Repeat with Later and a normal quit.

To rehearse without touching the real repository, change `build.publish.owner` / `repo` to a throw-away repository for the two test builds.

`node scripts/smoke-update-packaged.mjs` runs the same flow for the installed and portable variants against a local feed (after `npm run dist`), without installing anything.

## Known limitations

- Shared dashboard filters are remembered in the app's local storage, not in the workspace file.
- Excel exports stop at Excel's 1,048,576-row sheet limit (CSV has no limit), and an exported chart result is what the chart returns (top categories, sampled points), not the underlying rows; use *Data rows* for those.
- Calculated fields are row-level only (see above), and a join cannot be edited after it is created. A join is a snapshot: refreshing its input files does not rebuild it, and a joined dataset has no Refresh button.
- The SQL console only reads: no writes, no files, no `DESCRIBE`/`EXPLAIN`/`SUMMARIZE`, no extensions and no parameters. It shows at most 10,000 rows and stops a query after 30 seconds (an export or a saved dataset has every row; saving allows ten times as long, and an export can be cancelled but has no time limit). Two datasets that would get the same table name are numbered in the order they were opened, so a saved query that names `sales_2` follows that order. A result saved as a dataset is a snapshot like a join.
- Refresh re-reads the file (or downloads the address again) in place; it does not watch for changes, and it cannot refresh a dataset that did not come from a file on this computer, an `https://` address or a database table.
- Only chart, drivers and cleaning-preview queries are cancelled when superseded, and imports and SQL console queries can be cancelled by the user. A running Insights analysis or profile still runs to the end, and anything on the shared connection waits for it.
- Cancelling an import frees the app at once, but DuckDB cannot interrupt CSV type detection (it reads the whole file first), so it keeps scanning in the background until that step ends (about as long as that part of the import would have taken: seconds for a few hundred MB) and then discards the result; quitting during that window can end the process with a native crash code instead of a clean exit. The CSV step shows no percentage for the same reason. An Excel workbook is first converted to CSV by a step that cannot be interrupted either; a cancel is honoured when it ends.
- Open from URL takes public `https://` addresses only (no `http://`, no private-network or loopback hosts, and nothing that needs a sign-in), single CSV / TSV / TXT / Parquet / JSON files up to 500 MB: no Excel, compressed files or glob patterns. A query-string token in the address is saved in the workspace file, and a saved address is downloaded again every time the workspace opens (a dashboard card of a dataset that is not loaded still says "Open … to show this chart" with a file picker, which does not apply to an address; use **Try again** in the sidebar).
- The Windows builds are unsigned (so automatic updates are not signature-checked, see Packaging), and the portable exe registers no file associations and cannot update itself. Each "Open with" starts a new window.
- Packaging and the release workflow target Windows x64 only.
