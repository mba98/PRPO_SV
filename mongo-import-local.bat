@echo off
REM Import the exported cloud MongoDB data into the local MongoDB on this server.
REM Put the *.ndjson.gz export file in the mongo-export folder, then double-click this file.
REM Extra options are passed through, e.g.:  mongo-import-local.bat --drop
setlocal
cd /d "%~dp0"

where node >/dev/null 2>nul
if errorlevel 1 (
  echo Node.js was not found. Install Node.js 20 LTS and try again.
  pause
  exit /b 1
)

if not exist "node_modules\mongoose" (
  echo Dependencies are missing. Run "npm install" in this folder first.
  pause
  exit /b 1
)

node scripts\mongo-transfer\import-local.js %*
set "EXITCODE=%ERRORLEVEL%"
echo.
if "%EXITCODE%"=="0" (
  echo === Import finished successfully ===
) else (
  echo === Import FAILED - read the messages above ===
)
pause
exit /b %EXITCODE%
