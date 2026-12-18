# 07 · Insights

Area prefix: `REQ-INS`. Automatic findings about a dataset (`src/main/insights.ts`, statistics in `insightStats.ts`). One-click fixes are in [08](08-cleaning.md).

## Requirements

### Requirement: Independent checks
The app SHALL run each Insights check independently, so a check that fails or runs out of time is reported in the notes and the others still deliver.

**ID:** REQ-INS-001 · **Source:** `src/main/insights.ts` (`analyse`, `BUDGET_MS`, `MIN_ROWS`) · **Test:** `scripts/test-insights.mts`

#### Scenario: A check fails or times out
- **WHEN** one check fails or runs out of time
- **THEN** it is reported in the notes
- **AND** the other checks still deliver

#### Scenario: Analysis budget and size
- **WHEN** the analysis runs
- **THEN** it has a time budget of 30 seconds
- **AND** a dataset with fewer than 20 rows is not analysed statistically

#### Scenario: Report header
- **WHEN** the report is shown
- **THEN** it lists the analysis time, row and column counts and the notes

### Requirement: Shape of a finding
The app SHALL present each finding with a severity (info, notable, warning), a category (quality, correlation, outlier, trend, distribution, segment), a title, a one- or two-sentence explanation, the numbers behind it, concrete examples where they exist, the fields involved and what to do next.

**ID:** REQ-INS-002 · **Source:** `src/shared/types.ts` (`Insight`) · **Test:** `scripts/test-insights.mts`

#### Scenario: Findings are listed
- **WHEN** the findings are listed
- **THEN** they are ordered by severity, then by strength of evidence

### Requirement: Data quality findings
The app SHALL report: duplicate rows; empty fields and fields that are mostly empty (and where the empty values cluster); fields that never change; fields that look like identifiers; numbers or dates stored as text (and entries that break the pattern); placeholder text such as "N/A" or "unknown" that reads as a real category; the same value spelled several ways; sentinel numbers that probably mean "no value"; and dates more than a year in the future or before 1900.

**ID:** REQ-INS-003 · **Source:** `src/main/insights.ts` (`duplicates`, `missing`, `constantsAndIdentifiers`, `textProblems`, `labelVariants`, `sentinels`, `oddDates`) · **Test:** `scripts/test-insights.mts`

#### Scenario: Data has quality problems
- **WHEN** a dataset has duplicate rows, empty or mostly empty fields, constant fields, identifier-like fields, numbers or dates stored as text, placeholder text, one value spelled several ways, sentinel numbers, or dates more than a year in the future or before 1900
- **THEN** each is reported as a finding
- **AND** for mostly empty fields, where the empty values cluster is reported
- **AND** for numbers or dates stored as text, the entries that break the pattern are reported

### Requirement: Distribution findings
The app SHALL report outliers and heavy skew of numeric fields, fields where most rows hold exactly one value, mean-versus-median skew, and categories that dominate a field.

**ID:** REQ-INS-004 · **Source:** `src/main/insights.ts` (`distributions`) · **Test:** `scripts/test-insights.mts`

#### Scenario: Fields have unusual distributions
- **WHEN** numeric fields have outliers, heavy skew or a mean far from the median, most rows of a field hold one value, or a category dominates a field
- **THEN** each is reported as a finding

### Requirement: Relationship findings
The app SHALL report statistically tested correlations between measures, and categories that explain differences in a measure (with the highest and lowest group and the share of difference explained).

**ID:** REQ-INS-005 · **Source:** `src/main/insights.ts` (`correlations`, `segments`), `src/main/insightStats.ts` · **Test:** `scripts/test-insights.mts`

#### Scenario: Fields are paired
- **WHEN** correlations are checked
- **THEN** identifiers, calendar years and low-variance fields are not correlated
- **AND** a calculated field is not paired with the fields it is computed from

#### Scenario: Field caps
- **WHEN** the dataset has many fields
- **THEN** at most 40 fields enter the correlation check, and 15 dimensions and 6 measures the group check

### Requirement: Time findings
The app SHALL report trends over time (growing or shrinking record volume, or a measure trending up or down, with its strength) and periods with no records at all.

**ID:** REQ-INS-006 · **Source:** `src/main/insights.ts` (`trends`) · **Test:** `scripts/test-insights.mts`

#### Scenario: Data has a date field
- **WHEN** a dataset has a date field
- **THEN** trends in record volume or in a measure are reported with their strength
- **AND** periods with no records at all are reported

### Requirement: Automatic columns are left out
The app SHALL leave the automatic *Text as numbers* columns out of every finding.

**ID:** REQ-INS-007 · **Source:** `src/main/insights.ts` · **Test:** `scripts/smoke-codes.mts`

#### Scenario: Dataset has automatic codes
- **WHEN** Insights runs on a dataset with automatic *Text as numbers* columns
- **THEN** none of them appears in any finding

### Requirement: Filter and export
The app SHALL let the user filter the findings by importance and by type and export the listed findings to CSV.

**ID:** REQ-INS-008 · **Source:** `src/renderer/src/components/InsightsView.tsx`, `src/shared/insightExport.ts` · **Test:** `scripts/test-export.mts`

#### Scenario: User exports findings
- **WHEN** the user exports the findings after filtering
- **THEN** the CSV has each listed finding's title, type, importance, summary, numbers, fields, examples and advice
- **AND** the file location comes from the save dialog

### Requirement: Inspect a finding
The app SHALL let the user open the chart that shows a finding.

**ID:** REQ-INS-009 · **Source:** `src/renderer/src/components/InsightsView.tsx`, `src/renderer/src/App.tsx` · **Test:** `src/renderer/src/components/InsightsView.test.tsx`

#### Scenario: User inspects a finding
- **WHEN** the user chooses to inspect a finding
- **THEN** the chart that shows it opens

### Requirement: Limits of the analysis
The app SHALL list the limits of the analysis in the report: checks that could not run, fields that were left out and fields chosen automatically.

**ID:** REQ-INS-010 · **Source:** `src/shared/types.ts` (`InsightReport.notes`) · **Test:** `scripts/test-insights.mts`

#### Scenario: Report is shown
- **WHEN** the report is shown
- **THEN** it lists checks that could not run, fields that were left out and fields chosen automatically

### Requirement: Non-destructive
Insights SHALL never change the data or the file on disk.

**ID:** REQ-INS-011 · **Source:** `src/main/insights.ts` (reads only)

#### Scenario: Insights runs
- **WHEN** Insights runs on a dataset
- **THEN** the data and the file on disk are unchanged
