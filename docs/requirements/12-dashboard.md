# 12 · Dashboard

Area prefix: `REQ-DSH`. Exporting a dashboard is in [13](13-export.md).

## Requirements

### Requirement: Pinned charts
The app SHALL collect charts pinned from Explore on the Dashboard tab, which works without a dataset open.

**ID:** REQ-DSH-001 · **Source:** `src/renderer/src/components/DashboardView.tsx`, `src/renderer/src/lib/state.ts` · **Test:** `scripts/capture-dashboard.cjs`, `scripts/smoke-workspace.mts`

#### Scenario: User pins charts
- **WHEN** the user pins charts from Explore
- **THEN** they are collected on the Dashboard tab, which works without a dataset open
- **AND** the tab shows the number of charts pinned

#### Scenario: App restarts
- **WHEN** the app is restarted
- **THEN** a pin keeps its chart settings and follows the dataset by file path and sheet (or address, or reference)

#### Scenario: User manages a card
- **WHEN** the user renames or removes a card
- **THEN** the card is renamed or removed

### Requirement: Grid layout
The app SHALL lay cards out on a 12-column grid, each card 3 to 12 columns wide.

**ID:** REQ-DSH-002 · **Source:** `src/renderer/src/lib/dashLayout.ts`, `src/shared/dashboardSnapshot.ts` · **Test:** `scripts/test-dash-layout.mts`, `src/renderer/src/lib/dashLayout.test.ts`

#### Scenario: User resizes a card's width
- **WHEN** the user drags a card's right edge
- **THEN** its width snaps to whole columns

#### Scenario: Options menu
- **WHEN** the user opens a card's Options (⋯) menu
- **THEN** it offers ¼, ⅓, ½, ⅔, ¾ and full width and Normal or Tall height

#### Scenario: Default size
- **WHEN** a card is added
- **THEN** a chart is half width and normal height by default and a text block is full width

#### Scenario: User resizes a chart's height
- **WHEN** the user drags the bottom edge of a chart
- **THEN** its height is set between 200 and 900 px and saved as one undo step on release
- **AND** on paper no chart is taller than 520 px

### Requirement: Reordering
The app SHALL let the user reorder cards by dragging a card's handle, or by focusing the handle and using the arrow keys (the Options menu has Earlier and Later).

**ID:** REQ-DSH-003 · **Source:** `src/renderer/src/components/DashboardView.tsx` · **Test:** `scripts/test-dash-layout.mts`, `scripts/capture-dashboard.cjs`

#### Scenario: User moves a card
- **WHEN** the user drags a card's handle, or focuses it and uses the arrow keys, or uses Earlier or Later in the Options menu
- **THEN** the card moves
- **AND** keyboard focus stays on the moved card

#### Scenario: Card tools
- **WHEN** the user points at, or tabs to, a card
- **THEN** the tools show

### Requirement: Headings and text
The app SHALL let the user add headings and text blocks between charts, edit them, change their style and remove them.

**ID:** REQ-DSH-004 · **Source:** `src/renderer/src/lib/dashLayout.ts` · **Test:** `scripts/test-dash-layout.mts`

#### Scenario: User adds a heading or text block
- **WHEN** the user adds a heading or text block between charts
- **THEN** the user can edit it, change its style and remove it

### Requirement: Dashboard filters
The app SHALL provide a filter bar that applies to every chart from the same dataset (same file, and worksheet for Excel).

**ID:** REQ-DSH-005 · **Source:** `src/renderer/src/lib/sharedFilters.ts`, `src/renderer/src/components/FilterBar.tsx` · **Test:** `scripts/test-shared-filters.mts`, `src/renderer/src/lib/sharedFilters.test.ts`

#### Scenario: User sets a dashboard filter
- **WHEN** the user sets a filter in the filter bar
- **THEN** it applies to every chart from the same dataset (same file, and worksheet for Excel)

#### Scenario: Card has its own filter or opts out
- **WHEN** a card has its own filter on the same field, or opts out
- **THEN** the card's own filter overrides the shared one, or the card ignores the shared filter

#### Scenario: Dataset lacks the field
- **WHEN** a shared filter names a field the dataset lacks
- **THEN** it is ignored rather than sent to a query

