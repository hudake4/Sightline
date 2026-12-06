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

## Stack
electron-vite, React 19, TypeScript, DuckDB (`@duckdb/node-api`, main process), ECharts, exceljs (not SheetJS `xlsx`: unfixed advisories).
