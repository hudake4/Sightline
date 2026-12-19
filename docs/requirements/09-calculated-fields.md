# 09 · Calculated fields and text as numbers

Area prefixes: `REQ-CAL` (calculated fields) and `REQ-COD` (automatic numeric codes of text columns).

## Calculated fields

### Requirement: Defining a field
The app SHALL let the user define a field from a name and an expression (**+ New calculated field** in Explore) and use it wherever a column works: shelves, filters, Profile, Insights, drivers, the Data tab, joins' inputs and exports.

**ID:** REQ-CAL-001 · **Source:** `src/renderer/src/components/CalcFieldDialog.tsx`, `src/main/calcFields.ts` · **Test:** `scripts/smoke-calc.mts`

#### Scenario: User defines a calculated field
- **WHEN** the user defines a field with **+ New calculated field**, giving a name and an expression
- **THEN** the field can be used on shelves, in filters, in Profile, Insights and drivers, in the Data tab, as a join input and in exports

### Requirement: Live preview
The app SHALL check an expression as it is typed and show its result type (Measure or Dimension), how many rows have a value, and the first 8 rows with the fields it reads.

**ID:** REQ-CAL-002 · **Source:** `src/main/calcFields.ts` (`checkCalculatedField`) · **Test:** `scripts/smoke-calc.mts`

#### Scenario: User types an expression
- **WHEN** the user types an expression
- **THEN** the preview shows its result type (Measure or Dimension), how many rows have a value, and the first 8 rows with the fields it reads

#### Scenario: Expression has an error
- **WHEN** the name or expression is invalid
- **THEN** an error points at the offending character
- **AND** a bad name and a bad expression are told apart

#### Scenario: Type or conversion error
- **WHEN** the expression produces a type or conversion error on some row
- **THEN** it appears in the preview, because the whole dataset is evaluated, not in a chart

### Requirement: The language
The app SHALL support arithmetic, `||` for text, comparisons, `AND` / `OR` / `NOT`, `IS [NOT] NULL`, `[NOT] IN (...)`, `CASE WHEN` and `IF` / `IIF`, and a fixed set of functions: numbers (`ABS`, `ROUND`, `TRUNC`, `CEIL`, `FLOOR`, `SIGN`, `MOD`, `SQRT`, `LN`, `LOG`, `EXP`, `POWER`, `GREATEST`, `LEAST`, `CLAMP`, `BIN`, `PI`, `SIN`, `COS`, `TAN`, `ASIN`, `ACOS`, `ATAN`, `ATAN2`, `DEGREES`, `RADIANS`), nulls (`COALESCE`, `IFNULL`, `ZN`, `NULLIF`, `ISNULL`), text (`UPPER`, `LOWER`, `TRIM`, `LTRIM`, `RTRIM`, `LENGTH`, `SUBSTR`, `LEFT`, `RIGHT`, `REPLACE`, `CONTAINS`, `STARTSWITH`, `ENDSWITH`, `FIND`, `SPLIT`, `CONCAT`, `LPAD`, `RPAD`, `REVERSE`), patterns (`REGEXP_MATCH`, `REGEXP_EXTRACT`, `REGEXP_REPLACE`), dates (`YEAR`, `QUARTER`, `MONTH`, `WEEK`, `DAY`, `WEEKDAY`, `HOUR`, `MONTHNAME`, `DAYNAME`, `DATETRUNC`, `DATEPART`, `DATEDIFF`, `DATEADD`, `MAKEDATE`, `ENDOFMONTH`, `TODAY`, `NOW`), and conversion and tests (`NUMBER`, `TEXT`, `DATE`, `ISNUMBER`, `ISDATE`).

**ID:** REQ-CAL-003 · **Source:** `src/main/calc.ts` (`FUNCTIONS`) · **Test:** `scripts/smoke-calc.mts`

#### Scenario: Names and text in an expression
- **WHEN** an expression names a field with spaces or contains text
- **THEN** the names go in `[brackets]` and the text in `'single quotes'`

#### Scenario: Aliases
- **WHEN** an expression uses `CEILING`, `LEN`, `SUBSTRING` or `MID`
- **THEN** they work as aliases of `CEIL`, `LENGTH` and `SUBSTR`

#### Scenario: Unknown function
- **WHEN** an expression uses an unknown function
- **THEN** it is refused with a "did you mean" hint where one is close

#### Scenario: Pattern functions
- **WHEN** an expression uses `REGEXP_MATCH`, `REGEXP_EXTRACT` or `REGEXP_REPLACE`
- **THEN** the pattern is quoted text, matched with RE2, and `(?i)` at its start ignores case
- **AND** `REGEXP_EXTRACT` gives an empty value when nothing matches, and `REGEXP_REPLACE` replaces every match (`\1` is a group)

