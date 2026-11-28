@echo off
rem Inicia o SciAdv (banco, API e web) e abre o navegador. Basta dar dois cliques.
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\iniciar.ps1"
if errorlevel 1 pause
