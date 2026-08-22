@echo off
setlocal
cd /d "%~dp0"
set "RELEASE_DIR=%~dp0release\ArcherPlan-0.19.1-win-x64"
if exist "%RELEASE_DIR%\ArcherPlan.Desktop.exe" (
  start "ArcherPlan" "%RELEASE_DIR%\ArcherPlan.Desktop.exe"
) else if exist "%~dp0ArcherPlan.Desktop.exe" (
  start "ArcherPlan" "%~dp0ArcherPlan.Desktop.exe"
) else if exist "%~dp0dist\ArcherPlan.Desktop.exe" (
  start "ArcherPlan" "%~dp0dist\ArcherPlan.Desktop.exe"
) else (
  powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0launch.ps1"
)
