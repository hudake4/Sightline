# 14 · Workspaces and autosave

Area prefix: `REQ-WS`. Format in `src/shared/workspace.ts`; files and paths in `src/main/workspaceFile.ts`; dialogs in `workspaceIpc.ts`; app state mapping in `src/renderer/src/lib/workspaceState.ts`.

## Requirements

### Requirement: Save and open
The app SHALL save the session to a `.sightline` file and open one, from the sidebar (**Open**, **Save**, **Save as…**) and with Ctrl+Shift+O, Ctrl+S and Ctrl+Shift+S.

**ID:** REQ-WS-001 · **Source:** `src/main/workspaceIpc.ts`, `src/renderer/src/App.tsx` · **Test:** `scripts/smoke-workspace.mts`, `scripts/capture-workspace.cjs`

#### Scenario: User saves a workspace
- **WHEN** the user saves the session
- **THEN** the file holds the open datasets (each with its chart, filters, calculated fields and cleaning steps), joins, saved queries, the dashboard (charts, text blocks and layout) and the active tab and dataset

#### Scenario: Unsaved changes
- **WHEN** a workspace has unsaved changes
- **THEN** the window title shows the file name and a bullet

#### Scenario: User opens a workspace over unsaved work
- **WHEN** the user opens a workspace while there is unsaved work
- **THEN** the app asks for confirmation before replacing it

#### Scenario: Workspace passed on the command line
- **WHEN** a `.sightline` file is passed on the command line
- **THEN** it opens directly

### Requirement: Versioned, forward-compatible format
The app SHALL write a versioned JSON document (`format: "sightline-workspace"`, `version: 1`), refuse a file saved by a newer format version with a clear message, and keep every field this version does not know through a save.

**ID:** REQ-WS-002 · **Source:** `src/shared/workspace.ts` · **Test:** `src/shared/workspace.test.ts`, `scripts/smoke-workspace.mts`

#### Scenario: File is not a valid workspace
- **WHEN** a file is not JSON, not a workspace, or has no valid version
- **THEN** it is refused with a specific message

#### Scenario: File is from a newer version
- **WHEN** a file was saved by a newer format version
- **THEN** it is refused with a clear message

#### Scenario: Unknown dataset source kind
- **WHEN** a dataset source kind is one this build does not know
- **THEN** it is kept as an unresolved dataset ("Needs a newer version of Sightline")
- **AND** it is written back unchanged

### Requirement: Repair, not reject
The app SHALL repair what it can on reading a file and report what it dropped as warnings, instead of rejecting the whole workspace.

**ID:** REQ-WS-003 · **Source:** `src/shared/workspace.ts` (`validateWorkspace`) · **Test:** `src/shared/workspace.test.ts`

#### Scenario: Workspace contains bad entries
- **WHEN** a workspace has a dataset entry without an id or source, a duplicate id, a pin whose dataset is missing, a duplicate pin, an invalid chart spec, or invalid calculated fields or cleaning steps
- **THEN** the entry is skipped or reset with a warning
- **AND** the rest opens

### Requirement: Paths
The app SHALL store file paths relative to the workspace file with the last absolute path as a fallback, so a project folder or the workspace file alone can be moved.

**ID:** REQ-WS-004 · **Source:** `src/main/workspaceFile.ts` (`relativizeWorkspace`, `absolutizeWorkspace`) · **Test:** `scripts/smoke-workspace.mts`

#### Scenario: Workspace is saved
- **WHEN** a workspace is saved
- **THEN** file paths are stored relative to the workspace file, with the last absolute path as a fallback

#### Scenario: Project folder or workspace file is moved
- **WHEN** a project folder or the workspace file alone is moved
- **THEN** the files are still found

### Requirement: Missing files
The app SHALL list a dataset whose file cannot be found under **Not loaded** with **Locate…** and **Skip**, open the rest of the workspace normally, say on dashboard charts which file they need, and lose nothing on the next save.

**ID:** REQ-WS-005 · **Source:** `src/renderer/src/components/WorkspacePanel.tsx`, `src/renderer/src/lib/workspaceState.ts` · **Test:** `scripts/smoke-workspace.mts`, `scripts/capture-workspace.cjs`

#### Scenario: Dataset file cannot be found
- **WHEN** a workspace opens and a dataset's file cannot be found
- **THEN** the dataset is listed under **Not loaded** with **Locate…** and **Skip**
- **AND** the rest of the workspace opens normally
- **AND** dashboard charts say which file they need
- **AND** nothing is lost on the next save

#### Scenario: User locates an Excel file
- **WHEN** the user locates an Excel file
- **THEN** it returns to the same sheet and header row when it has them

#### Scenario: User skips an entry
- **WHEN** the user skips an entry
- **THEN** it is hidden but still saved

### Requirement: Source kinds
The app SHALL save a dataset as one of these sources: `file` (path, sheet, header row), `url` (the address verbatim), `join` (definition), `sql` (name and query) or `db` (connection and table, never a password).

**ID:** REQ-WS-006 · **Source:** `src/shared/workspace.ts` · **Test:** `scripts/smoke-workspace.mts`, `scripts/test-open-url-workspace.mts`, `scripts/test-database-workspace.mts`

#### Scenario: Workspace is saved with each kind of dataset
- **WHEN** a workspace is saved
- **THEN** each dataset is saved as `file` (path, sheet, header row), `url` (the address verbatim), `join` (definition), `sql` (name and query) or `db` (connection and table, never a password)

### Requirement: Loading order
The app SHALL load files, addresses and database tables first, then rebuild joins and saved queries in rounds (they may read each other), stopping when a round builds nothing new, and apply cleaning steps before calculated fields.

