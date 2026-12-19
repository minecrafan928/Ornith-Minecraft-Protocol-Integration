@echo off
setlocal
cd /d "%~dp0"

where node >nul 2>nul
if errorlevel 1 (
  echo Node.js 18+ is required. Install it from https://nodejs.org and try again.
  pause
  exit /b 1
)

where ollama >nul 2>nul
if errorlevel 1 (
  echo Ollama is required. Install it from https://ollama.com and try again.
  pause
  exit /b 1
)

ollama list | findstr /i "ornith-1.5:9b" >nul 2>nul
if errorlevel 1 (
  echo Pulling ornith-1.5:9b...
  ollama pull ornith-1.5:9b
  if errorlevel 1 (
    pause
    exit /b 1
  )
)

ollama list | findstr /i "nomic-embed-text" >nul 2>nul
if errorlevel 1 (
  echo Pulling nomic-embed-text...
  ollama pull nomic-embed-text
  if errorlevel 1 (
    pause
    exit /b 1
  )
)

echo Checking docs\ for new or updated files...
node rag.mjs index
if errorlevel 1 (
  pause
  exit /b 1
)

node rag.mjs %*
pause
