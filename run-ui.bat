@echo off
cd /d "%~dp0"
if not exist node_modules (
  echo Installing dependencies...
  call npm install
  call npx playwright install chromium
)
if not exist .env (
  copy .env.example .env >nul
  echo Created .env - open it, fill in EPOS_EMAIL and EPOS_PASSWORD, then run this again.
  notepad .env
  pause
  exit /b
)
call npm run ui
pause
