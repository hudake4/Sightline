# 07 · Insights

Area prefix: `REQ-INS`. Automatic findings about a dataset (`src/main/insights.ts`, statistics in `insightStats.ts`). One-click fixes are in [08](08-cleaning.md).

## REQ-INS-001 · Independent checks
The system shall run each Insights check independently, so a check that fails or runs out of time is reported in the notes and the others still deliver.
- **Acceptance:** the analysis has a time budget of 30 seconds; datasets with fewer than 20 rows are not analysed statistically; the report lists the analysis time, row and column counts and the notes.
- **Source:** `src/main/insights.ts` (`analyse`, `BUDGET_MS`, `MIN_ROWS`) · **Test:** `scripts/test-insights.mts`

## REQ-INS-002 · Shape of a finding
The system shall present each finding with a severity (info, notable, warning), a category (quality, correlation, outlier, trend, distribution, segment), a title, a one- or two-sentence explanation, the numbers behind it, concrete examples where they exist, the fields involved and what to do next.
- **Acceptance:** findings are ordered by severity, then by strength of evidence.
- **Source:** `src/shared/types.ts` (`Insight`) · **Test:** `scripts/test-insights.mts`

## REQ-INS-003 · Data quality findings
The system shall report: duplicate rows; empty fields and fields that are mostly empty (and where the empty values cluster); fields that never change; fields that look like identifiers; numbers or dates stored as text (and entries that break the pattern); placeholder text such as "N/A" or "unknown" that reads as a real category; the same value spelled several ways; sentinel numbers that probably mean "no value"; and dates more than a year in the future or before 1900.
- **Source:** `src/main/insights.ts` (`duplicates`, `missing`, `constantsAndIdentifiers`, `textProblems`, `labelVariants`, `sentinels`, `oddDates`) · **Test:** `scripts/test-insights.mts`

## REQ-INS-004 · Distribution findings
The system shall report outliers and heavy skew of numeric fields, fields where most rows hold exactly one value, mean-versus-median skew, and categories that dominate a field.
- **Source:** `src/main/insights.ts` (`distributions`) · **Test:** `scripts/test-insights.mts`

## REQ-INS-005 · Relationship findings
The system shall report statistically tested correlations between measures, and categories that explain differences in a measure (with the highest and lowest group and the share of difference explained).
- **Acceptance:** identifiers, calendar years and low-variance fields are not correlated; a calculated field is not paired with the fields it is computed from; at most 40 fields enter the correlation check, 15 dimensions and 6 measures the group check.
- **Source:** `src/main/insights.ts` (`correlations`, `segments`), `src/main/insightStats.ts` · **Test:** `scripts/test-insights.mts`

## REQ-INS-006 · Time findings
The system shall report trends over time (growing or shrinking record volume, or a measure trending up or down, with its strength) and periods with no records at all.
- **Source:** `src/main/insights.ts` (`trends`) · **Test:** `scripts/test-insights.mts`

## REQ-INS-007 · Automatic columns are left out
The system shall leave the automatic *Text as numbers* columns out of every finding.
- **Source:** `src/main/insights.ts` · **Test:** `scripts/smoke-codes.mts`

## REQ-INS-008 · Filter and export
The system shall let the user filter the findings by importance and by type and export the listed findings to CSV.
- **Acceptance:** the export has each finding's title, type, importance, summary, numbers, fields, examples and advice, after the filters; the file location comes from the save dialog.
- **Source:** `src/renderer/src/components/InsightsView.tsx`, `src/shared/insightExport.ts` · **Test:** `scripts/test-export.mts`

## REQ-INS-009 · Inspect a finding
The system shall let the user open the chart that shows a finding.
- **Source:** `src/renderer/src/components/InsightsView.tsx`, `src/renderer/src/App.tsx` · **Test:** manual

## REQ-INS-010 · Limits of the analysis
The system shall list the limits of the analysis in the report: checks that could not run, fields that were left out and fields chosen automatically.
- **Source:** `src/shared/types.ts` (`InsightReport.notes`) · **Test:** `scripts/test-insights.mts`

## REQ-INS-011 · Non-destructive
Insights shall never change the data or the file on disk.
- **Source:** `src/main/insights.ts` (reads only)
