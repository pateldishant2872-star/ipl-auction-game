@echo off
cd /d "%~dp0"
where node >nul 2>nul
if errorlevel 1 (
  echo Node.js 18 or newer is required. Install it from https://nodejs.org/ and run this file again.
  pause
  exit /b 1
)
if not exist "node_modules\express" (
  echo Installing game server packages. This is only needed the first time...
  call npm install
  if errorlevel 1 (
    echo Package installation failed. Check your internet connection and try again.
    pause
    exit /b 1
  )
)
start "" cmd /c "timeout /t 3 /nobreak ^>nul ^& start http://localhost:3000"
call npm start
pause
