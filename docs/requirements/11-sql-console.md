# 11 · SQL console

Area prefix: `REQ-SQL`. Introduced by issue #60. `src/main/sqlConsole.ts`, `src/shared/sql.ts`, `SqlView.tsx`. Attack tests are in `scripts/hostile-sql.mts`.

## REQ-SQL-001 · Querying datasets by name
The system shall let the user run a read-only SQL query against the open datasets from the SQL tab.
- **Acceptance:** a dataset is a table named after its file (`retail-orders.csv` is `retail_orders`; a taken name gets `_2`, `_3` in the order the datasets were opened); a list beside the editor shows every table with its columns and types, and clicking a name inserts it at the cursor; calculated fields are columns and the automatic codes are not; Ctrl+Enter runs the query; Cancel stops a running one.
- **Source:** `src/shared/sql.ts` (`sqlAliases`), `src/renderer/src/components/SqlView.tsx` · **Test:** `scripts/test-sql-console.mts`, `src/shared/sql.test.ts`

## REQ-SQL-002 · Allowed statements
The system shall accept exactly one statement that only reads: `SELECT`, `WITH`, `VALUES`, `FROM …`, joins between datasets, window functions, subqueries and `PIVOT` / `UNPIVOT`, and the table functions `range`, `generate_series`, `unnest`, `repeat_row`, `json_each` and `json_tree`.
- **Source:** `src/main/sqlConsole.ts` (`ALLOWED_TABLE_FUNCTIONS`, `ALLOWED_REFS`) · **Test:** `scripts/hostile-sql.mts`, `scripts/test-sql-console.mts`

## REQ-SQL-003 · Everything else is refused, with a reason
The system shall refuse writes (`INSERT`, `UPDATE`, `DELETE`, `CREATE`, `DROP`, `ALTER`, `COPY`), commands (`ATTACH`, `INSTALL`, `LOAD`, `SET`, `PRAGMA`, `CALL`, `EXPLAIN`, `DESCRIBE`, `SHOW`, `SUMMARIZE`), more than one statement, parameters, reading files or web addresses (`read_csv`, `read_parquet`, `glob`, `FROM 'file.csv'`), the database catalog (`information_schema`, `duckdb_tables()`), schema- or database-qualified names, and functions that are not built in.
- **Acceptance:** each refusal message says why in terms of the console.
- **Source:** `src/main/sqlConsole.ts` · **Test:** `scripts/hostile-sql.mts`

## REQ-SQL-004 · Layered enforcement
The system shall enforce read-only access in layers, none of which depends on searching the query text: DuckDB's own parser (one SELECT-style statement), an allow-list over the parse tree (only the open datasets or the query's own CTEs, only allowed table functions, only built-in functions not on a deny list), a read-only transaction on a connection of its own, and extension autoload and autoinstall switched off for the whole app.
- **Acceptance:** comments, quoting and letter case hide nothing; a deeply nested tree cannot overflow the walker; nothing is left changed after any hostile query.
- **Source:** `src/main/sqlConsole.ts`, `src/main/db.ts` (`conn`) · **Test:** `scripts/hostile-sql.mts`

## REQ-SQL-005 · Names inside a query
The system shall expose datasets to a query only as temporary views on the query's own connection, created before and dropped after the run, so no dataset can be reached under another name and nothing remains in the database.
- **Source:** `src/main/sqlConsole.ts` · **Test:** `scripts/hostile-sql.mts`

## REQ-SQL-006 · Limits
The system shall limit a query to 20,000 characters, show at most 10,000 rows and 1,000,000 cells, shorten text cells over 10,000 characters on screen, and stop a query still running after 30 seconds.
- **Acceptance:** a newer run replaces the one still running; `cancelQueries('sql')` stops it.
- **Source:** `src/shared/sql.ts` (constants) · **Test:** `scripts/hostile-sql.mts`, `scripts/test-sql-console.mts`

## REQ-SQL-007 · Result display
The system shall show the result with typed columns in the query's order and readable syntax errors.
- **Source:** `src/main/sqlConsole.ts`, `src/renderer/src/lib/resultTable.ts` · **Test:** `scripts/test-sql-console.mts`

## REQ-SQL-008 · Export result
The system shall write every row of the query (not only the rows shown) to CSV or Excel, with the same formula protection as the other exports, and let the user cancel it.
- **Source:** `src/main/sqlConsole.ts` (`exportSql`), `src/main/exportData.ts` · **Test:** `scripts/test-sql-console.mts`, `scripts/test-export.mts`

## REQ-SQL-009 · Save as dataset
The system shall run the query again and keep the whole result as a new dataset with a name of up to 100 characters (default "SQL result") that works in every tab and can be queried by that name.
- **Acceptance:** saving takes up to ten times the normal time limit; the same name and query return the dataset already loaded.
- **Source:** `src/main/sqlConsole.ts` (`saveSql`) · **Test:** `scripts/test-sql-console.mts`

## REQ-SQL-010 · Saved results in workspaces
The system shall save a saved result as its query, never rows, and rebuild it after the datasets it reads are loaded.
- **Acceptance:** if a dataset it reads is not open it stays under **Not loaded**; like a join it is a snapshot, and refreshing a dataset it reads does not rebuild it.
- **Source:** `src/main/workspaceFile.ts`, `src/shared/workspace.ts` · **Test:** `scripts/test-sql-console.mts`

## REQ-SQL-011 · Session persistence
The system shall keep the editor text and the latest result when the user switches tabs (for the session only).
- **Source:** `src/renderer/src/App.tsx` (`sql` state) · **Test:** `scripts/capture-sql.cjs`