#### Scenario: Padding, buckets and date arithmetic
- **WHEN** an expression uses `LPAD`, `BIN`, `CLAMP` or `DATEADD`
- **THEN** `LPAD(7, 3, '0')` gives `007`, `BIN(37, 10)` gives 30, `CLAMP(15, 0, 10)` gives 10 and `DATEADD('month', 1, d)` moves the date by whole months to the end of a shorter month
- **AND** `DATEADD` of a year to day unit stays a date, while hours, minutes and seconds give a date-time

### Requirement: Forgiving values
The app SHALL give an empty value, not an error, for division or remainder by zero and for a failed `NUMBER`, `DATE` or other conversion.

**ID:** REQ-CAL-004 · **Source:** `src/main/calc.ts` · **Test:** `scripts/smoke-calc.mts`

#### Scenario: Row cannot be computed
- **WHEN** a row divides by zero, takes a remainder by zero, or a `NUMBER`, `DATE` or other conversion fails
- **THEN** its value is empty, not an error

#### Scenario: Impossible date, out-of-range input or overflow
- **WHEN** a row gives `MAKEDATE` a day that does not exist (February 30), `ASIN` or `ACOS` a value outside -1 to 1, `BIN` a size of 0, or `DATEADD` a step that would leave the range of dates
- **THEN** its value is empty, not an error

### Requirement: Safety
The app SHALL tokenize and parse every expression itself and generate SQL only from the parse tree, never pasting the user's text into SQL.

**ID:** REQ-CAL-005 · **Source:** `src/main/calc.ts` · **Test:** `scripts/hostile-calc.mts`

#### Scenario: Expression contains SQL constructs
- **WHEN** an expression contains semicolons, comments, subqueries, SQL keywords, unknown functions or casts
- **THEN** it is rejected

#### Scenario: Expression or field is too large
- **WHEN** an expression exceeds 4,000 characters, 1,000 tokens or nesting depth 40, the generated SQL exceeds 50,000 characters, a name exceeds 64 characters, or a dataset would hold more than 100 calculated fields
- **THEN** it is rejected

#### Scenario: Pattern, width or unit is not a fixed value
- **WHEN** a pattern is a field or a computed value, is over 300 characters, or a pad width or group number is a field or is not a whole number from 0 to 1000, or a date unit is not one of the listed units
- **THEN** it is rejected

#### Scenario: Pattern that would make a backtracking engine hang
- **WHEN** an expression applies `(a+)+$` to a long run of `a` followed by `b`
- **THEN** it returns at once, because patterns run on RE2

### Requirement: Row-level only
The app SHALL evaluate an expression row by row: there is no `SUM()` or `AVG()` inside an expression and no level-of-detail calculation.

**ID:** REQ-CAL-006 · **Status:** Limitation · **Source:** `README.md` · **Test:** `scripts/hostile-calc.mts`

#### Scenario: Expression uses an aggregate
- **WHEN** an expression uses `SUM()` or `AVG()` or asks for a level-of-detail calculation
- **THEN** it is not supported (documented limitation)

### Requirement: Names and dependencies
The app SHALL let a field use the fields defined before it, and SHALL refuse a name already taken by an imported column, a code or another field.

**ID:** REQ-CAL-007 · **Source:** `src/main/calcFields.ts` (`checkName` use, `fixedNames`) · **Test:** `scripts/smoke-calc.mts`

#### Scenario: Field uses an earlier field
- **WHEN** a field uses fields defined before it
- **THEN** fields are kept in dependency order
- **AND** editing a field only sees the fields before it

#### Scenario: Name is taken
- **WHEN** the user names a field with the name of an imported column, a code or another field
- **THEN** the name is refused

### Requirement: All or nothing
The app SHALL validate the whole list of fields before changing anything, so a bad definition never replaces a working view.

**ID:** REQ-CAL-008 · **Source:** `src/main/calcFields.ts` (`setCalculatedFields`) · **Test:** `scripts/smoke-calc.mts`

#### Scenario: One definition in the list is bad
- **WHEN** the list of fields contains a bad definition
- **THEN** nothing is changed and the working view stays

### Requirement: Imported data is untouched
The app SHALL materialise calculated fields as a view over the imported table, not as copied values.

**ID:** REQ-CAL-009 · **Source:** `src/main/calcFields.ts`, `src/renderer/src/lib/calcFields.ts` · **Test:** `scripts/smoke-calc.mts`

#### Scenario: User edits or deletes a field
- **WHEN** the user edits or deletes a calculated field
- **THEN** the data does not need rewriting

#### Scenario: Field used by a chart is deleted or renamed
- **WHEN** a deleted or renamed field was used by a chart
- **THEN** the chart removes or renames it
- **AND** a lost measure falls back to a row count

### Requirement: Saved and restored
The app SHALL save calculated fields with the workspace and apply them again when a dataset loads.

