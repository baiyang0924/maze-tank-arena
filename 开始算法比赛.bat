@echo off
setlocal
chcp 65001 >nul
pushd "%~dp0"
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\windows.ps1" -Action tournament
set "arenaResult=%errorlevel%"
popd
if not "%arenaResult%"=="0" if not "%ARENA_NO_OPEN%"=="1" pause
exit /b %arenaResult%
