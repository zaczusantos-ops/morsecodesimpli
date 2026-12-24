@echo off
chcp 65001 >nul
cd /d "%~dp0"
title Tally Live — OBS Bridge

where node >nul 2>nul
if errorlevel 1 (
  echo Node.js nao encontrado neste computador.
  echo Tentando instalar Node.js LTS automaticamente via winget...
  winget install --id OpenJS.NodeJS.LTS -e --accept-source-agreements --accept-package-agreements
  if errorlevel 1 (
    echo Instale manualmente em https://nodejs.org/ e abra este arquivo novamente.
    pause
    exit /b 1
  )
  echo Node.js instalado! Feche esta janela e abra INICIAR_WINDOWS.bat novamente.
  pause
  exit /b 0
)

if not exist "node_modules" (
  echo Instalando dependencias pela primeira vez...
  call npm install --no-audit --no-fund
  if errorlevel 1 (
    echo Falha ao instalar dependencias.
    pause
    exit /b 1
  )
)

node index.js
pause
