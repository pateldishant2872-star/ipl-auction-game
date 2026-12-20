@echo off
setlocal
cd /d "%~dp0"

echo ================================================
echo          IPL AUCTION ARENA - START GAME
echo ================================================
echo.
where node >nul 2>nul
if errorlevel 1 (
  echo Node.js 18 or newer is required for the game server.
  echo Install Node.js from https://nodejs.org/ then run START_GAME.bat again.
  echo.
  pause
  exit /b 1
)

if not exist "node_modules\express" (
  echo First-time setup: installing game server packages...
  echo Please keep this window open until installation finishes.
  call npm install
  if errorlevel 1 (
    echo.
    echo Installation failed. Check your internet connection and try again.
    pause
    exit /b 1
  )
)

echo.
echo Game server starting...
echo Keep this window open while playing.
echo On this PC open: http://localhost:3000
echo For same-Wi-Fi devices, use this PC's IP address with :3000
start "IPL Auction Arena" cmd /c "timeout /t 3 /nobreak >nul & start http://localhost:3000"
call npm start

echo.
echo Game server stopped.
pause
endlocal
