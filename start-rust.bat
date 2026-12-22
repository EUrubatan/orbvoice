@echo off
title OrbVoice
cd /d "%~dp0"
taskkill /f /im orbvoice.exe >nul 2>&1
timeout /t 1 /nobreak >nul
start "" "%~dp0orbvoice.exe"
exit /b 0
