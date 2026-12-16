# 17 · Updates, packaging and releases

Area prefix: `REQ-UPD`. Introduced by issue #52. `src/main/updater.ts`, `updateController.ts`, `src/shared/updateState.ts`.

## REQ-UPD-001 · One check per launch
The system shall check GitHub for a newer release once per launch, about 8 seconds after start, in a packaged Windows build only, and shall do nothing in development.
- **Acceptance:** nothing is asked or shown while it checks.
- **Source:** `src/shared/updateState.ts` (`updateMode`), `src/main/updater.ts` · **Test:** `scripts/test-updater.mts`, `src/shared/updateState.test.ts`

## REQ-UPD-002 · Installed build
The system shall, in the installed build, download a newer release in the background (a differential download from the `.blockmap` where possible, else the whole file) and then show "Update ready: Sightline x.y.z. It installs when you restart." with **Restart now** (silent install, then start again) and **Later**.
- **Acceptance:** choosing Later installs the update when the app is next quit.
- **Source:** `src/main/updateController.ts`, `src/renderer/src/components/UpdatePrompt.tsx` · **Test:** `scripts/test-updater.mts`, `scripts/smoke-update-packaged.mjs`, `scripts/capture-update.cjs`

## REQ-UPD-003 · Portable build
The system shall, in the portable build, only say that a newer version is available and offer **Open release page**, because a portable exe cannot replace itself.
- **Acceptance:** the portable build is recognised by the `PORTABLE_EXECUTABLE_FILE` environment variable; nothing is downloaded or installed.
- **Source:** `src/shared/updateState.ts` · **Test:** `scripts/test-updater.mts`, `scripts/smoke-update-packaged.mjs`

## REQ-UPD-004 · Quiet failures
The system shall never show a dialog or notice for a failed check (offline, rate-limited, empty release, bad download); it shall log the reason to `updater.log` in the user-data folder (kept to about 200 KB).
- **Source:** `src/main/updater.ts` · **Test:** `scripts/test-updater.mts`

## REQ-UPD-005 · Dismissal
The system shall let the user dismiss the notice (Later, Dismiss or Esc); it comes back on the next launch.
- **Source:** `src/renderer/src/components/UpdatePrompt.tsx` · **Test:** `scripts/capture-update.cjs`

## REQ-UPD-006 · Trusting feed data
The system shall use only plain semantic version numbers from the feed in messages and links, open only this project's own release pages (`https://github.com/hudake4/Sightline/releases/…`), and build the page address in the main process, never the window.
- **Source:** `src/shared/updateState.ts` (`safeVersion`, `isReleasePage`) · **Test:** `src/shared/updateState.test.ts`

## REQ-UPD-007 · State handling
The system shall not let a late "checking" or "current" state hide a ready or portable notice.
- **Source:** `src/shared/updateState.ts` (`nextState`) · **Test:** `src/shared/updateState.test.ts`

## REQ-UPD-008 · Packaging
The system shall build Windows x64 only: a per-user NSIS installer `Sightline-Setup-<version>.exe` (installation folder selectable) and a `Sightline-Portable-<version>.exe`, with the native DuckDB binaries unpacked from the asar.
- **Acceptance:** the file names are produced by `npm run dist` and must not be renamed; signing happens when `CSC_LINK` and `CSC_KEY_PASSWORD` are set and is skipped otherwise.
- **Source:** `package.json` (`build`) · **Test:** `scripts/smoke-packaged.mjs`

## REQ-UPD-009 · Release automation
The system shall release through release-please: conventional commits to `main` open or update a Release PR; merging it tags the release and builds both exes; the workflow uploads the installer, its blockmap and the portable exe, then `latest.yml` last in a second call and checks that it names this version's installer.
- **Source:** `.github/workflows/windows-release.yml`, `release-please-config.json` · **Test:** CI

## REQ-UPD-010 · Quality gates
The system shall run typecheck and build, the full test suite, lint, a production-dependency audit (fail on high or critical), dependency review and a conventional-commit check of the PR title and every non-merge commit on every pull request, plus CodeQL.
- **Source:** `.github/workflows/checks.yml`, `.github/workflows/codeql.yml` · **Test:** CI

## REQ-UPD-011 · Known limitation: unsigned builds
The builds are not code signed, so the update's signature is not checked (the SHA-512 from `latest.yml` still is) and Windows SmartScreen may warn. The portable exe registers no file associations and cannot update itself.
- **Status:** Limitation · **Source:** `README.md` (Auto-update); issue #61

## REQ-UPD-012 · Not yet verified on a real release
The following are written down but have not been verified on a real published release and must be checked by hand: whether Restart now (and install after Later + quit) shows a SmartScreen warning or UAC prompt; that the differential download fetches only changed blocks; that an unsaved session comes back after Restart now.
- **Status:** Not yet verified · **Source:** `README.md` (Testing an update by hand, steps 7–9)
