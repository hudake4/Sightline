# 10 · Joining datasets

Area prefix: `REQ-JOIN`. `src/main/join.ts`, `src/shared/join.ts`, `JoinDialog.tsx`.

## REQ-JOIN-001 · Creating a join
The system shall let the user combine two open datasets on one or more key column pairs with an inner, left, right or full join (**Join datasets…**, available with at least two datasets open).
- **Source:** `src/renderer/src/components/JoinDialog.tsx`, `src/main/join.ts` · **Test:** `scripts/smoke-join.mts`

## REQ-JOIN-002 · Key checks
The system shall refuse a join with no key, with a key column used twice on one side, or with key columns of different types, and shall name the columns and types instead of casting silently.
- **Source:** `src/main/join.ts` (`plan`) · **Test:** `scripts/smoke-join.mts`

## REQ-JOIN-003 · Preview
The system shall preview a join before it is created: the first 50 rows, how many rows matched, how many exist on only one side, and how many rows the result has.
- **Source:** `src/main/join.ts` (`joinPreview`) · **Test:** `scripts/smoke-join.mts`

## REQ-JOIN-004 · Warnings
The system shall warn, with counts, when duplicate keys would inflate the row count (and that sums and counts will be inflated), when no rows match, when the result would exceed the cap, and which columns are renamed.
- **Source:** `src/main/join.ts` (`warnings`) · **Test:** `scripts/smoke-join.mts`

## REQ-JOIN-005 · Result columns
The system shall show each key once, under the left name, taking the value from the side that is always present (the right key for a right join, the first non-empty for a full join), and shall rename a non-key column present on both sides by adding `_<dataset name>` (or `_left` / `_right` for equal names, then `_2`, `_3` if still taken), comparing names ignoring case.
- **Source:** `src/main/join.ts` (`plan`) · **Test:** `scripts/smoke-join.mts`

## REQ-JOIN-006 · Limits
The system shall refuse a join with no rows, and a join of more than 50 million rows, with a message.
- **Source:** `src/main/join.ts` (`MAX_ROWS`, `createJoin`) · **Test:** `scripts/smoke-join.mts`

## REQ-JOIN-007 · A join is a snapshot
The system shall build a join as a new dataset that works in every tab, derive its own text-as-number codes from the joined text, and return the dataset already loaded when the same definition is created again.
- **Acceptance:** an existing join cannot be edited (the user creates a new one); refreshing an input file does not rebuild it, and the refresh notice lists joins now out of date; a joined dataset has no Refresh button.
- **Source:** `src/main/join.ts`, `src/shared/join.ts`, `src/shared/refresh.ts` (`staleJoins`) · **Test:** `scripts/smoke-join.mts`, `scripts/test-refresh-helpers.mts`

## REQ-JOIN-008 · Workspaces
The system shall save a join as its definition (never rows) and rebuild it when the workspace opens, after the datasets it reads are loaded, also when a join reads another join or a saved query.
- **Acceptance:** if an input is not open the join stays under **Not loaded** and the dashboard offers **Re-create join**; pins on it follow its definition key.
- **Source:** `src/main/workspaceFile.ts` (`loadEntries`), `src/shared/workspace.ts` · **Test:** `scripts/smoke-workspace.mts`, `scripts/smoke-join.mts`