#### Scenario: App restarts
- **WHEN** the app restarts
- **THEN** filters are remembered from the app's local storage (not the workspace)

### Requirement: Click to filter
The app SHALL, when the user turns it on, set a dashboard filter from a mark clicked on one chart so the other charts follow.

**ID:** REQ-DSH-006 · **Source:** `src/renderer/src/components/DashboardView.tsx` (`cross`) · **Test:** `src/renderer/src/lib/sharedFilters.test.ts`

#### Scenario: User clicks a mark with click-to-filter on
- **WHEN** the user has turned on click-to-filter and clicks a mark on one chart
- **THEN** a dashboard filter is set from the mark
- **AND** the other charts follow

### Requirement: Cards whose data is not open
The app SHALL, for a card whose dataset is not loaded, say which file to open (with a file picker), or offer **Re-create join** for a join.

**ID:** REQ-DSH-007 · **Source:** `src/renderer/src/components/DashboardView.tsx` · **Test:** `scripts/smoke-workspace.mts`, `scripts/capture-workspace.cjs`

#### Scenario: Card's dataset is not loaded
- **WHEN** a card's dataset is not loaded
- **THEN** the card says which file to open, with a file picker

#### Scenario: Card's dataset is a join
- **WHEN** a card's dataset is a join that is not loaded
- **THEN** the card offers **Re-create join**

### Requirement: Lost columns
The app SHALL draw a card from the columns that remain when a refresh or cleaning step removed some, and note which columns it lost, without changing the pin.

**ID:** REQ-DSH-008 · **Source:** `src/renderer/src/components/RemovedNote.tsx`, `src/shared/refresh.ts` · **Test:** `scripts/capture-refresh.cjs`

#### Scenario: A refresh or cleaning step removes columns a card used
- **WHEN** a refresh or cleaning step removes columns a card used
- **THEN** the card is drawn from the columns that remain and names the columns it lost
- **AND** the pin is not changed

#### Scenario: Column returns
- **WHEN** the column returns in a later refresh
- **THEN** the chart comes back

### Requirement: Chart or table
The app SHALL give each card a Chart / Table switch showing the same data as a table.

**ID:** REQ-DSH-009 · **Source:** `src/renderer/src/components/DashboardView.tsx` · **Test:** `scripts/capture-a11y.cjs`

#### Scenario: User switches a card to Table
- **WHEN** the user switches a card to Table
- **THEN** the card shows the same data as a table

#### Scenario: Workspace is saved or the PDF is made
- **WHEN** the workspace is saved or the dashboard is exported as PDF
- **THEN** a card's view is not saved with the workspace
- **AND** the PDF always shows the chart

### Requirement: Small windows
The app SHALL show one card per row when the window is narrow (below 900 px the sidebar is an icon rail).

**ID:** REQ-DSH-010 · **Source:** `src/renderer/src/styles.css`, `src/renderer/src/lib/layoutPrefs.ts` · **Test:** `src/renderer/src/lib/layoutPrefs.test.ts`

#### Scenario: Window is narrow
- **WHEN** the window is narrow (below 900 px the sidebar is an icon rail)
- **THEN** the dashboard shows one card per row

### Requirement: Empty state
The app SHALL explain how to build a dashboard when it is empty, offering the Explore tab when a dataset is open.

**ID:** REQ-DSH-011 · **Source:** `src/renderer/src/components/DashboardView.tsx` · **Test:** manual

#### Scenario: Dashboard is empty
- **WHEN** the dashboard has no cards
- **THEN** it explains how to build a dashboard
- **AND** offers the Explore tab when a dataset is open

### Requirement: Undoable
Dashboard edits (pin, remove, rename, move, resize, text edits, filter changes) SHALL be undoable and redoable.

**ID:** REQ-DSH-012 · **Source:** `src/renderer/src/lib/undoDoc.ts` · **Test:** `src/renderer/src/lib/undoDoc.test.ts`, `scripts/capture-undo.cjs`

#### Scenario: User undoes a dashboard edit
- **WHEN** the user pins, removes, renames, moves, resizes, edits text or changes filters, and then undoes
- **THEN** the edit is undone, and can be redone
