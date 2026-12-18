# 16 · Application shell

Area prefix: `REQ-APP`. Window, navigation, undo, shortcuts, appearance and notices.

## Requirements

### Requirement: Window
The app SHALL open a 1440 × 900 window that cannot be made smaller than 720 × 640, with the menu bar hidden.

**ID:** REQ-APP-001 · **Source:** `src/main/index.ts` (`createWindow`) · **Test:** `src/main/index.test.ts`

#### Scenario: App starts
- **WHEN** the app starts
- **THEN** the window is 1440 × 900 with the menu bar hidden

#### Scenario: User shrinks the window
- **WHEN** the user tries to make the window smaller than 720 × 640
- **THEN** the window cannot be made smaller

### Requirement: Tabs
The app SHALL provide the tabs Data, Profile, Explore, Insights, SQL and Dashboard, selectable with Ctrl+1 to Ctrl+6 and the arrow keys.

**ID:** REQ-APP-002 · **Source:** `src/renderer/src/App.tsx` · **Test:** `src/renderer/src/lib/shortcuts.test.ts`

#### Scenario: No dataset is open
- **WHEN** no dataset is open
- **THEN** every tab except Dashboard is locked
- **AND** a locked tab stays reachable and explains "Open data first" instead of being disabled

#### Scenario: Tab bar
- **WHEN** the user navigates the tab bar
- **THEN** the tab bar is one Tab stop
- **AND** the Dashboard tab is set apart and shows the number of charts pinned
- **AND** the dataset's name is shown beside it

### Requirement: Welcome screen
The app SHALL show a welcome page with **Open data…**, **Open from URL…** and **Open database…** while no dataset is open, and say that a file can be dropped anywhere.

**ID:** REQ-APP-003 · **Source:** `src/renderer/src/App.tsx` (`Welcome`) · **Test:** `scripts/capture.cjs`

#### Scenario: No dataset is open
- **WHEN** no dataset is open
- **THEN** the welcome page shows **Open data…**, **Open from URL…** and **Open database…**
- **AND** it says that a file can be dropped anywhere

### Requirement: Sidebar
The app SHALL show a sidebar with the Add data menu, import progress, the workspace bar (Open, Save, Save as), the dataset list (rows, columns, "cleaned"; refresh and close buttons), **Join datasets…**, the **Not loaded** list, chart-color settings, the shortcuts button and the version.

**ID:** REQ-APP-004 · **Source:** `src/renderer/src/App.tsx`, `src/renderer/src/components/SidebarMenus.tsx` · **Test:** `scripts/capture.cjs`

#### Scenario: Sidebar is shown
- **WHEN** the sidebar is expanded
- **THEN** it shows the Add data menu, import progress, the workspace bar (Open, Save, Save as), the dataset list (rows, columns, "cleaned"; refresh and close buttons), **Join datasets…**, the **Not loaded** list, chart-color settings, the shortcuts button and the version

### Requirement: Icon rail
The app SHALL let the user fold the sidebar to an icon rail and remember the choice; until a choice is made a window narrower than 900 px starts folded.

**ID:** REQ-APP-005 · **Source:** `src/renderer/src/lib/layoutPrefs.ts` · **Test:** `src/renderer/src/lib/layoutPrefs.test.ts`

#### Scenario: User folds the sidebar
- **WHEN** the user folds the sidebar to an icon rail
- **THEN** the choice is remembered
- **AND** the rail shows an Open button, a badge when datasets are missing, one button per dataset, Join and Save (with an unsaved-changes dot)

#### Scenario: No choice made yet
- **WHEN** the user has not chosen and the window is narrower than 900 px
- **THEN** the sidebar starts folded

### Requirement: Undo and redo
The app SHALL undo and redo changes to charts and the dashboard with Ctrl+Z, Ctrl+Shift+Z or Ctrl+Y and with two buttons that name the step ("Undo Change chart type").

**ID:** REQ-APP-006 · **Source:** `src/renderer/src/lib/history.ts`, `undoDoc.ts`, `useUndoDoc.ts`, `undoKeys.ts` · **Test:** `src/renderer/src/lib/history.test.ts`, `undoDoc.test.ts`, `undoKeys.test.ts`, `scripts/capture-undo.cjs`

#### Scenario: What is undoable
- **WHEN** the user edits a dataset's chart, the dashboard's pins or the dashboard filters
- **THEN** the change can be undone and redone

#### Scenario: History
- **WHEN** the user makes many edits
- **THEN** the history holds 100 steps for the session only
- **AND** a run of related edits (typing a constant, dragging a card, renaming) merges into one step

#### Scenario: User undoes a step
- **WHEN** the user undoes a step
- **THEN** the app takes the user to the place where the step was made
- **AND** the step is announced to screen readers

#### Scenario: Focus is in a text field, dialog or popover
- **WHEN** the user presses Ctrl+Z in a text field
- **THEN** the text field keeps its own Ctrl+Z
- **AND** while a dialog or popover is open the app does nothing but still blocks the hidden native undo

#### Scenario: Data loads or refreshes
- **WHEN** data loads or a dataset is refreshed
- **THEN** undo is paused while data loads
- **AND** loading a dataset or refreshing is never rolled back and clears the steps it makes untrustworthy

