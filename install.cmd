@echo off
where node >nul 2>nul || (echo Node.js was not found on PATH. Install it from nodejs.org and run this again. & pause & exit /b 1)
node "%~dp0installer\install.js" %*
pause