**ID:** REQ-CAL-010 · **Source:** `src/main/calcFields.ts` (`restoreCalculatedFields`) · **Test:** `scripts/smoke-calc.mts`, `scripts/test-refresh.mts`

#### Scenario: Dataset loads from a workspace
- **WHEN** a dataset loads from a workspace
- **THEN** its saved calculated fields are applied again

#### Scenario: Refresh removes an input column
- **WHEN** a Refresh removes the input column of a field
- **THEN** each field is applied one by one
- **AND** that field is reported and dropped while the others keep working

## Text as numbers

### Requirement: Automatic codes
The app SHALL give every text column with 2 to 30 distinct values, whose values repeat on average, a numeric twin named `<column> #` listed under **Text as numbers**.

**ID:** REQ-COD-001 · **Source:** `src/main/calcFields.ts` (`encodeText`, `codeLayers`), `src/shared/codes.ts` · **Test:** `scripts/smoke-codes.mts`, `src/shared/codes.test.ts`

#### Scenario: Text column qualifies
- **WHEN** a text column has 2 to 30 distinct values that repeat on average
- **THEN** it gets a numeric twin named `<column> #` under **Text as numbers**
- **AND** nothing needs setting up and the imported data is untouched

#### Scenario: Text column does not qualify
- **WHEN** a column is unique (an identifier), has more than 30 values, or would need a name over 64 characters
- **THEN** it is not coded

### Requirement: Dictionary order
The app SHALL number the values A to Z (natural order, digits compared as numbers), or in the natural order of a known scale when every value belongs to one: Low / Medium / High, Never to Always, Strongly disagree to Strongly agree, weekdays and months.

**ID:** REQ-COD-002 · **Source:** `src/shared/codes.ts` (`orderLabels`) · **Test:** `src/shared/codes.test.ts`

#### Scenario: Values form a known scale
- **WHEN** every value belongs to a known scale
- **THEN** values are numbered in the scale's natural order

#### Scenario: Values do not form a known scale
- **WHEN** the values do not all belong to one scale
- **THEN** values are numbered A to Z in natural order, with digits compared as numbers

#### Scenario: User hovers a field
- **WHEN** the user hovers a coded field
- **THEN** its dictionary is shown

### Requirement: Charts keep the words
The app SHALL show a code's labels wherever it appears in a chart.

**ID:** REQ-COD-003 · **Source:** `src/shared/codes.ts`, `src/main/db.ts` (`labelExpr`), `src/renderer/src/lib/chartOption.ts` · **Test:** `scripts/smoke-codes.mts`, `scripts/capture-codes.cjs`

#### Scenario: Code used as color
- **WHEN** a code is used as a color
- **THEN** it names the legend

#### Scenario: Code on a category axis
- **WHEN** a code is on a bar, line, area, pie or heatmap axis
- **THEN** labels show in code order

#### Scenario: Code on a scatter axis or averaged
- **WHEN** a code is on a scatter axis, or an average of a code is shown
- **THEN** ticks and tooltips name the nearest label ("1.7 (≈ Medium)")

#### Scenario: Filters, drilling, tables and exports
- **WHEN** the user filters, clicks a mark, or views the Table view or an export
- **THEN** filters list labels
- **AND** clicking a mark drills into the right code
- **AND** the Table view and exports use labels

### Requirement: Codes stay out of data views
The app SHALL leave codes out of the Data tab, Profile, Insights, drivers, data exports and join inputs, so they never add noise or correlations between categories. Histograms SHALL take real numbers only; calculated fields MAY read a code but SHALL NOT reuse its name.

**ID:** REQ-COD-004 · **Source:** `src/main/db.ts`, `src/main/join.ts`, `src/main/insights.ts` · **Test:** `scripts/smoke-codes.mts`, `scripts/smoke-join.mts`

#### Scenario: Data views are shown
- **WHEN** the Data tab, Profile, Insights, drivers, a data export or a join input is shown
- **THEN** codes are left out

#### Scenario: Histogram or calculated field
- **WHEN** a histogram is drawn or a calculated field is defined
- **THEN** the histogram takes real numbers only
- **AND** the calculated field may read a code but cannot reuse its name

### Requirement: Derived, not saved
The app SHALL derive the dictionary from the data every time a file loads, and SHALL NOT store it in a workspace; a joined dataset derives its own.

**ID:** REQ-COD-005 · **Source:** `src/main/calcFields.ts` · **Test:** `scripts/smoke-codes.mts`

#### Scenario: File loads or workspace is saved
- **WHEN** a file loads
- **THEN** the dictionary is derived from the data
- **AND** it is not stored in a workspace

#### Scenario: Joined dataset
- **WHEN** a joined dataset is created
- **THEN** it derives its own dictionary
