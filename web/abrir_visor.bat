@echo off
rem Abre el visor web de Villa Albali en el navegador (copia el modelo exportado desde Blender y arranca el servidor local)
cd /d "%~dp0"
if not exist node_modules call npm install
call npm run dev -- --open
