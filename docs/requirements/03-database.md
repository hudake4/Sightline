# 03 · Open database

Area prefix: `REQ-DB`. Introduced by issue #64. The README's **Open database** section describes it.

## Requirements

### Requirement: Entry points
The app SHALL offer **Open database…** in the sidebar's Add data menu, on the Welcome screen and in the command palette.

**ID:** REQ-DB-001 · **Source:** `src/renderer/src/components/OpenDatabaseDialog.tsx` · **Test:** `scripts/capture-open-database.cjs`

#### Scenario: User opens the dialog
- **WHEN** the user chooses Open database…
- **THEN** the dialog is a focus-trapped modal
- **AND** it closes with Esc

### Requirement: Supported engines
The app SHALL read tables from a SQLite file and from a PostgreSQL server.

**ID:** REQ-DB-002 · **Source:** `src/shared/database.ts`, `src/main/database.ts` · **Test:** `scripts/test-database-sqlite.mts`, `scripts/test-database-postgres.mts`, `src/shared/database.test.ts`

#### Scenario: User connects to SQLite
- **WHEN** the user chooses SQLite
- **THEN** the dialog takes a file chosen with a picker

#### Scenario: User connects to PostgreSQL
- **WHEN** the user chooses PostgreSQL
- **THEN** the dialog takes host, port (default 5432), database, user, password and an encryption mode (`verify` default, `no-verify`, `off`)

### Requirement: Input validation
The app SHALL validate connection details and keep only the known fields.

**ID:** REQ-DB-003 · **Source:** `src/shared/database.ts` (`checkConnection`, `checkTable`) · **Test:** `src/shared/database.test.ts`

#### Scenario: Connection details are invalid
- **WHEN** the server is empty or contains spaces, `/`, `\`, `@`, `?` or `#`, the port is outside 1–65535, the database or user is missing, or the SQLite path is missing
- **THEN** each gives a specific message

#### Scenario: Extra fields in a saved file
- **WHEN** extra fields such as `password` are typed into a saved file
- **THEN** they are dropped

### Requirement: Listing tables
The app SHALL list the tables and views of the database for the user to choose from, one dataset per chosen table.

**ID:** REQ-DB-004 · **Source:** `src/main/database.ts` (`listTables`) · **Test:** `scripts/test-database-sqlite.mts`, `scripts/test-database-postgres.mts`

#### Scenario: PostgreSQL listing
- **WHEN** the user connects to PostgreSQL
- **THEN** tables, views and materialized views outside the system schemas are listed with their schema

#### Scenario: SQLite listing
- **WHEN** the user connects to SQLite
- **THEN** tables and views except `sqlite_*` are listed

### Requirement: Read-only
The app SHALL never change a user's database.

**ID:** REQ-DB-005 · **Source:** `src/main/database.ts` · **Test:** `scripts/test-database-sqlite.mts`, `scripts/test-database-postgres.mts`

#### Scenario: App reads a database
- **WHEN** the app reads from SQLite
- **THEN** the file is opened read-only

#### Scenario: App reads PostgreSQL
- **WHEN** the app reads from PostgreSQL
- **THEN** it reads inside `BEGIN READ ONLY`

### Requirement: Passwords are session-only
The app SHALL send the password once, keep it in main-process memory for the session, and never write it to a workspace, a dataset path, a log or an error message.

**ID:** REQ-DB-006 · **Source:** `src/main/dbCredentials.ts`, `src/shared/database.ts` (`withoutSecrets`, `describeDbError`), `src/shared/workspace.ts` · **Test:** `scripts/test-database-workspace.mts`, `src/shared/database.test.ts`

#### Scenario: Workspace is read or written
- **WHEN** a workspace is read or written
- **THEN** anything in a database source that looks like a secret is dropped

#### Scenario: Window asks about a password
- **WHEN** the window asks whether a password is remembered
- **THEN** it learns whether one is, but never receives the password

#### Scenario: Connection error
- **WHEN** a connection fails
- **THEN** the error text never contains the password

### Requirement: Import through the standard pipeline
The app SHALL read a table in the main process, write it as a typed CSV (every value as text, `NULL` as a reserved token) and load it with the one import pipeline.

**ID:** REQ-DB-007 · **Source:** `src/main/database.ts`, `src/main/openDatabase.ts`, `src/main/db.ts` (`typed`) · **Test:** `scripts/test-database-sqlite.mts`

