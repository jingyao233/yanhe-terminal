@echo off
chcp 65001 >nul
cd /d "%~dp0"
set ELECTRON_MIRROR=https://npmmirror.com/mirrors/electron/

if not exist "dist\index.html" goto build_first
if not exist "dist-electron\main.js" goto build_first
goto launch_fast

:build_first
echo [INFO] First launch or missing build cache, building bundle...
call npm run build
if errorlevel 1 goto fail

:launch_fast
if exist "node_modules\.bin\electron.cmd" (
    call "node_modules\.bin\electron.cmd" .
) else (
    call npm run electron:fast
)
if errorlevel 1 goto fail
exit /b 0

:fail
echo.
echo [ERROR] Failed to launch Yanhe Study Studio.
pause
