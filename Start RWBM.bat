@echo off
title Recondo Wars Backend Manager
cd /d "%~dp0"

if not exist node_modules (
  echo Installing dependencies...
  call npm install || goto :error
)

call npm run dev
if errorlevel 1 goto :error
exit /b 0

:error
echo.
echo Something went wrong. See the messages above.
pause
