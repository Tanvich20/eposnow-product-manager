@echo off
cd /d "%~dp0"
set "FILE=%~1"
if "%FILE%"=="" (
  for /f "usebackq delims=" %%F in (`powershell -NoProfile -Command "Add-Type -AssemblyName System.Windows.Forms; $d=New-Object System.Windows.Forms.OpenFileDialog; $d.Filter='Excel (*.xlsx)|*.xlsx'; if($d.ShowDialog() -eq 'OK'){$d.FileName}"`) do set "FILE=%%F"
)
if "%FILE%"=="" (
  echo No file chosen.
  pause
  exit /b
)
set /p DRY=Dry run - do not save? (Y/N, default Y): 
if /i "%DRY%"=="N" (
  call npm start -- "%FILE%"
) else (
  call npm start -- "%FILE%" --dry-run
)
pause
