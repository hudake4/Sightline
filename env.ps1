# Dot-source this (. .\env.ps1) to use Sightline's portable Node, Git and GitHub CLI in the current shell.
# .tools/ is gitignored and lives only in the main checkout. T3 Code worktrees (t3-*/) sit inside that
# checkout, so walk up from this script until a .tools folder is found.
$sightlineTools = $null
$dir = $PSScriptRoot
while ($dir) {
  if (Test-Path (Join-Path $dir '.tools\node')) { $sightlineTools = Join-Path $dir '.tools'; break }
  $dir = Split-Path $dir -Parent
}
if (-not $sightlineTools) { Write-Warning 'Sightline .tools not found in this folder or any parent.'; return }
$env:Path = "$sightlineTools\node;$sightlineTools\git\cmd;$sightlineTools\gh\bin;$env:Path"
# The harness sets this; it makes Electron behave as plain Node.
Remove-Item Env:\ELECTRON_RUN_AS_NODE -ErrorAction SilentlyContinue
node --version
