# 17 · Updates, packaging and releases

Area prefix: `REQ-UPD`. Introduced by issue #52. `src/main/updater.ts`, `updateController.ts`, `src/shared/updateState.ts`.

## Requirements

### Requirement: One check per launch
The app SHALL check GitHub for a newer release once per launch, about 8 seconds after start, in a packaged Windows build only, and SHALL do nothing in development.

**ID:** REQ-UPD-001 · **Source:** `src/shared/updateState.ts` (`updateMode`), `src/main/updater.ts` · **Test:** `scripts/test-updater.mts`, `src/shared/updateState.test.ts`

#### Scenario: Packaged Windows build starts
- **WHEN** a packaged Windows build starts
- **THEN** it checks GitHub for a newer release once, about 8 seconds after start
- **AND** nothing is asked or shown while it checks

#### Scenario: Development
- **WHEN** the app runs in development
- **THEN** it does nothing

### Requirement: Installed build
The app SHALL, in the installed build, download a newer release in the background (a differential download from the `.blockmap` where possible, else the whole file) and then show "Update ready: Sightline x.y.z. It installs when you restart." with **Restart now** (silent install, then start again) and **Later**.

**ID:** REQ-UPD-002 · **Source:** `src/main/updateController.ts`, `src/renderer/src/components/UpdatePrompt.tsx` · **Test:** `scripts/test-updater.mts`, `scripts/smoke-update-packaged.mjs`, `scripts/capture-update.cjs`

#### Scenario: Newer release exists
- **WHEN** the installed build finds a newer release
- **THEN** it downloads it in the background, as a differential download from the `.blockmap` where possible, else the whole file
- **AND** then it shows "Update ready: Sightline x.y.z. It installs when you restart." with **Restart now** (silent install, then start again) and **Later**

#### Scenario: User chooses Later
- **WHEN** the user chooses Later
- **THEN** the update installs when the app is next quit

### Requirement: Portable build
The app SHALL, in the portable build, only say that a newer version is available and offer **Open release page**, because a portable exe cannot replace itself.

**ID:** REQ-UPD-003 · **Source:** `src/shared/updateState.ts` · **Test:** `scripts/test-updater.mts`, `scripts/smoke-update-packaged.mjs`

#### Scenario: Newer release exists for the portable build
- **WHEN** the portable build finds a newer release
- **THEN** it says a newer version is available and offers **Open release page**
- **AND** nothing is downloaded or installed

#### Scenario: Build is recognised
- **WHEN** the app decides whether it is the portable build
- **THEN** it recognises it by the `PORTABLE_EXECUTABLE_FILE` environment variable

### Requirement: Quiet failures
The app SHALL never show a dialog or notice for a failed check (offline, rate-limited, empty release, bad download); it SHALL log the reason to `updater.log` in the user-data folder (kept to about 200 KB).

**ID:** REQ-UPD-004 · **Source:** `src/main/updater.ts` · **Test:** `scripts/test-updater.mts`

#### Scenario: Update check fails
- **WHEN** a check fails because the user is offline, rate-limited, the release is empty or the download is bad
- **THEN** no dialog or notice is shown
- **AND** the reason is logged to `updater.log` in the user-data folder, kept to about 200 KB

### Requirement: Dismissal
The app SHALL let the user dismiss the notice (Later, Dismiss or Esc); it comes back on the next launch.

**ID:** REQ-UPD-005 · **Source:** `src/renderer/src/components/UpdatePrompt.tsx` · **Test:** `scripts/capture-update.cjs`

#### Scenario: User dismisses the notice
- **WHEN** the user chooses Later or Dismiss, or presses Esc
- **THEN** the notice closes
- **AND** it comes back on the next launch

### Requirement: Trusting feed data
The app SHALL use only plain semantic version numbers from the feed in messages and links, open only this project's own release pages (`https://github.com/hudake4/Sightline/releases/…`), and build the page address in the main process, never the window.

**ID:** REQ-UPD-006 · **Source:** `src/shared/updateState.ts` (`safeVersion`, `isReleasePage`) · **Test:** `src/shared/updateState.test.ts`

#### Scenario: Feed supplies a version or link
- **WHEN** the feed supplies a version number or release link
- **THEN** only plain semantic version numbers are used in messages and links
- **AND** only this project's own release pages (`https://github.com/hudake4/Sightline/releases/…`) are opened
- **AND** the page address is built in the main process, never the window

