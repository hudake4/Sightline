# 12 · Dashboard

Area prefix: `REQ-DSH`. Exporting a dashboard is in [13](13-export.md).

## REQ-DSH-001 · Pinned charts
The system shall collect charts pinned from Explore on the Dashboard tab, which works without a dataset open.
- **Acceptance:** a pin keeps its chart settings and follows the dataset by file path and sheet (or address, or reference), so it survives a restart; a card can be renamed and removed; the tab shows the number of charts pinned.
- **Source:** `src/renderer/src/components/DashboardView.tsx`, `src/renderer/src/lib/state.ts` · **Test:** `scripts/capture-dashboard.cjs`, `scripts/smoke-workspace.mts`

## REQ-DSH-002 · Grid layout
The system shall lay cards out on a 12-column grid, each card 3 to 12 columns wide.
- **Acceptance:** dragging a card's right edge snaps its width to whole columns; the card's Options (⋯) menu offers ¼, ⅓, ½, ⅔, ¾ and full width and Normal or Tall height; a chart is half width and normal height by default and a text block is full width; dragging the bottom edge sets a chart height between 200 and 900 px (saved as one undo step on release); on paper no chart is taller than 520 px.
- **Source:** `src/renderer/src/lib/dashLayout.ts`, `src/shared/dashboardSnapshot.ts` · **Test:** `scripts/test-dash-layout.mts`, `src/renderer/src/lib/dashLayout.test.ts`

## REQ-DSH-003 · Reordering
The system shall let the user reorder cards by dragging a card's handle, or by focusing the handle and using the arrow keys (the Options menu has Earlier and Later).
- **Acceptance:** keyboard focus stays on the moved card; the tools show when the user points at, or tabs to, a card.
- **Source:** `src/renderer/src/components/DashboardView.tsx` · **Test:** `scripts/test-dash-layout.mts`, `scripts/capture-dashboard.cjs`

## REQ-DSH-004 · Headings and text
The system shall let the user add headings and text blocks between charts, edit them, change their style and remove them.
- **Source:** `src/renderer/src/lib/dashLayout.ts` · **Test:** `scripts/test-dash-layout.mts`

## REQ-DSH-005 · Dashboard filters
The system shall provide a filter bar that applies to every chart from the same dataset (same file, and worksheet for Excel).
- **Acceptance:** a card's own filter on the same field overrides the shared one; a card can opt out; a shared filter on a field the dataset lacks is ignored rather than sent to a query; filters are remembered in the app's local storage (not the workspace).
- **Source:** `src/renderer/src/lib/sharedFilters.ts`, `src/renderer/src/components/FilterBar.tsx` · **Test:** `scripts/test-shared-filters.mts`, `src/renderer/src/lib/sharedFilters.test.ts`

## REQ-DSH-006 · Click to filter
The system shall, when the user turns it on, set a dashboard filter from a mark clicked on one chart so the other charts follow.
- **Source:** `src/renderer/src/components/DashboardView.tsx` (`cross`) · **Test:** `src/renderer/src/lib/sharedFilters.test.ts`

## REQ-DSH-007 · Cards whose data is not open
The system shall, for a card whose dataset is not loaded, say which file to open (with a file picker), or offer **Re-create join** for a join.
- **Source:** `src/renderer/src/components/DashboardView.tsx` · **Test:** `scripts/smoke-workspace.mts`, `scripts/capture-workspace.cjs`

## REQ-DSH-008 · Lost columns
The system shall draw a card from the columns that remain when a refresh or cleaning step removed some, and note which columns it lost, without changing the pin.
- **Acceptance:** the chart comes back if the column returns in a later refresh.
- **Source:** `src/renderer/src/components/RemovedNote.tsx`, `src/shared/refresh.ts` · **Test:** `scripts/capture-refresh.cjs`

## REQ-DSH-009 · Chart or table
The system shall give each card a Chart / Table switch showing the same data as a table.
- **Acceptance:** a card's view is not saved with the workspace and the PDF always shows the chart.
- **Source:** `src/renderer/src/components/DashboardView.tsx` · **Test:** `scripts/capture-a11y.cjs`

## REQ-DSH-010 · Small windows
The system shall show one card per row when the window is narrow (below 900 px the sidebar is an icon rail).
- **Source:** `src/renderer/src/styles.css`, `src/renderer/src/lib/layoutPrefs.ts` · **Test:** `src/renderer/src/lib/layoutPrefs.test.ts`

## REQ-DSH-011 · Empty state
The system shall explain how to build a dashboard when it is empty, offering the Explore tab when a dataset is open.
- **Source:** `src/renderer/src/components/DashboardView.tsx` · **Test:** manual

## REQ-DSH-012 · Undoable
Dashboard edits (pin, remove, rename, move, resize, text edits, filter changes) shall be undoable and redoable.
- **Source:** `src/renderer/src/lib/undoDoc.ts` · **Test:** `src/renderer/src/lib/undoDoc.test.ts`, `scripts/capture-undo.cjs`