#### Scenario: User opens a table
- **WHEN** the user opens a table
- **THEN** the result is a dataset like any other, with progress, Cancel and Refresh
- **AND** no DuckDB extension is downloaded or loaded

### Requirement: Column types
The app SHALL give each column a type decided from the database's type: PostgreSQL types by type id (a `timestamptz` read as the UTC wall clock, booleans as true/false), SQLite types from the declared type and the kinds of value actually stored.

**ID:** REQ-DB-008 · **Source:** `src/shared/database.ts` (`pgColumnType`, `sqliteColumnType`), `src/main/database.ts` · **Test:** `src/shared/database.test.ts`, `scripts/test-database-sqlite.mts`

#### Scenario: Unusual values
- **WHEN** a table holds 64-bit integers, blobs or a SQLite column of mixed values
- **THEN** 64-bit integers stay exact
- **AND** blobs are read as hex text
- **AND** the mixed column becomes text

### Requirement: Size and time limits
The app SHALL refuse a table larger than 1 GiB of data (as text) with a message, and give up connecting after 15 seconds.

**ID:** REQ-DB-009 · **Source:** `src/shared/database.ts` (`MAX_DB_BYTES`), `src/main/database.ts` (`CONNECT_TIMEOUT_MS`) · **Test:** `scripts/test-database-sqlite.mts`

#### Scenario: Table is too large
- **WHEN** a table is larger than 1 GiB of data as text
- **THEN** the read stops early and removes its temporary file
- **AND** the app tells the user to load a smaller table or view

#### Scenario: Connection is slow
- **WHEN** connecting takes longer than 15 seconds
- **THEN** the app gives up

### Requirement: Progress and Cancel
The app SHALL report rows and bytes read, and let the user cancel.

**ID:** REQ-DB-010 · **Source:** `src/main/openDatabase.ts` · **Test:** `scripts/test-database-sqlite.mts`, `scripts/test-database-postgres.mts`

#### Scenario: User cancels a read
- **WHEN** the user cancels while a table is being read
- **THEN** the connection ends
- **AND** the temporary CSV is removed once DuckDB has stopped reading it
- **AND** no dataset is left
- **AND** leftover `sightline-db-*` temporary folders can be recognised

### Requirement: Identity
The app SHALL identify a database dataset by a reference that holds the connection (no password) and the table, for example `postgres://user@host:5432/db#public/orders`.

**ID:** REQ-DB-011 · **Source:** `src/shared/database.ts` (`dbRef`, `connectionKey`) · **Test:** `src/shared/database.test.ts`

#### Scenario: Pins and filters
- **WHEN** a database dataset has pins or shared filters
- **THEN** they follow the dataset by that reference

#### Scenario: Pin on a table that is not open
- **WHEN** a pin refers to a table that is not open
- **THEN** it is labelled with the table name

### Requirement: Refresh
The app SHALL let the user refresh a database dataset by reading the table again with the password the session remembers.

**ID:** REQ-DB-012 · **Source:** `src/main/refresh.ts` · **Test:** `scripts/test-database-workspace.mts`

#### Scenario: Refresh cannot connect
- **WHEN** the user refreshes without a remembered password, or with the database unreachable
- **THEN** Refresh fails with a message that says to connect again
- **AND** the old data stays

### Requirement: Workspaces
The app SHALL save a database dataset as its connection and table, and read the table again when the workspace opens.

**ID:** REQ-DB-013 · **Source:** `src/main/workspaceFile.ts`, `src/renderer/src/App.tsx` (`connectDb`) · **Test:** `scripts/test-database-workspace.mts`

#### Scenario: Workspace opens without a password or with the database unreachable
- **WHEN** a workspace opens and there is no password, or the database is unreachable
- **THEN** the dataset sits under **Not loaded** with the reason and a **Connect…** button that opens the dialog prefilled
- **AND** its charts and pins are kept

#### Scenario: Several tables on one unreachable connection
- **WHEN** several datasets use one unreachable connection
- **THEN** the connection is tried once per open, not once per table

### Requirement: Snapshot semantics
A database dataset SHALL be a snapshot taken when it was read; Profile, Explore, Insights, joins, SQL and the dashboard SHALL work on it as on a file.

**ID:** REQ-DB-014 · **Source:** `src/shared/types.ts` (`DatasetInfo.db`)

#### Scenario: User works with a database dataset
- **WHEN** the user uses Profile, Explore, Insights, joins, SQL or the dashboard on a database dataset
- **THEN** each works on the snapshot taken when it was read, as it does on a file