### Requirement: State handling
The app SHALL NOT let a late "checking" or "current" state hide a ready or portable notice.

**ID:** REQ-UPD-007 · **Source:** `src/shared/updateState.ts` (`nextState`) · **Test:** `src/shared/updateState.test.ts`

#### Scenario: Late state arrives
- **WHEN** a late "checking" or "current" state arrives after a ready or portable notice
- **THEN** the notice stays visible

### Requirement: Packaging
The app SHALL build Windows x64 only: a per-user NSIS installer `Sightline-Setup-<version>.exe` (installation folder selectable) and a `Sightline-Portable-<version>.exe`, with the native DuckDB binaries unpacked from the asar.

**ID:** REQ-UPD-008 · **Source:** `package.json` (`build`) · **Test:** `scripts/smoke-packaged.mjs`

#### Scenario: Maintainer runs `npm run dist`
- **WHEN** `npm run dist` runs
- **THEN** it builds Windows x64 only: a per-user NSIS installer `Sightline-Setup-<version>.exe` (installation folder selectable) and a `Sightline-Portable-<version>.exe`
- **AND** the native DuckDB binaries are unpacked from the asar
- **AND** the file names must not be renamed

#### Scenario: Signing
- **WHEN** `CSC_LINK` and `CSC_KEY_PASSWORD` are set
- **THEN** the build is signed
- **AND** otherwise signing is skipped

### Requirement: Release automation
The app SHALL be released through release-please: conventional commits to `main` open or update a Release PR; merging it tags the release and builds both exes; the workflow uploads the installer, its blockmap and the portable exe, then `latest.yml` last in a second call and checks that it names this version's installer.

**ID:** REQ-UPD-009 · **Source:** `.github/workflows/windows-release.yml`, `release-please-config.json` · **Test:** CI

#### Scenario: Conventional commits reach main
- **WHEN** conventional commits reach `main`
- **THEN** a Release PR is opened or updated

#### Scenario: Release PR is merged
- **WHEN** the Release PR is merged
- **THEN** the release is tagged and both exes are built
- **AND** the workflow uploads the installer, its blockmap and the portable exe, then `latest.yml` last in a second call
- **AND** it checks that `latest.yml` names this version's installer

### Requirement: Quality gates
The app SHALL run typecheck and build, the full test suite, lint, a production-dependency audit (fail on high or critical), dependency review and a conventional-commit check of the PR title and every non-merge commit on every pull request, plus CodeQL.

**ID:** REQ-UPD-010 · **Source:** `.github/workflows/checks.yml`, `.github/workflows/codeql.yml` · **Test:** CI

#### Scenario: Pull request is opened
- **WHEN** a pull request is opened or updated
- **THEN** typecheck and build, the full test suite, lint, a production-dependency audit (fail on high or critical), dependency review and a conventional-commit check of the PR title and every non-merge commit run
- **AND** CodeQL runs too

### Requirement: Known limitation: unsigned builds
The app SHALL verify an update by the SHA-512 from `latest.yml` only, because the builds are not code signed: the update's signature is not checked and Windows SmartScreen may warn. The portable exe registers no file associations and cannot update itself.

**ID:** REQ-UPD-011 · **Status:** Limitation · **Source:** `README.md` (Auto-update); issue #61

#### Scenario: User installs or updates
- **WHEN** the user installs or updates the app
- **THEN** Windows SmartScreen may warn, because the builds are not code signed
- **AND** the update's signature is not checked, but the SHA-512 from `latest.yml` still is

#### Scenario: User runs the portable exe
- **WHEN** the user runs the portable exe
- **THEN** it registers no file associations and cannot update itself

### Requirement: Not yet verified on a real release
The following SHALL be checked by hand on a real published release, because they are written down but not yet verified: whether Restart now (and install after Later + quit) shows a SmartScreen warning or UAC prompt; that the differential download fetches only changed blocks; that an unsaved session comes back after Restart now.

**ID:** REQ-UPD-012 · **Status:** Not yet verified · **Source:** `README.md` (Testing an update by hand, steps 7–9)

#### Scenario: Maintainer tests a real release by hand
- **WHEN** a maintainer follows the README's steps 7–9 on a real published release
- **THEN** it is checked whether Restart now (and install after Later + quit) shows a SmartScreen warning or UAC prompt
- **AND** whether the differential download fetches only changed blocks
- **AND** whether an unsaved session comes back after Restart now
