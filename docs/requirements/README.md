# Sightline requirements

This folder records what Sightline (v0.12.0) is required to do, written from the code as it stands. It is a baseline, not a wish list: each requirement describes behaviour that exists, says how to check it, and points at the code and the test that cover it.

## How to read a requirement

```
### Requirement: Theme selection
The app SHALL let users switch between light and dark themes,
defaulting to the system preference.

**ID:** REQ-AREA-NNN · **Source:** file(s) that implement it · **Test:** script, Vitest file, or "manual"
(plus **Status:** only when not plain "Implemented")

#### Scenario: User toggles dark mode
- **WHEN** the user clicks the theme toggle
- **THEN** the app switches to dark mode and persists the choice
```

- **Requirement.** One `### Requirement: <title>` heading and one `SHALL` statement of what the app must do.
- **Scenario.** Each requirement has one or more `#### Scenario:` blocks that say how to observe it, written as **WHEN** (the trigger) and **THEN** (the result). Further results use **AND**. A scenario describes one observable case, so a requirement with several behaviours has several scenarios.
- **Traceability line.** The line under the statement keeps the permanent ID, the code that implements it, and the test that checks it. It sits outside the scenarios so they stay plain behaviour.
- **IDs are permanent.** Add new numbers; do not renumber. If a requirement is removed, say so in its file rather than reusing the ID. Gaps in numbering (for example `REQ-CHT-018`) are deliberate, so that related requirements stay grouped.
- **Status.** No status line means *Implemented*, and it is covered by the stated test. **Limitation** is behaviour the project documents as a known gap. **Not yet verified** is something the project says it has not checked on a real system.
- **Test.** `scripts/…` are Node scripts run by `npm test` (they need DuckDB, exceljs or the file system); `src/**/*.test.ts` are Vitest tests; `capture-*.cjs` scripts drive the real app and save screenshots (they check behaviour by looking, so they count as evidence but not as an assertion); `CI` means a GitHub workflow; `manual` means no automated check exists.

## Areas

| # | File | Prefix | Requirements |
|---|------|--------|--------------|
| 01 | [Importing data](01-import.md) | `REQ-IMP` | 17 |
| 02 | [Open from URL](02-open-from-url.md) | `REQ-URL` | 14 |
| 03 | [Databases](03-database.md) | `REQ-DB` | 14 |
| 04 | [Data and Profile tabs](04-data-and-profile.md) | `REQ-DATA`, `REQ-PRO` | 13 |
| 05 | [Explore](05-explore.md) | `REQ-EXP` | 21 |
| 06 | [Chart types and overlays](06-chart-types.md) | `REQ-CHT` | 25 |
| 07 | [Insights](07-insights.md) | `REQ-INS` | 11 |
| 08 | [Cleaning](08-cleaning.md) | `REQ-CLN` | 11 |
| 09 | [Calculated fields and text-as-number codes](09-calculated-fields.md) | `REQ-CAL`, `REQ-COD` | 15 |
| 10 | [Joins](10-joins.md) | `REQ-JOIN` | 8 |
| 11 | [SQL console](11-sql-console.md) | `REQ-SQL` | 11 |
| 12 | [Dashboard](12-dashboard.md) | `REQ-DSH` | 14 |
| 13 | [Exporting](13-export.md) | `REQ-OUT` | 14 |
| 14 | [Workspaces and autosave](14-workspaces.md) | `REQ-WS` | 14 |
| 15 | [Refresh](15-refresh.md) | `REQ-RFR` | 11 |
| 16 | [Application shell](16-app-shell.md) | `REQ-APP` | 13 |
| 17 | [Updates, packaging and releases](17-updates-and-releases.md) | `REQ-UPD` | 12 |
| 18 | [Accessibility](18-accessibility.md) | `REQ-A11Y` | 9 |
| 19 | [Non-functional](19-non-functional.md) | `REQ-NFR` | 21 |
| | **Total** | | **268** |

To recount after editing: `Select-String -Path docs/requirements/[0-9]*.md -Pattern '^### Requirement:' | Measure-Object` (the pattern `[0-9]*` leaves out this file, whose example heading above would otherwise be counted too).

## Known limitations and unverified items

| Where | What |
|-------|------|
| REQ-IMP-017 (01) | After cancelling a CSV import, DuckDB keeps scanning in the background until type detection ends; quitting in that window can end the process with a native crash code. |
| REQ-URL-014 (02) | Open from URL is limited to public single files of at most 500 MB: no Excel, compressed files, glob patterns, sign-in or private networks. |
| REQ-CAL-006 (09) | Calculated fields are row-level only: no aggregates or level-of-detail calculations. |
| REQ-WS-014 (14) | Dashboard filters live in local storage, not the workspace file. |
| REQ-UPD-011 (17) | Builds are unsigned, so SmartScreen may warn and the update signature is not checked. |
| REQ-UPD-012 (17) | SmartScreen/UAC behaviour, differential download and session restore after *Restart now* are unverified on a real release. |
| REQ-A11Y-009 (18) | Nobody has listened to Narrator, NVDA or JAWS read the chart labels. |

## Where the evidence is thin

Requirements whose only test is `manual`, or that rely on screenshot scripts, are the weakest. Only `REQ-IMP-007` still names `manual` beside an automated check. The Electron window itself (real window creation, native file dialogs, the installer and file association on Windows) is checked by the component and main-process tests against stand-ins, not by driving the packaged app, so a break that only shows in the real binary is still found by hand.

## Provenance and caveats

These were written by reading the source, the README, `CLAUDE.md` and the test scripts. They have not been run against the app one by one. Where code and README disagreed, the code was taken as correct.

A review on 2026-12-15 (v0.12.0) checked them against the code without running the app: every file named in a **Source** or **Test** line exists, the symbols named beside a source file are in it, the constants quoted (limits, timeouts, defaults, caps, window size, wells of each chart type) match their definitions, the requirement counts above match the files, and the README's script list matches `scripts/`. Behaviour that only shows when the app runs (for example how a screen looks) was not re-checked. Some areas (the Explore field-well model, chart option builders, Insights ranking details) were summarised from their entry points rather than read line by line, so check a requirement against its **Source** before relying on a specific number.

On 2026-12-15 all requirements were rewritten from the *shall / Acceptance* form into the Requirement / Scenario (WHEN / THEN) form described above. The IDs, sources, tests and statuses were carried over unchanged. The old *Acceptance* bullets were split into scenarios, and a requirement that had none got a scenario drawn from its statement, so no scenario adds behaviour the old text did not state.

## Related issues

- [#103](https://github.com/hudake4/Sightline/issues/103) (out-of-date chart design note) and [#104](https://github.com/hudake4/Sightline/issues/104) (README had no database section): found while reading the code, and fixed together with the other README differences in one documentation pull request.

## Keeping this current

Every pull request must add a requirement, modify a scenario, or add a scenario, unless it changes no observable behaviour (the exemption and its wording are in `CLAUDE.md`). The `Requirements change` job in `.github/workflows/checks.yml` fails the pull request otherwise. Make the change in the same pull request as the behaviour. Add a test where the status says `manual`, and update the count above. This folder is documentation only, so it needs no media-refresh issue.
