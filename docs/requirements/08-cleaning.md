# 08 · Data cleaning

Area prefix: `REQ-CLN`. Introduced by issue #65. Steps are offered as buttons on Insights findings.

## REQ-CLN-001 · Step kinds
The system shall offer five cleaning steps: remove duplicate rows, convert a text column to numbers or dates, merge inconsistent spellings of a text column, fill empty values of a column, and drop rows where a column is empty.
- **Source:** `src/shared/cleaning.ts` · **Test:** `scripts/test-cleaning.mts`, `src/shared/cleaning.test.ts`

## REQ-CLN-002 · Preview before applying
The system shall show what a step would do before it is applied: rows before and after, how many cells change, up to 8 before-and-after examples (or sample rows to be removed) and warnings.
- **Acceptance:** a preview changes nothing; a newer preview request replaces the one still running.
- **Source:** `src/main/cleaning.ts` (`previewCleaningStep`), `src/renderer/src/components/CleaningDialog.tsx` · **Test:** `scripts/test-cleaning.mts`

## REQ-CLN-003 · The source data is never changed
The system shall apply steps to a cleaned copy and leave the imported table and the file on disk as they were.
- **Acceptance:** removing or switching off every step restores the original rows; the copy keeps the file's row order through a hidden row-position column, so removing rows never reshuffles the rest.
- **Source:** `src/main/cleaning.ts` · **Test:** `scripts/test-cleaning.mts`

## REQ-CLN-004 · Steps are rules
The system shall store steps as rules rather than value snapshots, so re-applying them follows new data.
- **Acceptance:** "most common spelling wins" and "fill with the median" are recomputed on every apply.
- **Source:** `src/main/cleaning.ts` · **Test:** `scripts/test-cleaning.mts`

## REQ-CLN-005 · Step behaviour
- Remove duplicates keeps the first copy of each row; empty values count as equal.
- Convert to number or date applies to text columns only; a column that already holds that type is a no-op.
- Merge spellings (text columns) maps variants differing in case or stray spaces to the most frequent spelling, ties to the alphabetically first.
- Fill with a value, the average, the median or the most common value; the fill keeps the column's type (a whole-number column stays whole); a typed value must be valid for the column; a date has no default value.
- Drop rows removes rows where the column is empty.
- **Acceptance:** each case is covered by `test-cleaning.mts` with planted data.
- **Source:** `src/main/cleaning.ts` (`stepLayer`) · **Test:** `scripts/test-cleaning.mts`

## REQ-CLN-006 · Steps list
The system shall list applied steps at the top of the Insights tab, each switchable off and on and removable at any time.
- **Acceptance:** each step shows its state (applied, off, failed, no effect, unsupported), rows before and after, and cells changed; the sidebar marks a dataset as "cleaned" while any step is on.
- **Source:** `src/renderer/src/components/InsightsView.tsx`, `src/renderer/src/App.tsx` · **Test:** `scripts/capture-ui-round3.cjs`

## REQ-CLN-007 · Strict apply
The system shall refuse a change of steps that would make a calculated field stop working, and say which field and why.
- **Source:** `src/main/calcFields.ts` (`rebase` strict), `src/main/cleaning.ts` · **Test:** `scripts/test-cleaning.mts`

## REQ-CLN-008 · Forgiving restore
The system shall re-apply saved steps when a workspace opens and after Refresh in a forgiving mode: a step that no longer applies is reported and skipped, calculated fields that stop working are reported and left out, and every step stays in the list so saving does not lose it.
- **Acceptance:** steps are applied before calculated fields, which may read the cleaned columns.
- **Source:** `src/main/cleaning.ts` (`restoreCleaningSteps`), `src/main/workspaceFile.ts`, `src/main/refresh.ts` · **Test:** `scripts/test-cleaning.mts`, `scripts/test-refresh.mts`

## REQ-CLN-009 · Effects on the rest of the session
The system shall, after a step changes the data, refit the Explore chart and dashboard charts to the columns that are left, name the columns they lost, and list joined datasets built from the earlier data as out of date.
- **Source:** `src/renderer/src/App.tsx` (`applyCleaning`) · **Test:** `scripts/capture-ui-round3.cjs`

## REQ-CLN-010 · Limits and compatibility
The system shall allow at most 100 steps per dataset, process changes to one dataset one at a time, drop malformed steps (counting them), drop repeated step ids, and keep a step kind it does not know untouched so it survives a save.
- **Source:** `src/shared/cleaning.ts` (`sanitizeCleaningSteps`), `src/main/cleaning.ts` · **Test:** `src/shared/cleaning.test.ts`, `scripts/test-cleaning.mts`

## REQ-CLN-011 · Workspace
The system shall save the steps (including switched-off and failed ones, but not their status) in the workspace.
- **Source:** `src/shared/workspace.ts` · **Test:** `scripts/test-cleaning.mts`, `scripts/smoke-workspace.mts`
