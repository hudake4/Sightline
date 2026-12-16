# 09 · Calculated fields and text as numbers

Area prefixes: `REQ-CAL` (calculated fields) and `REQ-COD` (automatic numeric codes of text columns).

## Calculated fields

## REQ-CAL-001 · Defining a field
The system shall let the user define a field from a name and an expression (**+ New calculated field** in Explore) and use it wherever a column works: shelves, filters, Profile, Insights, drivers, the Data tab, joins' inputs and exports.
- **Source:** `src/renderer/src/components/CalcFieldDialog.tsx`, `src/main/calcFields.ts` · **Test:** `scripts/smoke-calc.mts`

## REQ-CAL-002 · Live preview
The system shall check an expression as it is typed and show its result type (Measure or Dimension), how many rows have a value, and the first 8 rows with the fields it reads.
- **Acceptance:** an error points at the offending character; a bad name and a bad expression are told apart; the whole dataset is evaluated so type and conversion errors appear in the preview, not in a chart.
- **Source:** `src/main/calcFields.ts` (`checkCalculatedField`) · **Test:** `scripts/smoke-calc.mts`

## REQ-CAL-003 · The language
The system shall support arithmetic, `||` for text, comparisons, `AND` / `OR` / `NOT`, `IS [NOT] NULL`, `[NOT] IN (...)`, `CASE WHEN` and `IF` / `IIF`, and a fixed set of functions: numbers (`ABS`, `ROUND`, `CEIL`, `FLOOR`, `SIGN`, `SQRT`, `LN`, `LOG`, `EXP`, `POWER`, `GREATEST`, `LEAST`), nulls (`COALESCE`, `IFNULL`, `ZN`, `NULLIF`, `ISNULL`), text (`UPPER`, `LOWER`, `TRIM`, `LTRIM`, `RTRIM`, `LENGTH`, `SUBSTR`, `LEFT`, `RIGHT`, `REPLACE`, `CONTAINS`, `STARTSWITH`, `ENDSWITH`, `FIND`, `SPLIT`, `CONCAT`), dates (`YEAR`, `QUARTER`, `MONTH`, `WEEK`, `DAY`, `WEEKDAY`, `HOUR`, `MONTHNAME`, `DAYNAME`, `DATETRUNC`, `DATEPART`, `DATEDIFF`, `TODAY`) and conversion (`NUMBER`, `TEXT`, `DATE`).
- **Acceptance:** names with spaces go in `[brackets]`, text in `'single quotes'`; an unknown function is refused with a "did you mean" hint where one is close. Four aliases also work: `CEILING` (`CEIL`), `LEN` (`LENGTH`), and `SUBSTRING` and `MID` (`SUBSTR`).
- **Source:** `src/main/calc.ts` (`FUNCTIONS`) · **Test:** `scripts/smoke-calc.mts`

## REQ-CAL-004 · Forgiving values
The system shall give an empty value, not an error, for division or remainder by zero and for a failed `NUMBER`, `DATE` or other conversion.
- **Source:** `src/main/calc.ts` · **Test:** `scripts/smoke-calc.mts`

## REQ-CAL-005 · Safety
The system shall tokenize and parse every expression itself and generate SQL only from the parse tree, never pasting the user's text into SQL.
- **Acceptance:** semicolons, comments, subqueries, SQL keywords, unknown functions and casts are rejected; an expression is at most 4,000 characters, 1,000 tokens and nesting depth 40; the generated SQL is at most 50,000 characters; a name is at most 64 characters; a dataset has at most 100 calculated fields.
- **Source:** `src/main/calc.ts` · **Test:** `scripts/hostile-calc.mts`

## REQ-CAL-006 · Row-level only
The system shall evaluate an expression row by row: there is no `SUM()` or `AVG()` inside an expression and no level-of-detail calculation.
- **Status:** Limitation · **Source:** `README.md` · **Test:** `scripts/hostile-calc.mts`

