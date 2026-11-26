@echo off
setlocal EnableExtensions
title ChatBox installer

set "SRC=%~dp0"
set "DEST=%LOCALAPPDATA%\ChatBoxApp"
set "ICON=%DEST%\chatbox.ico"

echo.
echo   ChatBox installer
echo   -----------------
echo   Installing to: %DEST%
echo.

if not exist "%DEST%" mkdir "%DEST%" >nul 2>nul
copy /Y "%SRC%ChatBox.bat" "%DEST%\" >nul
copy /Y "%SRC%ChatBox.vbs" "%DEST%\" >nul
copy /Y "%SRC%chatbox.ico" "%DEST%\" >nul
copy /Y "%SRC%README.txt" "%DEST%\" >nul

rem Shortcuts are created with PowerShell so the icon and target are set properly.
powershell -NoProfile -ExecutionPolicy Bypass -Command ^
  "$ws = New-Object -ComObject WScript.Shell;" ^
  "$target = Join-Path $env:LOCALAPPDATA 'ChatBoxApp\ChatBox.vbs';" ^
  "$icon = Join-Path $env:LOCALAPPDATA 'ChatBoxApp\chatbox.ico';" ^
  "$desktop = [Environment]::GetFolderPath('Desktop');" ^
  "$startMenu = Join-Path $env:APPDATA 'Microsoft\Windows\Start Menu\Programs';" ^
  "foreach ($dir in @($desktop, $startMenu)) {" ^
  "  $lnk = $ws.CreateShortcut((Join-Path $dir 'ChatBox.lnk'));" ^
  "  $lnk.TargetPath = $target;" ^
  "  $lnk.IconLocation = $icon;" ^
  "  $lnk.WorkingDirectory = Split-Path $target;" ^
  "  $lnk.Description = 'ChatBox - private messaging for friends and groups';" ^
  "  $lnk.Save();" ^
  "}"

if errorlevel 1 (
  echo.
  echo   Could not create the shortcuts automatically.
  echo   You can still start ChatBox from: %DEST%\ChatBox.vbs
  pause
  exit /b 1
)

echo   Done. ChatBox is on your Desktop and in the Start Menu.
echo.
choice /C YN /N /M "Start ChatBox now? [Y/N] "
if errorlevel 2 goto :end
start "" "%DEST%\ChatBox.vbs"

:end
endlocal
