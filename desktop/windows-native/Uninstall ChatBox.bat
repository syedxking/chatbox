@echo off
setlocal
title ChatBox uninstaller

echo.
echo   Removing ChatBox shortcuts and files...
del "%USERPROFILE%\Desktop\ChatBox.lnk" >nul 2>nul
del "%APPDATA%\Microsoft\Windows\Start Menu\Programs\ChatBox.lnk" >nul 2>nul
rmdir /S /Q "%LOCALAPPDATA%\ChatBoxApp" >nul 2>nul
rmdir /S /Q "%LOCALAPPDATA%\ChatBox" >nul 2>nul

echo   ChatBox has been removed. Your ChatBox account and messages are online and
echo   are not deleted; sign in again at https://saschatbox.web.app
echo.
pause
endlocal