## REQ-CAL-007 · Names and dependencies
The system shall let a field use the fields defined before it, and shall refuse a name already taken by an imported column, a code or another field.
- **Acceptance:** fields are kept in dependency order; editing a field only sees the fields before it.
- **Source:** `src/main/calcFields.ts` (`checkName` use, `fixedNames`) · **Test:** `scripts/smoke-calc.mts`

## REQ-CAL-008 · All or nothing
The system shall validate the whole list of fields before changing anything, so a bad definition never replaces a working view.
- **Source:** `src/main/calcFields.ts` (`setCalculatedFields`) · **Test:** `scripts/smoke-calc.mts`

## REQ-CAL-009 · Imported data is untouched
The system shall materialise calculated fields as a view over the imported table, not as copied values.
- **Acceptance:** editing or deleting a field never needs the data rewritten; a deleted or renamed field is removed or renamed in charts that used it (a lost measure falls back to a row count).
- **Source:** `src/main/calcFields.ts`, `src/renderer/src/lib/calcFields.ts` · **Test:** `scripts/smoke-calc.mts`

## REQ-CAL-010 · Saved and restored
The system shall save calculated fields with the workspace and apply them again when a dataset loads.
- **Acceptance:** after Refresh each field is applied one by one: a field whose input column vanished is reported and dropped while the others keep working.
- **Source:** `src/main/calcFields.ts` (`restoreCalculatedFields`) · **Test:** `scripts/smoke-calc.mts`, `scripts/test-refresh.mts`

## Text as numbers

## REQ-COD-001 · Automatic codes
The system shall give every text column with 2 to 30 distinct values, whose values repeat on average, a numeric twin named `<column> #` listed under **Text as numbers**.
- **Acceptance:** unique columns (identifiers) and columns with more than 30 values are not coded; a name over 64 characters is skipped; nothing needs setting up and the imported data is untouched.
- **Source:** `src/main/calcFields.ts` (`encodeText`, `codeLayers`), `src/shared/codes.ts` · **Test:** `scripts/smoke-codes.mts`, `src/shared/codes.test.ts`

## REQ-COD-002 · Dictionary order
The system shall number the values A to Z (natural order, digits compared as numbers), or in the natural order of a known scale when every value belongs to one: Low / Medium / High, Never to Always, Strongly disagree to Strongly agree, weekdays and months.
- **Acceptance:** hovering a field shows its dictionary.
- **Source:** `src/shared/codes.ts` (`orderLabels`) · **Test:** `src/shared/codes.test.ts`

## REQ-COD-003 · Charts keep the words
The system shall show a code's labels wherever it appears in a chart.
- **Acceptance:** as a color it names the legend; on a bar, line, area, pie or heatmap axis it shows labels in code order; on a scatter axis, or as an average of a code, ticks and tooltips name the nearest label ("1.7 (≈ Medium)"); filters list labels; clicking a mark drills into the right code; the Table view and exports use labels.
- **Source:** `src/shared/codes.ts`, `src/main/db.ts` (`labelExpr`), `src/renderer/src/lib/chartOption.ts` · **Test:** `scripts/smoke-codes.mts`, `scripts/capture-codes.cjs`

## REQ-COD-004 · Codes stay out of data views
The system shall leave codes out of the Data tab, Profile, Insights, drivers, data exports and join inputs, so they never add noise or correlations between categories. Histograms take real numbers only; calculated fields may read a code but cannot reuse its name.
- **Source:** `src/main/db.ts`, `src/main/join.ts`, `src/main/insights.ts` · **Test:** `scripts/smoke-codes.mts`, `scripts/smoke-join.mts`

## REQ-COD-005 · Derived, not saved
The system shall derive the dictionary from the data every time a file loads, and shall not store it in a workspace; a joined dataset derives its own.
- **Source:** `src/main/calcFields.ts` · **Test:** `scripts/smoke-codes.mts`
