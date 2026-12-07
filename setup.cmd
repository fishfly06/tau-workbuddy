@echo off
setlocal
cd /d "%~dp0"
set "WB_DIR=%LOCALAPPDATA%\TauWorkBuddy"
if not exist "%WB_DIR%\cli" mkdir "%WB_DIR%\cli"
call npm install --prefix "%WB_DIR%\cli" @tencent-ai/codebuddy-code@2.189.0
if errorlevel 1 goto failed
node configure.mjs
if errorlevel 1 goto failed
echo Setup complete. Run login.cmd, then restart Tau.
pause
exit /b 0
:failed
echo Setup failed. Check Node.js and npm, then try again.
pause
exit /b 1
