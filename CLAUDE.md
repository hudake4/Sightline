# Sightline – agent notes

## Toolchain (read first)
The machine's system Node is too old and `git`/`gh` are not on PATH. A portable toolchain lives in
`.tools/` (`node` 22, `git`, `gh`) in the **main checkout** (`F:\Claude App Projects\Sightline\.tools`).
It is gitignored, so it is not present inside T3 Code worktrees (`t3-*/`), which are subfolders of the main checkout.

Before running `node`, `npm`, `git` or `gh` in any shell, activate it from the repo root:

```powershell
. .\env.ps1
```

`env.ps1` walks up parent folders to find `.tools`, so it works from the main checkout and from every worktree.
It also clears `ELECTRON_RUN_AS_NODE` (set by the harness), which would otherwise stop Electron launching.

## Worktrees
- Worktrees have no `node_modules`. Run `npm install` after activating the toolchain
  (or `npm ci`), unless the task does not need to build or test.
- Verify UI changes with `scripts/capture.cjs` screenshots, not preview tools.
- Do not use a bare `git stash`; the stash stack is shared across worktrees.

## UI changes need a media-refresh issue
The README's screenshots and how-to video (`docs/media/screenshots/*.png`, `docs/media/sightline-how-to.mp4`)
show the UI, so any change to how the UI looks or behaves makes them stale.

Every time you change the UI (layout, styling, theme, labels, controls, charts, dialogs, menus, new or removed
features), **open a follow-up GitHub issue** to replace the affected photos and videos. Do this as part of the
same task, once the UI change is committed or its PR is open; do not leave it for later.

- One issue per UI-changing PR or task. Do not edit `docs/media/` in the same PR; the issue tracks that work separately.
- Title: `Refresh README screenshots/video after <short description of the UI change>`.
- Body: link the PR or commit, say what changed visually, list the affected files in `docs/media/`
  (or "all" if unsure) and the new/changed UI to capture, and note that they are regenerated with
  `scripts/record-howto.cjs` and `scripts/encode-howto.mjs` (see the README's Tests and scripts section).
- Skip it only for changes with no visible effect (internal refactors, main-process-only code, tests, docs,
  build config). If you skip it on a UI-adjacent change, say why in your final reply.
- If an open media-refresh issue already covers the same screens, comment on it with the new change instead of opening a duplicate.
- Mention the issue number/link in your final reply.

## Every PR must touch the requirements
`docs/requirements/` is the written spec (format and ID rules in `docs/requirements/README.md`). Every PR must
change it in at least one of these ways, in the same PR as the code:

- add a new requirement (next unused ID in its area; never renumber or reuse IDs),
- modify an existing scenario (or the requirement it belongs to) so it matches the new behaviour, or
- add a new scenario to an existing requirement.

Also update the requirement's **Source** and **Test** line, and the counts table in `docs/requirements/README.md`
when you add or remove a requirement. A bug fix normally modifies or adds a scenario for the case that was wrong.

Exemption: a PR with no behaviour change (internal refactor, dependency bump, CI or build config, tests only, or
docs that are not the requirements) may skip this. Say "No requirements change: <reason>" in the PR description.
Do not use the exemption for anything a user or tester could observe.

CI enforces this (`Requirements change` job in `.github/workflows/checks.yml`): it fails unless the PR changes a
numbered file `docs/requirements/NN-*.md` (the folder's `README.md` alone does not count) or the PR description
has a line starting `No requirements change:` followed by a reason. Editing the description re-runs the check.
The job is skipped (so it passes) for the release-please Release PR (head branch `release-please--*`) and for
Dependabot, which never change behaviour.

## Stack
electron-vite, React 19, TypeScript, DuckDB (`@duckdb/node-api`, main process), ECharts, exceljs (not SheetJS `xlsx`: unfixed advisories).