### Requirement: Shortcuts
The app SHALL provide Ctrl+O (open data), Ctrl+Shift+O (open workspace), Ctrl+S, Ctrl+Shift+S, Ctrl+K (command palette), Ctrl+J (jump to a field or shelf), Ctrl+/ (list of shortcuts) and Ctrl+1 … Ctrl+9 (tabs).

**ID:** REQ-APP-007 · **Source:** `src/renderer/src/lib/shortcuts.ts`, `src/renderer/src/components/ShortcutsDialog.tsx` · **Test:** `src/renderer/src/lib/shortcuts.test.ts`

#### Scenario: User presses a shortcut with extra modifiers
- **WHEN** the user presses a Shift or Alt variant of a plain shortcut
- **THEN** it does not match the plain shortcut

#### Scenario: A dialog or popover is open
- **WHEN** a dialog or popover is open
- **THEN** window-wide shortcuts stay out

### Requirement: Command palette
The app SHALL list every action (go to a tab, switch dataset, open data, URL, database or workspace, save, undo, redo, join, refresh, sidebar, chart colors, shortcuts) in a searchable palette, leaving out commands that cannot work now (no data, nothing to undo) rather than greying them.

**ID:** REQ-APP-008 · **Source:** `src/renderer/src/App.tsx` (`paletteCommands`), `src/renderer/src/lib/commands.ts` · **Test:** `src/renderer/src/lib/commands.test.ts`

#### Scenario: User opens the palette
- **WHEN** the user opens the command palette
- **THEN** it lists every action in a searchable list

#### Scenario: A command cannot work now
- **WHEN** a command cannot work now (no data, nothing to undo)
- **THEN** it is left out of the palette rather than greyed

### Requirement: Appearance
The app SHALL follow the Windows theme or use a light or dark theme the user picks, and let the user choose the chart palette from five presets (Default, Colorblind-safe, Vivid, Earth, Ocean) or eight custom colors.

**ID:** REQ-APP-009 · **Source:** `src/renderer/src/lib/theme.ts`, `src/renderer/src/components/Appearance.tsx` · **Test:** `scripts/capture-ui-round2.cjs`

#### Scenario: User has not picked a theme
- **WHEN** the user has not picked a theme
- **THEN** the app follows the Windows theme

#### Scenario: User picks a theme
- **WHEN** the user picks a light or dark theme
- **THEN** the app uses it
- **AND** charts follow the theme (exports always light)

#### Scenario: User chooses a chart palette
- **WHEN** the user chooses one of the five presets (Default, Colorblind-safe, Vivid, Earth, Ocean) or eight custom colors
- **THEN** charts use that palette

#### Scenario: Choices are stored
- **WHEN** the user makes an appearance choice
- **THEN** it is saved on this computer, not in workspace files

### Requirement: Notices
The app SHALL show short-lived notices (refresh summaries, "Saved", import warnings) that time out in 6 to 20 seconds depending on length, and errors that stay until dismissed.

**ID:** REQ-APP-010 · **Source:** `src/renderer/src/lib/toasts.ts`, `src/renderer/src/components/Toasts.tsx` · **Test:** `src/renderer/src/lib/toasts.test.ts`

#### Scenario: A short-lived notice is shown
- **WHEN** the app shows a refresh summary, "Saved" or an import warning
- **THEN** it times out in 6 to 20 seconds depending on length

#### Scenario: An error is shown
- **WHEN** the app shows an error
- **THEN** it stays until dismissed

### Requirement: Failure containment
The app SHALL catch an error in a tab, show "This tab couldn’t be shown", and recover when the tab or dataset changes.

**ID:** REQ-APP-011 · **Source:** `src/renderer/src/components/ErrorBoundary.tsx` · **Test:** `src/renderer/src/components/ErrorBoundary.test.tsx`, `src/renderer/src/App.test.tsx`

#### Scenario: A tab throws an error
- **WHEN** a tab throws an error
- **THEN** the app shows "This tab couldn’t be shown"

#### Scenario: User changes tab or dataset
- **WHEN** the user changes the tab or the dataset
- **THEN** the app recovers

### Requirement: Window navigation
The app SHALL refuse to navigate the window away from the app and open only `http(s)` links, in the user's browser.

**ID:** REQ-APP-012 · **Source:** `src/main/index.ts` · **Test:** `src/main/index.test.ts`

#### Scenario: A link is activated
- **WHEN** the window is asked to navigate away from the app or to open a link
- **THEN** navigation away from the app is refused
- **AND** only `http(s)` links open, in the user's browser

### Requirement: Settings stored locally
The app SHALL keep per-user conveniences (sidebar folded, chart-area sizes, appearance, dashboard filters) in the app's local storage.

**ID:** REQ-APP-013 · **Source:** `src/renderer/src/lib/layoutPrefs.ts` · **Test:** `src/renderer/src/lib/layoutPrefs.test.ts`

#### Scenario: User changes a convenience setting
- **WHEN** the user folds the sidebar, resizes a chart area, changes appearance or sets dashboard filters
- **THEN** the setting is kept in the app's local storage
