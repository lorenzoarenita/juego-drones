@echo off
chcp 65001 >nul
cd /d "%~dp0"
where node >nul 2>nul
if errorlevel 1 (
  echo Falta Node.js 22.13 o superior. Instalalo desde https://nodejs.org y vuelve a abrir este archivo.
  pause
  exit /b 1
)
if not exist node_modules call npm install
if not exist dist\index.html call npm run build
start "" /b cmd /c "timeout /t 3 /nobreak >nul & start http://127.0.0.1:4780"
echo Fosforo y Sal en http://127.0.0.1:4780. Cierra esta ventana para apagarlo.
call npm start
pause
