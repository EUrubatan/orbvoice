@echo off
title Open Voice Shell - Rust Dev Mode
cd /d "%~dp0"

echo ========================================================
echo   Iniciando Open Voice Shell em Modo Dev
echo ========================================================
call npm run tauri:dev
pause
