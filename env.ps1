# Dot-source this (. .\env.ps1) to use Sightline's portable Node, Git and GitHub CLI in the current shell.
$env:Path = "$PSScriptRoot\.tools\node;$PSScriptRoot\.tools\git\cmd;$PSScriptRoot\.tools\gh\bin;$env:Path"
node --version