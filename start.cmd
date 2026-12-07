@echo off
cd /d "%~dp0"
node bridge-cli.mjs
if errorlevel 1 pause
