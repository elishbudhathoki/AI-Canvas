@echo off
setlocal
set "ROOT=%~dp0"
if not exist "%ROOT%.venv\Scripts\python.exe" (
  echo AI Canvas is not installed yet. Run install.ps1 first:
  echo   powershell -ExecutionPolicy Bypass -File install.ps1
  pause
  exit /b 1
)
echo Starting AI Canvas at http://127.0.0.1:4173/  -  press Ctrl+C in this window to stop.
"%ROOT%.venv\Scripts\python.exe" "%ROOT%start.py" %*
pause
