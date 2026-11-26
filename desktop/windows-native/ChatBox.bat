@echo off
setlocal
rem ChatBox for Windows — opens the app in its own window (no tabs, no address bar)
rem using Microsoft Edge or Google Chrome, both of which ship with Windows or are
rem already installed on most machines. The profile is kept in %LOCALAPPDATA%\ChatBox
rem so you stay signed in.

set "APP_URL=https://saschatbox.web.app/chat.html"
set "PROFILE=%LOCALAPPDATA%\ChatBox"
if not exist "%PROFILE%" mkdir "%PROFILE%" >nul 2>nul

set "BROWSER="
for %%B in (
  "%ProgramFiles(x86)%\Microsoft\Edge\Application\msedge.exe"
  "%ProgramFiles%\Microsoft\Edge\Application\msedge.exe"
  "%ProgramFiles%\Google\Chrome\Application\chrome.exe"
  "%ProgramFiles(x86)%\Google\Chrome\Application\chrome.exe"
  "%LOCALAPPDATA%\Google\Chrome\Application\chrome.exe"
  "%ProgramFiles%\BraveSoftware\Brave-Browser\Application\brave.exe"
) do (
  if not defined BROWSER if exist %%B set "BROWSER=%%~B"
)

if not defined BROWSER (
  echo ChatBox needs Microsoft Edge, Google Chrome or Brave to run.
  echo Opening the web app in your default browser instead.
  start "" "%APP_URL%"
  exit /b 0
)

start "" "%BROWSER%" --app="%APP_URL%" --user-data-dir="%PROFILE%" --no-first-run --no-default-browser-check --window-size=1280,820 --disable-features=Translate
endlocal
