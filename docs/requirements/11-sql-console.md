# 11 · SQL console

Area prefix: `REQ-SQL`. Introduced by issue #60. `src/main/sqlConsole.ts`, `src/shared/sql.ts`, `SqlView.tsx`. Attack tests are in `scripts/hostile-sql.mts`.

## Requirements

### Requirement: Querying datasets by name
The app SHALL let the user run a read-only SQL query against the open datasets from the SQL tab.

**ID:** REQ-SQL-001 · **Source:** `src/shared/sql.ts` (`sqlAliases`), `src/renderer/src/components/SqlView.tsx` · **Test:** `scripts/test-sql-console.mts`, `src/shared/sql.test.ts`

#### Scenario: Dataset names
- **WHEN** datasets are open
- **THEN** each is a table named after its file (`retail-orders.csv` is `retail_orders`)
- **AND** a taken name gets `_2`, `_3` in the order the datasets were opened

#### Scenario: Table list
- **WHEN** the user looks at the list beside the editor
- **THEN** it shows every table with its columns and types
- **AND** clicking a name inserts it at the cursor
- **AND** calculated fields are columns and the automatic codes are not

#### Scenario: User runs and cancels
- **WHEN** the user presses Ctrl+Enter, or Cancel while a query runs
- **THEN** Ctrl+Enter runs the query and Cancel stops a running one

### Requirement: Allowed statements
The app SHALL accept exactly one statement that only reads: `SELECT`, `WITH`, `VALUES`, `FROM …`, joins between datasets, window functions, subqueries and `PIVOT` / `UNPIVOT`, and the table functions `range`, `generate_series`, `unnest`, `repeat_row`, `json_each` and `json_tree`.

**ID:** REQ-SQL-002 · **Source:** `src/main/sqlConsole.ts` (`ALLOWED_TABLE_FUNCTIONS`, `ALLOWED_REFS`) · **Test:** `scripts/hostile-sql.mts`, `scripts/test-sql-console.mts`

#### Scenario: User runs a read-only statement
- **WHEN** the user runs one statement that only reads, using `SELECT`, `WITH`, `VALUES`, `FROM …`, joins between datasets, window functions, subqueries, `PIVOT` / `UNPIVOT` or the table functions `range`, `generate_series`, `unnest`, `repeat_row`, `json_each` or `json_tree`
- **THEN** the statement is accepted

### Requirement: Everything else is refused, with a reason
The app SHALL refuse writes (`INSERT`, `UPDATE`, `DELETE`, `CREATE`, `DROP`, `ALTER`, `COPY`), commands (`ATTACH`, `INSTALL`, `LOAD`, `SET`, `PRAGMA`, `CALL`, `EXPLAIN`, `DESCRIBE`, `SHOW`, `SUMMARIZE`), more than one statement, parameters, reading files or web addresses (`read_csv`, `read_parquet`, `glob`, `FROM 'file.csv'`), the database catalog (`information_schema`, `duckdb_tables()`), schema- or database-qualified names, and functions that are not built in.

**ID:** REQ-SQL-003 · **Source:** `src/main/sqlConsole.ts` · **Test:** `scripts/hostile-sql.mts`

#### Scenario: User runs a refused statement
- **WHEN** the user runs a write, a command, more than one statement, a parameter, a file or web read, a catalog read, a schema- or database-qualified name, or a function that is not built in
- **THEN** it is refused
- **AND** the message says why in terms of the console

### Requirement: Layered enforcement
The app SHALL enforce read-only access in layers, none of which depends on searching the query text: DuckDB's own parser (one SELECT-style statement), an allow-list over the parse tree (only the open datasets or the query's own CTEs, only allowed table functions, only built-in functions not on a deny list), a read-only transaction on a connection of its own, and extension autoload and autoinstall switched off for the whole app.

**ID:** REQ-SQL-004 · **Source:** `src/main/sqlConsole.ts`, `src/main/db.ts` (`conn`) · **Test:** `scripts/hostile-sql.mts`

#### Scenario: Hostile query
- **WHEN** a hostile query hides its intent in comments, quoting or letter case, or in a deeply nested tree
- **THEN** nothing is hidden by comments, quoting or letter case
- **AND** a deeply nested tree cannot overflow the walker
- **AND** nothing is left changed afterwards

### Requirement: Names inside a query
The app SHALL expose datasets to a query only as temporary views on the query's own connection, created before and dropped after the run, so no dataset can be reached under another name and nothing remains in the database.

