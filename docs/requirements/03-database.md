# 03 · Open database

Area prefix: `REQ-DB`. Introduced by issue #64. The README does not describe this feature yet (issue #104).

## REQ-DB-001 · Entry points
The system shall offer **Open database…** in the sidebar's Add data menu, on the Welcome screen and in the command palette.
- **Acceptance:** the dialog is a focus-trapped modal that closes with Esc.
- **Source:** `src/renderer/src/components/OpenDatabaseDialog.tsx` · **Test:** `scripts/capture-open-database.cjs`

## REQ-DB-002 · Supported engines
The system shall read tables from a SQLite file and from a PostgreSQL server.
- **Acceptance:** SQLite takes a file chosen with a picker; PostgreSQL takes host, port (default 5432), database, user, password and an encryption mode (`verify` default, `no-verify`, `off`).
- **Source:** `src/shared/database.ts`, `src/main/database.ts` · **Test:** `scripts/test-database-sqlite.mts`, `scripts/test-database-postgres.mts`, `src/shared/database.test.ts`

## REQ-DB-003 · Input validation
The system shall validate connection details and keep only the known fields.
- **Acceptance:** an empty server, a server name containing spaces, `/`, `\`, `@`, `?` or `#`, a port outside 1–65535, a missing database or user, or a missing SQLite path each give a specific message; extra fields such as `password` typed into a saved file are dropped.
- **Source:** `src/shared/database.ts` (`checkConnection`, `checkTable`) · **Test:** `src/shared/database.test.ts`

## REQ-DB-004 · Listing tables
The system shall list the tables and views of the database for the user to choose from, one dataset per chosen table.
- **Acceptance:** PostgreSQL lists tables, views and materialized views outside the system schemas, with their schema; SQLite lists tables and views except `sqlite_*`.
- **Source:** `src/main/database.ts` (`listTables`) · **Test:** `scripts/test-database-sqlite.mts`, `scripts/test-database-postgres.mts`

## REQ-DB-005 · Read-only
The system shall never change a user's database.
- **Acceptance:** SQLite is opened read-only; PostgreSQL reads inside `BEGIN READ ONLY`.
- **Source:** `src/main/database.ts` · **Test:** `scripts/test-database-sqlite.mts`, `scripts/test-database-postgres.mts`

## REQ-DB-006 · Passwords are session-only
The system shall send the password once, keep it in main-process memory for the session, and never write it to a workspace, a dataset path, a log or an error message.
- **Acceptance:** anything in a database source that looks like a secret is dropped when a workspace is read and again when it is written; the window can ask whether a password is remembered but never receives it; error text never contains the password.
- **Source:** `src/main/dbCredentials.ts`, `src/shared/database.ts` (`withoutSecrets`, `describeDbError`), `src/shared/workspace.ts` · **Test:** `scripts/test-database-workspace.mts`, `src/shared/database.test.ts`

## REQ-DB-007 · Import through the standard pipeline
The system shall read a table in the main process, write it as a typed CSV (every value as text, `NULL` as a reserved token) and load it with the one import pipeline.
- **Acceptance:** the result is a dataset like any other with progress, Cancel and Refresh; no DuckDB extension is downloaded or loaded.
- **Source:** `src/main/database.ts`, `src/main/openDatabase.ts`, `src/main/db.ts` (`typed`) · **Test:** `scripts/test-database-sqlite.mts`

## REQ-DB-008 · Column types
The system shall give each column a type decided from the database's type: PostgreSQL types by type id (a `timestamptz` read as the UTC wall clock, booleans as true/false), SQLite types from the declared type and the kinds of value actually stored.
- **Acceptance:** 64-bit integers stay exact; blobs are read as hex text; a SQLite column holding mixed values becomes text.
- **Source:** `src/shared/database.ts` (`pgColumnType`, `sqliteColumnType`), `src/main/database.ts` · **Test:** `src/shared/database.test.ts`, `scripts/test-database-sqlite.mts`

## REQ-DB-009 · Size and time limits
The system shall refuse a table larger than 1 GiB of data (as text) with a message, and give up connecting after 15 seconds.
- **Acceptance:** an over-size read stops early, removes its temporary file and tells the user to load a smaller table or view.
- **Source:** `src/shared/database.ts` (`MAX_DB_BYTES`), `src/main/database.ts` (`CONNECT_TIMEOUT_MS`) · **Test:** `scripts/test-database-sqlite.mts`

## REQ-DB-010 · Progress and Cancel
The system shall report rows and bytes read, and let the user cancel.
- **Acceptance:** a cancel ends the connection, removes the temporary CSV once DuckDB has stopped reading it, and leaves no dataset; leftover `sightline-db-*` temporary folders can be recognised.
- **Source:** `src/main/openDatabase.ts` · **Test:** `scripts/test-database-sqlite.mts`, `scripts/test-database-postgres.mts`

## REQ-DB-011 · Identity
The system shall identify a database dataset by a reference that holds the connection (no password) and the table, for example `postgres://user@host:5432/db#public/orders`.
- **Acceptance:** pins and shared filters follow the dataset by that reference; a pin on a table that is not open is labelled with the table name.
- **Source:** `src/shared/database.ts` (`dbRef`, `connectionKey`) · **Test:** `src/shared/database.test.ts`

## REQ-DB-012 · Refresh
The system shall let the user refresh a database dataset by reading the table again with the password the session remembers.
- **Acceptance:** without a remembered password, or with the database unreachable, Refresh fails with a message that says to connect again and the old data stays.
- **Source:** `src/main/refresh.ts` · **Test:** `scripts/test-database-workspace.mts`

## REQ-DB-013 · Workspaces
The system shall save a database dataset as its connection and table, and read the table again when the workspace opens.
- **Acceptance:** without a password, or when the database is unreachable, the dataset sits under **Not loaded** with the reason and a **Connect…** button that opens the dialog prefilled; one unreachable connection is tried once per open, not once per table; its charts and pins are kept.
- **Source:** `src/main/workspaceFile.ts`, `src/renderer/src/App.tsx` (`connectDb`) · **Test:** `scripts/test-database-workspace.mts`

## REQ-DB-014 · Snapshot semantics
A database dataset shall be a snapshot taken when it was read; Profile, Explore, Insights, joins, SQL and the dashboard shall work on it as on a file.
- **Source:** `src/shared/types.ts` (`DatasetInfo.db`)
