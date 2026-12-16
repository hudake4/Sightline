# 08 · Data cleaning

Area prefix: `REQ-CLN`. Introduced by issue #65. Steps are offered as buttons on Insights findings.

## Requirements

### Requirement: Step kinds
The app SHALL offer five cleaning steps: remove duplicate rows, convert a text column to numbers or dates, merge inconsistent spellings of a text column, fill empty values of a column, and drop rows where a column is empty.

**ID:** REQ-CLN-001 · **Source:** `src/shared/cleaning.ts` · **Test:** `scripts/test-cleaning.mts`, `src/shared/cleaning.test.ts`

#### Scenario: User looks for a cleaning step
- **WHEN** the user is offered cleaning steps
- **THEN** the five kinds are: remove duplicate rows, convert a text column to numbers or dates, merge spellings, fill empty values, and drop rows where a column is empty

### Requirement: Preview before applying
The app SHALL show what a step would do before it is applied: rows before and after, how many cells change, up to 8 before-and-after examples (or sample rows to be removed) and warnings.

**ID:** REQ-CLN-002 · **Source:** `src/main/cleaning.ts` (`previewCleaningStep`), `src/renderer/src/components/CleaningDialog.tsx` · **Test:** `scripts/test-cleaning.mts`

#### Scenario: User previews a step
- **WHEN** the user previews a step
- **THEN** the dialog shows rows before and after, how many cells change, up to 8 before-and-after examples (or sample rows to be removed) and warnings
- **AND** the preview changes nothing

#### Scenario: Newer preview request
- **WHEN** a newer preview is requested while one is running
- **THEN** it replaces the one still running

### Requirement: The source data is never changed
The app SHALL apply steps to a cleaned copy and leave the imported table and the file on disk as they were.

**ID:** REQ-CLN-003 · **Source:** `src/main/cleaning.ts` · **Test:** `scripts/test-cleaning.mts`

#### Scenario: User removes or switches off steps
- **WHEN** the user removes or switches off every step
- **THEN** the original rows are restored

#### Scenario: Rows are removed
- **WHEN** a step removes rows
- **THEN** the copy keeps the file's row order through a hidden row-position column, so the rest are never reshuffled

### Requirement: Steps are rules
The app SHALL store steps as rules rather than value snapshots, so re-applying them follows new data.

**ID:** REQ-CLN-004 · **Source:** `src/main/cleaning.ts` · **Test:** `scripts/test-cleaning.mts`

#### Scenario: Steps are re-applied
- **WHEN** steps are applied again
- **THEN** "most common spelling wins" and "fill with the median" are recomputed on every apply

### Requirement: Step behaviour
The app SHALL behave as follows for each step: remove duplicates keeps the first copy of each row, with empty values counted as equal; convert to number or date applies to text columns only; merge spellings maps variants differing in case or stray spaces to the most frequent spelling; fill replaces empty values; drop rows removes rows where the column is empty.

**ID:** REQ-CLN-005 · **Source:** `src/main/cleaning.ts` (`stepLayer`) · **Test:** `scripts/test-cleaning.mts` (each case is covered with planted data)

#### Scenario: Remove duplicates
- **WHEN** the user removes duplicates
- **THEN** the first copy of each row is kept
- **AND** empty values count as equal

#### Scenario: Convert to number or date
- **WHEN** the user converts a column
- **THEN** it applies to text columns only
- **AND** a column that already holds that type is a no-op

#### Scenario: Merge spellings
- **WHEN** the user merges spellings of a text column
- **THEN** variants differing in case or stray spaces map to the most frequent spelling
- **AND** ties go to the alphabetically first

#### Scenario: Fill empty values
- **WHEN** the user fills empty values with a value, the average, the median or the most common value
- **THEN** the fill keeps the column's type (a whole-number column stays whole)
- **AND** a typed value must be valid for the column
- **AND** a date has no default value

#### Scenario: Drop rows
- **WHEN** the user drops rows
- **THEN** rows where the column is empty are removed

### Requirement: Steps list
The app SHALL list applied steps at the top of the Insights tab, each switchable off and on and removable at any time.

