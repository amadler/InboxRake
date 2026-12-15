@echo off
setlocal
pushd "%~dp0"
if errorlevel 1 (
  echo Nie mozna otworzyc katalogu instalatora.
  goto failed_without_directory
)
node --version
if errorlevel 1 goto node_missing
node -e "if (Number(process.versions.node.split('.')[0]) < 20) process.exit(1)"
if errorlevel 1 goto node_too_old
if not exist "node_modules\@google\clasp\build\src\index.js" (
  call npm --version
  if errorlevel 1 goto npm_missing
  call npm ci --ignore-scripts --no-audit --no-fund
  if errorlevel 1 goto failed
)
node deploy.cjs
if errorlevel 1 goto failed
popd
pause
exit /b 0
:node_missing
echo Polecenie node nie dziala w tym oknie CMD. Otworz katalog w terminalu, w ktorym dziala node --version.
goto failed
:node_too_old
echo Wymagany Node.js 20 lub nowszy. Wykryta wersja jest podana wyzej.
goto failed
:npm_missing
echo Polecenie npm nie dziala w tym oknie CMD.
:failed
popd
:failed_without_directory
pause
exit /b 1
