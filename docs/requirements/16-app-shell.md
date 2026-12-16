# 16 · Application shell

Area prefix: `REQ-APP`. Window, navigation, undo, shortcuts, appearance and notices.

## REQ-APP-001 · Window
The system shall open a 1440 × 900 window that cannot be made smaller than 720 × 640, with the menu bar hidden.
- **Source:** `src/main/index.ts` (`createWindow`) · **Test:** manual

## REQ-APP-002 · Tabs
The system shall provide the tabs Data, Profile, Explore, Insights, SQL and Dashboard, selectable with Ctrl+1 to Ctrl+6 and the arrow keys.
- **Acceptance:** with no dataset open every tab except Dashboard is locked (it stays reachable and explains "Open data first" instead of being disabled); the tab bar is one Tab stop; the Dashboard tab is set apart and shows the number of charts pinned; the dataset's name is shown beside it.
- **Source:** `src/renderer/src/App.tsx` · **Test:** `src/renderer/src/lib/shortcuts.test.ts`

## REQ-APP-003 · Welcome screen
The system shall show a welcome page with **Open data…**, **Open from URL…** and **Open database…** while no dataset is open, and say that a file can be dropped anywhere.
- **Source:** `src/renderer/src/App.tsx` (`Welcome`) · **Test:** `scripts/capture.cjs`

## REQ-APP-004 · Sidebar
The system shall show a sidebar with the Add data menu, import progress, the workspace bar (Open, Save, Save as), the dataset list (rows, columns, "cleaned"; refresh and close buttons), **Join datasets…**, the **Not loaded** list, chart-color settings, the shortcuts button and the version.
- **Source:** `src/renderer/src/App.tsx`, `src/renderer/src/components/SidebarMenus.tsx` · **Test:** `scripts/capture.cjs`

## REQ-APP-005 · Icon rail
The system shall let the user fold the sidebar to an icon rail and remember the choice; until a choice is made a window narrower than 900 px starts folded.
- **Acceptance:** the rail shows an Open button, a badge when datasets are missing, one button per dataset, Join and Save (with an unsaved-changes dot).
- **Source:** `src/renderer/src/lib/layoutPrefs.ts` · **Test:** `src/renderer/src/lib/layoutPrefs.test.ts`

## REQ-APP-006 · Undo and redo
The system shall undo and redo changes to charts and the dashboard with Ctrl+Z, Ctrl+Shift+Z or Ctrl+Y and with two buttons that name the step ("Undo Change chart type").
- **Acceptance:** the undoable document is each dataset's chart, the dashboard's pins and the dashboard filters; the history holds 100 steps for the session only; a run of related edits (typing a constant, dragging a card, renaming) merges into one step; undo takes the user to the place where the step was made; a text field keeps its own Ctrl+Z; while a dialog or popover is open the app does nothing but still blocks the hidden native undo; undo is paused while data loads; each step is announced to screen readers; loading a dataset or refreshing is never rolled back and clears the steps it makes untrustworthy.
- **Source:** `src/renderer/src/lib/history.ts`, `undoDoc.ts`, `useUndoDoc.ts`, `undoKeys.ts` · **Test:** `src/renderer/src/lib/history.test.ts`, `undoDoc.test.ts`, `undoKeys.test.ts`, `scripts/capture-undo.cjs`

## REQ-APP-007 · Shortcuts
The system shall provide Ctrl+O (open data), Ctrl+Shift+O (open workspace), Ctrl+S, Ctrl+Shift+S, Ctrl+K (command palette), Ctrl+J (jump to a field or shelf), Ctrl+/ (list of shortcuts) and Ctrl+1 … Ctrl+9 (tabs).
- **Acceptance:** Shift and Alt variants do not match the plain shortcuts; window-wide shortcuts stay out while a dialog or popover is open.
- **Source:** `src/renderer/src/lib/shortcuts.ts`, `src/renderer/src/components/ShortcutsDialog.tsx` · **Test:** `src/renderer/src/lib/shortcuts.test.ts`

## REQ-APP-008 · Command palette
The system shall list every action (go to a tab, switch dataset, open data, URL, database or workspace, save, undo, redo, join, refresh, sidebar, chart colors, shortcuts) in a searchable palette, leaving out commands that cannot work now (no data, nothing to undo) rather than greying them.
- **Source:** `src/renderer/src/App.tsx` (`paletteCommands`), `src/renderer/src/lib/commands.ts` · **Test:** `src/renderer/src/lib/commands.test.ts`

## REQ-APP-009 · Appearance
The system shall follow the Windows theme or use a light or dark theme the user picks, and let the user choose the chart palette from five presets (Default, Colorblind-safe, Vivid, Earth, Ocean) or eight custom colors.
- **Acceptance:** the choices are saved on this computer, not in workspace files; charts and exports follow the theme (exports always light).
- **Source:** `src/renderer/src/lib/theme.ts`, `src/renderer/src/components/Appearance.tsx` · **Test:** `scripts/capture-ui-round2.cjs`

## REQ-APP-010 · Notices
The system shall show short-lived notices (refresh summaries, "Saved", import warnings) that time out in 6 to 20 seconds depending on length, and errors that stay until dismissed.
- **Source:** `src/renderer/src/lib/toasts.ts`, `src/renderer/src/components/Toasts.tsx` · **Test:** `src/renderer/src/lib/toasts.test.ts`

## REQ-APP-011 · Failure containment
The system shall catch an error in a tab, show "This tab couldn't be shown", and recover when the tab or dataset changes.
- **Source:** `src/renderer/src/components/ErrorBoundary.tsx` · **Test:** manual

## REQ-APP-012 · Window navigation
The system shall refuse to navigate the window away from the app and open only `http(s)` links, in the user's browser.
- **Source:** `src/main/index.ts` · **Test:** manual

## REQ-APP-013 · Settings stored locally
The system shall keep per-user conveniences (sidebar folded, chart-area sizes, appearance, dashboard filters) in the app's local storage.
- **Source:** `src/renderer/src/lib/layoutPrefs.ts` · **Test:** `src/renderer/src/lib/layoutPrefs.test.ts`
