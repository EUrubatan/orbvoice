@echo off
cd /d "%~dp0"
echo ===================================================
echo     Iniciando Open Voice Shell (Groq LPU)
echo ===================================================
call .\node_modules\electron\dist\electron.exe .
pause