**ID:** REQ-SQL-005 · **Source:** `src/main/sqlConsole.ts` · **Test:** `scripts/hostile-sql.mts`

#### Scenario: A query runs
- **WHEN** a query runs
- **THEN** datasets are temporary views on the query's own connection, created before and dropped after the run
- **AND** no dataset can be reached under another name and nothing remains in the database

### Requirement: Limits
The app SHALL limit a query to 20,000 characters, show at most 10,000 rows and 1,000,000 cells, shorten text cells over 10,000 characters on screen, and stop a query still running after 30 seconds.

**ID:** REQ-SQL-006 · **Source:** `src/shared/sql.ts` (constants) · **Test:** `scripts/hostile-sql.mts`, `scripts/test-sql-console.mts`

#### Scenario: Query or result exceeds a limit
- **WHEN** a query is run
- **THEN** the query is limited to 20,000 characters
- **AND** at most 10,000 rows and 1,000,000 cells are shown
- **AND** text cells over 10,000 characters are shortened on screen
- **AND** a query still running after 30 seconds is stopped

#### Scenario: A newer run starts
- **WHEN** the user starts a newer run, or `cancelQueries('sql')` is called
- **THEN** the run still in progress is replaced or stopped

### Requirement: Result display
The app SHALL show the result with typed columns in the query's order and readable syntax errors.

**ID:** REQ-SQL-007 · **Source:** `src/main/sqlConsole.ts`, `src/renderer/src/lib/resultTable.ts` · **Test:** `scripts/test-sql-console.mts`

#### Scenario: Query succeeds
- **WHEN** a query succeeds
- **THEN** the result has typed columns in the query's order

#### Scenario: Query has a syntax error
- **WHEN** a query has a syntax error
- **THEN** the error is readable

### Requirement: Export result
The app SHALL write every row of the query (not only the rows shown) to CSV or Excel, with the same formula protection as the other exports, and let the user cancel it.

**ID:** REQ-SQL-008 · **Source:** `src/main/sqlConsole.ts` (`exportSql`), `src/main/exportData.ts` · **Test:** `scripts/test-sql-console.mts`, `scripts/test-export.mts`

#### Scenario: User exports a result
- **WHEN** the user exports a query result to CSV or Excel
- **THEN** every row is written, not only the rows shown
- **AND** formula protection is the same as in the other exports
- **AND** the user can cancel the export

### Requirement: Save as dataset
The app SHALL run the query again and keep the whole result as a new dataset with a name of up to 100 characters (default "SQL result") that works in every tab and can be queried by that name.

**ID:** REQ-SQL-009 · **Source:** `src/main/sqlConsole.ts` (`saveSql`) · **Test:** `scripts/test-sql-console.mts`

#### Scenario: User saves a result as a dataset
- **WHEN** the user saves a query result
- **THEN** the query runs again and the whole result is kept as a new dataset named up to 100 characters (default "SQL result")
- **AND** the dataset works in every tab and can be queried by that name
- **AND** saving takes up to ten times the normal time limit

#### Scenario: Same name and query
- **WHEN** the user saves with the same name and query
- **THEN** the dataset already loaded is returned

### Requirement: Saved results in workspaces
The app SHALL save a saved result as its query, never rows, and rebuild it after the datasets it reads are loaded.

**ID:** REQ-SQL-010 · **Source:** `src/main/workspaceFile.ts`, `src/shared/workspace.ts` · **Test:** `scripts/test-sql-console.mts`

#### Scenario: Workspace opens
- **WHEN** a workspace with a saved result opens
- **THEN** the result is rebuilt from its query after the datasets it reads are loaded

#### Scenario: A dataset it reads is not open
- **WHEN** a dataset the saved result reads is not open
- **THEN** it stays under **Not loaded**

#### Scenario: A dataset it reads is refreshed
- **WHEN** a dataset the saved result reads is refreshed
- **THEN** the result is not rebuilt, since like a join it is a snapshot

### Requirement: Session persistence
The app SHALL keep the editor text and the latest result when the user switches tabs (for the session only).

**ID:** REQ-SQL-011 · **Source:** `src/renderer/src/App.tsx` (`sql` state) · **Test:** `scripts/capture-sql.cjs`

#### Scenario: User switches tabs and comes back
- **WHEN** the user switches to another tab and back to SQL in the same session
- **THEN** the editor text and the latest result are still there
