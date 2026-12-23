@echo off
setlocal
set "PATH=%USERPROFILE%\bin;%USERPROFILE%\.headroom\bin;%PATH%"
set "PS7="
for %%P in (pwsh.exe) do set "PS7=%%~$PATH:P"
if not defined PS7 if exist "%ProgramFiles%\PowerShell\7\pwsh.exe" set "PS7=%ProgramFiles%\PowerShell\7\pwsh.exe"
if not defined PS7 for /f "delims=" %%P in ('powershell.exe -NoProfile -Command "Get-AppxPackage OpenAI.CodexPrimaryRuntime* | ForEach-Object { Join-Path $_.InstallLocation 'dependencies\native\powershell\pwsh.exe' }"') do if exist "%%P" set "PS7=%%P"
if not defined PS7 (
  echo PowerShell 7 not found. Install with winget install --id Microsoft.PowerShell -e
  pause
  exit /b 1
)
"%PS7%" -NoProfile -ExecutionPolicy Bypass -File "%~dp0install-telegram.ps1" %*
set "RESULT=%ERRORLEVEL%"
if "%~1"=="" pause
exit /b %RESULT%
