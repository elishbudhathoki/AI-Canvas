<#
.SYNOPSIS
  One-step installer for AI Canvas on Windows.

.DESCRIPTION
  Finds Python 3.11-3.13, runs setup.py (creates .venv and installs dependencies),
  and creates "Start AI Canvas.cmd" if it is missing. Downloads nothing itself
  except what setup.py's pip step installs. Needs no admin rights.

  Run from the repo folder:
    powershell -ExecutionPolicy Bypass -File install.ps1
    powershell -ExecutionPolicy Bypass -File install.ps1 -Maps      # also learned map processors (large)
    powershell -ExecutionPolicy Bypass -File install.ps1 -Check     # dry run: only report what would happen
#>
[CmdletBinding()]
param(
  [switch]$Maps,
  [switch]$Check
)

$ErrorActionPreference = 'Stop'
$Root = Split-Path -Parent $MyInvocation.MyCommand.Path
Set-Location $Root

function Test-PythonCommand {
  # Returns the full command (as an array) if it runs and is 3.11-3.13, else $null.
  param([string[]]$Command)
  try {
    $exe = $Command[0]
    $rest = @()
    if ($Command.Length -gt 1) { $rest = $Command[1..($Command.Length - 1)] }
    if (-not (Get-Command $exe -ErrorAction SilentlyContinue)) { return $null }
    $out = & $exe @rest -c "import sys; print('%d.%d' % sys.version_info[:2])" 2>$null
    if ($LASTEXITCODE -ne 0 -or -not $out) { return $null }
    $parts = ($out | Select-Object -First 1).Trim().Split('.')
    $major = [int]$parts[0]; $minor = [int]$parts[1]
    if ($major -eq 3 -and $minor -ge 11 -and $minor -le 13) { return ,$Command }
  } catch { }
  return $null
}

function Find-Python {
  $candidates = @(
    @('py', '-3.12'), @('py', '-3.13'), @('py', '-3.11'), @('py', '-3'),
    @('python3'), @('python')
  )
  foreach ($candidate in $candidates) {
    $found = Test-PythonCommand -Command $candidate
    if ($found) { return $found }
  }
  return $null
}

Write-Host "AI Canvas installer" -ForegroundColor White
$python = Find-Python
if (-not $python) {
  Write-Host ""
  Write-Host "Python 3.11, 3.12 or 3.13 was not found." -ForegroundColor Red
  Write-Host "Install Python 3.12 from https://www.python.org/downloads/ (tick 'Add python.exe to PATH'),"
  Write-Host "then run this installer again."
  exit 1
}
Write-Host ("Using Python: " + ($python -join ' '))

$startCmd = Join-Path $Root 'Start AI Canvas.cmd'
$setupArgs = @('setup.py')
if ($Maps) { $setupArgs += '--maps' }

if ($Check) {
  Write-Host ""
  Write-Host "Check only - nothing was changed. Would run:"
  Write-Host ("  " + ($python -join ' ') + " " + ($setupArgs -join ' '))
  if (Test-Path $startCmd) { Write-Host "  'Start AI Canvas.cmd' already exists." } else { Write-Host "  create 'Start AI Canvas.cmd'" }
  exit 0
}

$exe = $python[0]
$rest = @()
if ($python.Length -gt 1) { $rest = $python[1..($python.Length - 1)] }
& $exe @rest @setupArgs
if ($LASTEXITCODE -ne 0) {
  Write-Host "Setup failed (exit code $LASTEXITCODE). Fix the error above and run the installer again." -ForegroundColor Red
  exit $LASTEXITCODE
}

if (-not (Test-Path $startCmd)) {
  $lines = @(
    '@echo off',
    'setlocal',
    'set "ROOT=%~dp0"',
    'if not exist "%ROOT%.venv\Scripts\python.exe" (',
    '  echo AI Canvas is not installed yet. Run install.ps1 first.',
    '  pause',
    '  exit /b 1',
    ')',
    '"%ROOT%.venv\Scripts\python.exe" "%ROOT%start.py" %*'
  )
  Set-Content -Path $startCmd -Value $lines -Encoding ASCII
  Write-Host "Created 'Start AI Canvas.cmd'."
}

Write-Host ""
Write-Host "Done. Double-click 'Start AI Canvas.cmd' (or run it) to launch AI Canvas." -ForegroundColor Green