**ID:** REQ-CLN-006 · **Source:** `src/renderer/src/components/InsightsView.tsx`, `src/renderer/src/App.tsx` · **Test:** `scripts/capture-ui-round3.cjs`

#### Scenario: Steps are listed
- **WHEN** the user opens the Insights tab with steps applied
- **THEN** each step shows its state (applied, off, failed, no effect, unsupported), rows before and after, and cells changed
- **AND** each step can be switched off, on or removed

#### Scenario: Sidebar marks a cleaned dataset
- **WHEN** any step is on
- **THEN** the sidebar marks the dataset as "cleaned"

### Requirement: Strict apply
The app SHALL refuse a change of steps that would make a calculated field stop working, and say which field and why.

**ID:** REQ-CLN-007 · **Source:** `src/main/calcFields.ts` (`rebase` strict), `src/main/cleaning.ts` · **Test:** `scripts/test-cleaning.mts`

#### Scenario: Change would break a calculated field
- **WHEN** a change of steps would make a calculated field stop working
- **THEN** the change is refused
- **AND** the message says which field and why

### Requirement: Forgiving restore
The app SHALL re-apply saved steps when a workspace opens and after Refresh in a forgiving mode: a step that no longer applies is reported and skipped, calculated fields that stop working are reported and left out, and every step stays in the list so saving does not lose it.

**ID:** REQ-CLN-008 · **Source:** `src/main/cleaning.ts` (`restoreCleaningSteps`), `src/main/workspaceFile.ts`, `src/main/refresh.ts` · **Test:** `scripts/test-cleaning.mts`, `scripts/test-refresh.mts`

#### Scenario: Workspace opens or data is refreshed
- **WHEN** saved steps are re-applied after a workspace opens or a Refresh
- **THEN** a step that no longer applies is reported and skipped
- **AND** calculated fields that stop working are reported and left out
- **AND** every step stays in the list so saving does not lose it

#### Scenario: Order of re-applying
- **WHEN** steps and calculated fields are restored
- **THEN** steps are applied before calculated fields, which may read the cleaned columns

### Requirement: Effects on the rest of the session
The app SHALL, after a step changes the data, refit the Explore chart and dashboard charts to the columns that are left, name the columns they lost, and list joined datasets built from the earlier data as out of date.

**ID:** REQ-CLN-009 · **Source:** `src/renderer/src/App.tsx` (`applyCleaning`) · **Test:** `scripts/capture-ui-round3.cjs`

#### Scenario: A step changes the data
- **WHEN** a step changes the data
- **THEN** the Explore chart and dashboard charts are refit to the columns that are left, and the lost columns are named
- **AND** joined datasets built from the earlier data are listed as out of date

### Requirement: Limits and compatibility
The app SHALL allow at most 100 steps per dataset, process changes to one dataset one at a time, drop malformed steps (counting them), drop repeated step ids, and keep a step kind it does not know untouched so it survives a save.

**ID:** REQ-CLN-010 · **Source:** `src/shared/cleaning.ts` (`sanitizeCleaningSteps`), `src/main/cleaning.ts` · **Test:** `src/shared/cleaning.test.ts`, `scripts/test-cleaning.mts`

#### Scenario: Steps are read
- **WHEN** steps are read from a workspace
- **THEN** malformed steps and repeated step ids are dropped, and the malformed ones are counted
- **AND** a step kind the app does not know is kept untouched so it survives a save

#### Scenario: Limits
- **WHEN** a dataset is changed
- **THEN** it holds at most 100 steps
- **AND** changes to one dataset are processed one at a time

### Requirement: Workspace
The app SHALL save the steps (including switched-off and failed ones, but not their status) in the workspace.

**ID:** REQ-CLN-011 · **Source:** `src/shared/workspace.ts` · **Test:** `scripts/test-cleaning.mts`, `scripts/smoke-workspace.mts`

#### Scenario: User saves a workspace
- **WHEN** the user saves a workspace
- **THEN** every step is saved, including switched-off and failed ones
- **AND** their status is not saved
