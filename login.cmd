@echo off
setlocal
set "CODEBUDDY_INTERNET_ENVIRONMENT=internal"
set "WB_CLI=%LOCALAPPDATA%\TauWorkBuddy\cli\node_modules\@tencent-ai\codebuddy-code\bin\codebuddy"
if not exist "%WB_CLI%" (
  echo WorkBuddy CLI is not installed. Run setup.cmd first.
  pause
  exit /b 1
)
node "%WB_CLI%"
pause
