# 14 · Workspaces and autosave

Area prefix: `REQ-WS`. Format in `src/shared/workspace.ts`; files and paths in `src/main/workspaceFile.ts`; dialogs in `workspaceIpc.ts`; app state mapping in `src/renderer/src/lib/workspaceState.ts`.

## REQ-WS-001 · Save and open
The system shall save the session to a `.sightline` file and open one, from the sidebar (**Open**, **Save**, **Save as…**) and with Ctrl+Shift+O, Ctrl+S and Ctrl+Shift+S.
- **Acceptance:** the file holds the open datasets (each with its chart, filters, calculated fields and cleaning steps), joins, saved queries, the dashboard (charts, text blocks and layout) and the active tab and dataset; the window title shows the file name and a bullet while there are unsaved changes; opening asks for confirmation before replacing unsaved work; a `.sightline` passed on the command line opens directly.
- **Source:** `src/main/workspaceIpc.ts`, `src/renderer/src/App.tsx` · **Test:** `scripts/smoke-workspace.mts`, `scripts/capture-workspace.cjs`

## REQ-WS-002 · Versioned, forward-compatible format
The system shall write a versioned JSON document (`format: "sightline-workspace"`, `version: 1`), refuse a file saved by a newer format version with a clear message, and keep every field this version does not know through a save.
- **Acceptance:** a file that is not JSON, not a workspace, or has no valid version is refused with a specific message; a dataset source kind this build does not know is kept as an unresolved dataset ("Needs a newer version of Sightline") and written back unchanged.
- **Source:** `src/shared/workspace.ts` · **Test:** `src/shared/workspace.test.ts`, `scripts/smoke-workspace.mts`

## REQ-WS-003 · Repair, not reject
The system shall repair what it can on reading a file and report what it dropped as warnings, instead of rejecting the whole workspace.
- **Acceptance:** a dataset entry without an id or source, a duplicate id, a pin whose dataset is missing, a duplicate pin, an invalid chart spec, invalid calculated fields or cleaning steps are skipped or reset with a warning; the rest opens.
- **Source:** `src/shared/workspace.ts` (`validateWorkspace`) · **Test:** `src/shared/workspace.test.ts`

## REQ-WS-004 · Paths
The system shall store file paths relative to the workspace file with the last absolute path as a fallback, so a project folder or the workspace file alone can be moved.
- **Source:** `src/main/workspaceFile.ts` (`relativizeWorkspace`, `absolutizeWorkspace`) · **Test:** `scripts/smoke-workspace.mts`

## REQ-WS-005 · Missing files
The system shall list a dataset whose file cannot be found under **Not loaded** with **Locate…** and **Skip**, open the rest of the workspace normally, say on dashboard charts which file they need, and lose nothing on the next save.
- **Acceptance:** locating an Excel file returns to the same sheet and header row when it has them; Skip hides the entry but still saves it.
- **Source:** `src/renderer/src/components/WorkspacePanel.tsx`, `src/renderer/src/lib/workspaceState.ts` · **Test:** `scripts/smoke-workspace.mts`, `scripts/capture-workspace.cjs`

## REQ-WS-006 · Source kinds
The system shall save a dataset as one of these sources: `file` (path, sheet, header row), `url` (the address verbatim), `join` (definition), `sql` (name and query) or `db` (connection and table, never a password).
- **Source:** `src/shared/workspace.ts` · **Test:** `scripts/smoke-workspace.mts`, `scripts/test-open-url-workspace.mts`, `scripts/test-database-workspace.mts`

## REQ-WS-007 · Loading order
The system shall load files, addresses and database tables first, then rebuild joins and saved queries in rounds (they may read each other), stopping when a round builds nothing new, and apply cleaning steps before calculated fields.
- **Acceptance:** one failing dataset never stops the others.
- **Source:** `src/main/workspaceFile.ts` (`loadEntries`) · **Test:** `scripts/smoke-workspace.mts`

## REQ-WS-008 · Autosave and restore
The system shall autosave the session to `last-session.sightline` in the app's user-data folder shortly after each change (about 0.7 s) and when the window closes, and restore it on launch.
- **Acceptance:** a restored session counts as unsaved until the user saves it; the autosave stores absolute paths because it never moves with the data; `SIGHTLINE_SESSION_DIR` redirects it for tests; the capture and test scripts use their own folder so the user's session is left alone.
- **Source:** `src/renderer/src/App.tsx`, `src/main/workspaceIpc.ts` · **Test:** `scripts/smoke-workspace.mts`

## REQ-WS-009 · Safe writes
The system shall write a workspace or autosave to a temporary file and rename it, so a failure leaves the old file.
- **Source:** `src/main/workspaceFile.ts` (`saveWorkspaceFile`, `saveSessionFile`) · **Test:** `scripts/smoke-workspace.mts`

## REQ-WS-010 · Never a password
The system shall never write a password: anything in a database source that looks like a secret is stripped on reading and on writing.
- **Source:** `src/shared/database.ts` (`withoutSecrets`), `src/shared/workspace.ts` (`serializeWorkspace`) · **Test:** `scripts/test-database-workspace.mts`

## REQ-WS-011 · Pins
The system shall save each pin with the id of the workspace dataset it belongs to, and keep a bare source for a pin whose file is not open so the pin survives.
- **Source:** `src/renderer/src/lib/workspaceState.ts` (`toWorkspace`) · **Test:** `scripts/smoke-workspace.mts`

## REQ-WS-012 · Migration of old dashboards
The system shall migrate pins that earlier versions stored in the browser's local storage into the workspace once, clearing the old copy after the first autosave that holds them.
- **Source:** `src/renderer/src/lib/workspaceState.ts` (`loadLegacyPins`) · **Test:** `scripts/capture-workspace.cjs`

## REQ-WS-013 · Chart settings are validated
The system shall sanitise a saved chart on reading: an unknown chart type makes the chart unusable (reset with a warning); an invalid aggregate becomes `sum`, an invalid date grouping `month`, an invalid limit 30; an unknown sort, a malformed trend, forecast, reference line, well or option is dropped.
- **Source:** `src/shared/workspace.ts` (`sanitizeSpec`) · **Test:** `src/shared/workspace.test.ts`

## REQ-WS-014 · Known limitation: shared filters
Dashboard filters shall be remembered in the app's local storage, not in the workspace file.
- **Status:** Limitation · **Source:** `README.md` (Known limitations), `src/renderer/src/lib/sharedFilterStorage.ts`
