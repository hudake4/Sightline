# 18 · Accessibility

Area prefix: `REQ-A11Y`. Charts are drawn on a canvas, which a screen reader cannot read, so every chart carries a text alternative.

## REQ-A11Y-001 · Chart text alternative
The system shall give every chart (in Explore and on dashboard cards) the role `img` with an `aria-label` made of its title, kind and fields followed by a one-line reading of the drawn result.
- **Acceptance:** for a bar chart: `Sum of Sales by Region (bar chart). Fields: Region, Sales. 3 categories; highest East (1,200.5), lowest West (30).`; other types say what fits them (a line chart also says where it starts and ends, a histogram its tallest bin, a scatter plot the range of each axis, a KPI its number).
- **Source:** `src/renderer/src/lib/chartSummary.ts` · **Test:** `scripts/test-chart-summary.mts`, `scripts/capture-a11y.cjs`

## REQ-A11Y-002 · The label follows the data
The system shall change the label with filters and fields.
- **Acceptance:** an empty result reads "No rows match the current filters"; a chart not drawn yet reads "Not drawn yet:" followed by the on-screen prompt; a dashboard card uses the card's own title; the sentence is built from the Table view's data so it matches the table.
- **Source:** `src/renderer/src/lib/chartSummary.ts` · **Test:** `scripts/test-chart-summary.mts`

## REQ-A11Y-003 · Table view as the equivalent
The system shall provide the Table view as a real table (captioned with the chart's title, with column headers) inside a named region that can take keyboard focus and be scrolled with the arrow keys, listing every value up to the first 500 rows.
- **Acceptance:** in Explore it is the **Chart / Table** switch above the chart; each dashboard card has the same switch.
- **Source:** `src/renderer/src/lib/resultTable.ts`, `src/renderer/src/components/ChartView.tsx` · **Test:** `scripts/capture-a11y.cjs`, `src/renderer/src/lib/resultTable.test.ts`

## REQ-A11Y-004 · ECharts' own aria option stays off
The system shall not turn on ECharts' own `aria` option, which would replace the label above and add decal patterns.
- **Source:** `src/renderer/src/lib/chartOption.ts` · **Test:** `scripts/capture-a11y.cjs`

## REQ-A11Y-005 · Keyboard operation
The system shall make every function reachable without a mouse.
- **Acceptance:** the tab bar is one Tab stop with arrow-key movement; dialogs trap focus and close with Esc; a dashboard card moves with the arrow keys and the Options menu; shelves hold field chips operable by keyboard; a command palette and jump list reach every field and shelf; the Refresh button keeps focus while it works.
- **Source:** `src/renderer/src/lib/a11y.ts`, components · **Test:** `scripts/capture-ui-round2.cjs`, `scripts/capture-ui-round3.cjs`, `scripts/capture-a11y.cjs`

## REQ-A11Y-006 · Status announcements
The system shall announce undo and redo steps in a polite live region, expose import progress as a `progressbar` with a status region, and move focus to **Cancel** while an import runs and back to the Open control when it ends.
- **Source:** `src/renderer/src/App.tsx`, `src/renderer/src/components/ImportProgress.tsx` · **Test:** `scripts/capture-import-cancel.cjs`

## REQ-A11Y-007 · Locked tabs explain themselves
The system shall mark a tab that needs data as `aria-disabled` and describe why ("Open data first") instead of removing it from reading order.
- **Source:** `src/renderer/src/App.tsx` · **Test:** manual

## REQ-A11Y-008 · Color
The system shall offer a colorblind-safe palette and shall not use color as the only carrier of a chart's meaning (every chart has the text alternative and Table view).
- **Source:** `src/renderer/src/lib/theme.ts` · **Test:** manual

## REQ-A11Y-009 · Assistive technology checks
The built app shall expose each chart as a graphic whose name is its full label (checked through the DOM and through Windows UI Automation).
- **Status:** Not yet verified (listening) — nobody has yet listened to Narrator, NVDA or JAWS read the labels aloud, so how they sound is untested.
- **Source:** `README.md` (Accessibility) · **Test:** `scripts/capture-a11y.cjs`
