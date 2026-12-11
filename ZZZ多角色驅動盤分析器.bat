@echo off
chcp 65001 >nul
cd /d "%~dp0"
set "PYTHONUTF8=1"

set "PY_EXE=%~dp0.venv\Scripts\python.exe"
if not exist "%PY_EXE%" set "PY_EXE=python"

echo 正在啟動 ZZZ多角色驅動盤分析器 本機靜態預覽 (http://127.0.0.1:8767)...
start "" cmd /c "timeout /t 2 /nobreak >nul & start "" http://127.0.0.1:8767/"
"%PY_EXE%" -m http.server 8767 --bind 127.0.0.1 --directory .
pause
