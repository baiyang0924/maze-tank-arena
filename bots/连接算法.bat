@echo off
setlocal
chcp 65001 >nul
set "PYTHONUTF8=1"
if exist "%~dp0..\runtime\python\python.exe" (
  "%~dp0..\runtime\python\python.exe" "%~dp0connect_bot.py"
) else (
  python "%~dp0connect_bot.py"
)
pause