**ID:** REQ-WS-007 · **Source:** `src/main/workspaceFile.ts` (`loadEntries`) · **Test:** `scripts/smoke-workspace.mts`

#### Scenario: Workspace opens
- **WHEN** a workspace opens
- **THEN** files, addresses and database tables load first
- **AND** joins and saved queries are rebuilt in rounds, stopping when a round builds nothing new
- **AND** cleaning steps are applied before calculated fields

#### Scenario: One dataset fails
- **WHEN** one dataset fails to load
- **THEN** the others still load

### Requirement: Autosave and restore
The app SHALL autosave the session to `last-session.sightline` in the app's user-data folder shortly after each change (about 0.7 s) and when the window closes, and restore it on launch.

**ID:** REQ-WS-008 · **Source:** `src/renderer/src/App.tsx`, `src/main/workspaceIpc.ts` · **Test:** `scripts/smoke-workspace.mts`

#### Scenario: Session changes
- **WHEN** the session changes or the window closes
- **THEN** the session is autosaved to `last-session.sightline` about 0.7 s after a change, and on close
- **AND** it is restored on launch

#### Scenario: Session is restored
- **WHEN** a session is restored
- **THEN** it counts as unsaved until the user saves it

#### Scenario: Autosave paths
- **WHEN** the autosave is written
- **THEN** it stores absolute paths because it never moves with the data

#### Scenario: Tests run
- **WHEN** tests run with `SIGHTLINE_SESSION_DIR` set, or capture and test scripts use their own folder
- **THEN** the autosave is redirected so the user's session is left alone

### Requirement: Safe writes
The app SHALL write a workspace or autosave to a temporary file and rename it, so a failure leaves the old file.

**ID:** REQ-WS-009 · **Source:** `src/main/workspaceFile.ts` (`saveWorkspaceFile`, `saveSessionFile`) · **Test:** `scripts/smoke-workspace.mts`

#### Scenario: Write fails
- **WHEN** writing a workspace or autosave fails
- **THEN** the old file is left in place

### Requirement: Never a password
The app SHALL never write a password: anything in a database source that looks like a secret is stripped on reading and on writing.

**ID:** REQ-WS-010 · **Source:** `src/shared/database.ts` (`withoutSecrets`), `src/shared/workspace.ts` (`serializeWorkspace`) · **Test:** `scripts/test-database-workspace.mts`

#### Scenario: Workspace is read or written
- **WHEN** a workspace is read or written
- **THEN** anything in a database source that looks like a secret is stripped

### Requirement: Pins
The app SHALL save each pin with the id of the workspace dataset it belongs to, and keep a bare source for a pin whose file is not open so the pin survives.

**ID:** REQ-WS-011 · **Source:** `src/renderer/src/lib/workspaceState.ts` (`toWorkspace`) · **Test:** `scripts/smoke-workspace.mts`, `src/shared/workspace.test.ts`

#### Scenario: Workspace is saved with pins
- **WHEN** a workspace is saved
- **THEN** each pin is saved with the id of the workspace dataset it belongs to

#### Scenario: Pin's file is not open
- **WHEN** a pin's file is not open
- **THEN** a bare source is kept so the pin survives

#### Scenario: Pin has a click action
- **WHEN** a workspace is saved with a pin whose card has a click action (REQ-DSH-013)
- **THEN** the action is saved with the pin and read back on opening

### Requirement: Migration of old dashboards
The app SHALL migrate pins that earlier versions stored in the browser's local storage into the workspace once, clearing the old copy after the first autosave that holds them.

**ID:** REQ-WS-012 · **Source:** `src/renderer/src/lib/workspaceState.ts` (`loadLegacyPins`) · **Test:** `scripts/capture-workspace.cjs`

#### Scenario: Pins exist in local storage from an earlier version
- **WHEN** the app starts and finds pins that an earlier version stored in the browser's local storage
- **THEN** they are migrated into the workspace once
- **AND** the old copy is cleared after the first autosave that holds them

### Requirement: Chart settings are validated
The app SHALL sanitise a saved chart on reading: an unknown chart type makes the chart unusable (reset with a warning); an invalid aggregate becomes `sum`, an invalid date grouping `month`, an invalid limit 30; an unknown sort, a malformed trend, forecast, reference line, well or option is dropped.

**ID:** REQ-WS-013 · **Source:** `src/shared/workspace.ts` (`sanitizeSpec`) · **Test:** `src/shared/workspace.test.ts`

#### Scenario: Saved chart has an unknown type
- **WHEN** a saved chart has an unknown chart type
- **THEN** the chart is unusable and is reset with a warning

#### Scenario: Saved chart has invalid settings
- **WHEN** a saved chart has an invalid aggregate, date grouping or limit
- **THEN** the aggregate becomes `sum`, the date grouping `month` and the limit 30

#### Scenario: Saved chart has malformed parts
- **WHEN** a saved chart has an unknown sort, or a malformed trend, forecast, reference line, well or option
- **THEN** it is dropped

### Requirement: Known limitation: shared filters
Dashboard filters SHALL be remembered in the app's local storage, not in the workspace file.

**ID:** REQ-WS-014 · **Status:** Limitation · **Source:** `README.md` (Known limitations), `src/renderer/src/lib/sharedFilterStorage.ts`

#### Scenario: User saves a workspace after setting dashboard filters
- **WHEN** the user sets dashboard filters and saves a workspace
- **THEN** the filters are remembered in the app's local storage
- **AND** they are not in the workspace file (documented limitation)
