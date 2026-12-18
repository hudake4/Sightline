# 10 · Joining datasets

Area prefix: `REQ-JOIN`. `src/main/join.ts`, `src/shared/join.ts`, `JoinDialog.tsx`.

## Requirements

### Requirement: Creating a join
The app SHALL let the user combine two open datasets on one or more key column pairs with an inner, left, right or full join (**Join datasets…**, available with at least two datasets open).

**ID:** REQ-JOIN-001 · **Source:** `src/renderer/src/components/JoinDialog.tsx`, `src/main/join.ts` · **Test:** `scripts/smoke-join.mts`

#### Scenario: User joins two datasets
- **WHEN** at least two datasets are open and the user chooses **Join datasets…**
- **THEN** the user can combine them on one or more key column pairs with an inner, left, right or full join

### Requirement: Key checks
The app SHALL refuse a join with no key, with a key column used twice on one side, or with key columns of different types, and SHALL name the columns and types instead of casting silently.

**ID:** REQ-JOIN-002 · **Source:** `src/main/join.ts` (`plan`) · **Test:** `scripts/smoke-join.mts`

#### Scenario: Keys are invalid
- **WHEN** the join has no key, a key column used twice on one side, or key columns of different types
- **THEN** the join is refused
- **AND** the message names the columns and types instead of casting silently

### Requirement: Preview
The app SHALL preview a join before it is created: the first 50 rows, how many rows matched, how many exist on only one side, and how many rows the result has.

**ID:** REQ-JOIN-003 · **Source:** `src/main/join.ts` (`joinPreview`) · **Test:** `scripts/smoke-join.mts`

#### Scenario: User previews a join
- **WHEN** the user previews a join
- **THEN** the first 50 rows are shown
- **AND** the preview says how many rows matched, how many exist on only one side, and how many rows the result has

### Requirement: Warnings
The app SHALL warn, with counts, when duplicate keys would inflate the row count (and that sums and counts will be inflated), when no rows match, when the result would exceed the cap, and which columns are renamed.

**ID:** REQ-JOIN-004 · **Source:** `src/main/join.ts` (`warnings`) · **Test:** `scripts/smoke-join.mts`

#### Scenario: Join has a problem
- **WHEN** duplicate keys would inflate the row count, no rows match, or the result would exceed the cap
- **THEN** a warning gives the counts
- **AND** for duplicate keys the warning says sums and counts will be inflated

#### Scenario: Columns are renamed
- **WHEN** columns are renamed in the result
- **THEN** a warning says which

### Requirement: Result columns
The app SHALL show each key once, under the left name, taking the value from the side that is always present (the right key for a right join, the first non-empty for a full join), and SHALL rename a non-key column present on both sides by adding `_<dataset name>` (or `_left` / `_right` for equal names, then `_2`, `_3` if still taken), comparing names ignoring case.

**ID:** REQ-JOIN-005 · **Source:** `src/main/join.ts` (`plan`) · **Test:** `scripts/smoke-join.mts`

#### Scenario: Key columns
- **WHEN** a join result is built
- **THEN** each key is shown once, under the left name
- **AND** its value comes from the side that is always present (the right key for a right join, the first non-empty for a full join)

#### Scenario: Same column name on both sides
- **WHEN** a non-key column is present on both sides
- **THEN** it is renamed by adding `_<dataset name>`, or `_left` / `_right` for equal names, then `_2`, `_3` if still taken
- **AND** names are compared ignoring case

### Requirement: Limits
The app SHALL refuse a join with no rows, and a join of more than 50 million rows, with a message.

**ID:** REQ-JOIN-006 · **Source:** `src/main/join.ts` (`MAX_ROWS`, `createJoin`) · **Test:** `scripts/smoke-join.mts`

#### Scenario: Join size is out of bounds
- **WHEN** a join would have no rows or more than 50 million rows
- **THEN** it is refused with a message

### Requirement: A join is a snapshot
The app SHALL build a join as a new dataset that works in every tab, derive its own text-as-number codes from the joined text, and return the dataset already loaded when the same definition is created again.

**ID:** REQ-JOIN-007 · **Source:** `src/main/join.ts`, `src/shared/join.ts`, `src/shared/refresh.ts` (`staleJoins`) · **Test:** `scripts/smoke-join.mts`, `scripts/test-refresh-helpers.mts`

#### Scenario: User creates a join
- **WHEN** the user creates a join
- **THEN** it is a new dataset that works in every tab, with its own text-as-number codes
- **AND** creating the same definition again returns the dataset already loaded

#### Scenario: Existing join
- **WHEN** the user looks at an existing join
- **THEN** it cannot be edited (the user creates a new one)
- **AND** it has no Refresh button

#### Scenario: An input file is refreshed
- **WHEN** an input file of a join is refreshed
- **THEN** the join is not rebuilt
- **AND** the refresh notice lists joins now out of date and tells the user to close the join and create it again

#### Scenario: Advice for an out-of-date join
- **WHEN** a notice says a join is out of date (after a refresh or a cleaning step on one of its inputs)
- **THEN** it tells the user to close the join and create it again, because creating a join with the same definition while it is open returns the open, out-of-date one

### Requirement: Workspaces
The app SHALL save a join as its definition (never rows) and rebuild it when the workspace opens, after the datasets it reads are loaded, also when a join reads another join or a saved query.

**ID:** REQ-JOIN-008 · **Source:** `src/main/workspaceFile.ts` (`loadEntries`), `src/shared/workspace.ts` · **Test:** `scripts/smoke-workspace.mts`, `scripts/smoke-join.mts`

#### Scenario: Workspace opens
- **WHEN** a workspace with a join opens
- **THEN** the join is rebuilt from its definition after the datasets it reads are loaded, also when it reads another join or a saved query

#### Scenario: An input is not open
- **WHEN** an input of a join is not open
- **THEN** the join stays under **Not loaded**
- **AND** the dashboard offers **Re-create join**
- **AND** pins on it follow its definition key
