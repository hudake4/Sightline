# 18 · Accessibility

Area prefix: `REQ-A11Y`. Charts are drawn on a canvas, which a screen reader cannot read, so every chart carries a text alternative.

## Requirements

### Requirement: Chart text alternative
The app SHALL give every chart (in Explore and on dashboard cards) the role `img` with an `aria-label` made of its title, kind and fields followed by a one-line reading of the drawn result.

**ID:** REQ-A11Y-001 · **Source:** `src/renderer/src/lib/chartSummary.ts` · **Test:** `scripts/test-chart-summary.mts`, `scripts/capture-a11y.cjs`

#### Scenario: Bar chart
- **WHEN** a bar chart is drawn
- **THEN** its label reads like `Sum of Sales by Region (bar chart). Fields: Region, Sales. 3 categories; highest East (1,200.5), lowest West (30).`

#### Scenario: Other chart types
- **WHEN** another chart type is drawn
- **THEN** its label says what fits that type
- **AND** a line chart also says where it starts and ends, a histogram its tallest bin, a scatter plot the range of each axis, and a KPI its number

### Requirement: The label follows the data
The app SHALL change the label with filters and fields.

**ID:** REQ-A11Y-002 · **Source:** `src/renderer/src/lib/chartSummary.ts` · **Test:** `scripts/test-chart-summary.mts`

#### Scenario: Result is empty
- **WHEN** a chart's result is empty
- **THEN** the label reads "No rows match the current filters"

#### Scenario: Chart is not drawn yet
- **WHEN** a chart is not drawn yet
- **THEN** the label reads "Not drawn yet:" followed by the on-screen prompt

#### Scenario: Dashboard card
- **WHEN** a dashboard card's chart is labelled
- **THEN** the card's own title is used

#### Scenario: Label is built
- **WHEN** a label is built
- **THEN** its sentence is built from the Table view's data so it matches the table

### Requirement: Table view as the equivalent
The app SHALL provide the Table view as a real table (captioned with the chart's title, with column headers) inside a named region that can take keyboard focus and be scrolled with the arrow keys, listing every value up to the first 500 rows.

**ID:** REQ-A11Y-003 · **Source:** `src/renderer/src/lib/resultTable.ts`, `src/renderer/src/components/ChartView.tsx` · **Test:** `scripts/capture-a11y.cjs`, `src/renderer/src/lib/resultTable.test.ts`

#### Scenario: User opens the Table view
- **WHEN** the user opens the Table view
- **THEN** it is a real table captioned with the chart's title, with column headers
- **AND** it sits inside a named region that can take keyboard focus and be scrolled with the arrow keys
- **AND** it lists every value up to the first 500 rows

#### Scenario: Where the switch is
- **WHEN** the user looks for the Table view
- **THEN** in Explore it is the **Chart / Table** switch above the chart
- **AND** each dashboard card has the same switch

### Requirement: ECharts' own aria option stays off
The app SHALL NOT turn on ECharts' own `aria` option, which would replace the label above and add decal patterns.

**ID:** REQ-A11Y-004 · **Source:** `src/renderer/src/lib/chartOption.ts` · **Test:** `scripts/capture-a11y.cjs`

#### Scenario: A chart is drawn
- **WHEN** a chart is drawn
- **THEN** ECharts' own `aria` option is off, so the label above is kept and no decal patterns are added

### Requirement: Keyboard operation
The app SHALL make every function reachable without a mouse.

**ID:** REQ-A11Y-005 · **Source:** `src/renderer/src/lib/a11y.ts`, components · **Test:** `scripts/capture-ui-round2.cjs`, `scripts/capture-ui-round3.cjs`, `scripts/capture-a11y.cjs`

#### Scenario: User operates the app by keyboard
- **WHEN** the user uses only the keyboard
- **THEN** the tab bar is one Tab stop with arrow-key movement
- **AND** dialogs trap focus and close with Esc
- **AND** a dashboard card moves with the arrow keys and the Options menu
- **AND** shelves hold field chips operable by keyboard
- **AND** a command palette and jump list reach every field and shelf
- **AND** the Refresh button keeps focus while it works

### Requirement: Status announcements
The app SHALL announce undo and redo steps in a polite live region, expose import progress as a `progressbar` with a status region, and move focus to **Cancel** while an import runs and back to the Open control when it ends.

**ID:** REQ-A11Y-006 · **Source:** `src/renderer/src/App.tsx`, `src/renderer/src/components/ImportProgress.tsx` · **Test:** `scripts/capture-import-cancel.cjs`

#### Scenario: User undoes or redoes
- **WHEN** the user undoes or redoes a step
- **THEN** the step is announced in a polite live region

#### Scenario: An import runs
- **WHEN** an import runs
- **THEN** its progress is exposed as a `progressbar` with a status region
- **AND** focus moves to **Cancel**
- **AND** when it ends, focus moves back to the Open control

### Requirement: Locked tabs explain themselves
The app SHALL mark a tab that needs data as `aria-disabled` and describe why ("Open data first") instead of removing it from reading order.

**ID:** REQ-A11Y-007 · **Source:** `src/renderer/src/App.tsx` · **Test:** `src/renderer/src/App.test.tsx`

#### Scenario: No dataset is open
- **WHEN** no dataset is open
- **THEN** a tab that needs data is marked `aria-disabled` and described with "Open data first"
- **AND** it stays in the reading order

### Requirement: Color
The app SHALL offer a colorblind-safe palette and SHALL NOT use color as the only carrier of a chart's meaning (every chart has the text alternative and Table view).

**ID:** REQ-A11Y-008 · **Source:** `src/renderer/src/lib/theme.ts` · **Test:** `src/renderer/src/lib/theme.test.tsx`

#### Scenario: User wants a colorblind-safe palette
- **WHEN** the user opens the palette choices
- **THEN** a colorblind-safe palette is offered

#### Scenario: Chart meaning
- **WHEN** a chart carries meaning in color
- **THEN** the same meaning is also available through the text alternative and the Table view

### Requirement: Assistive technology checks
The built app SHALL expose each chart as a graphic whose name is its full label (checked through the DOM and through Windows UI Automation).

**ID:** REQ-A11Y-009 · **Status:** Not yet verified (listening) — nobody has yet listened to Narrator, NVDA or JAWS read the labels aloud, so how they sound is untested. · **Source:** `README.md` (Accessibility) · **Test:** `scripts/capture-a11y.cjs`

#### Scenario: Chart is inspected through the DOM or Windows UI Automation
- **WHEN** a chart in the built app is inspected through the DOM or through Windows UI Automation
- **THEN** it is exposed as a graphic whose name is its full label

#### Scenario: Screen reader reads a label
- **WHEN** Narrator, NVDA or JAWS reads a chart label aloud
- **THEN** how it sounds is untested (not yet verified)
