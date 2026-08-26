@echo off
setlocal
cd /d "%~dp0"
set "RELEASE_EXE=%~dp0release\ArcherPlan-0.19.13-win-x64.exe"
if exist "%RELEASE_EXE%" (
  start "ArcherPlan" "%RELEASE_EXE%"
) else if exist "%~dp0ArcherPlan.Desktop.exe" (
  start "ArcherPlan" "%~dp0ArcherPlan.Desktop.exe"
) else if exist "%~dp0dist\ArcherPlan.Desktop.exe" (
  start "ArcherPlan" "%~dp0dist\ArcherPlan.Desktop.exe"
) else (
  powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0launch.ps1"
)
