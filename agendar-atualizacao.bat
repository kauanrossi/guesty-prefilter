@echo off
REM Duplo clique: agenda a atualizacao automatica (git pull a cada 5 minutos).
REM Para remover o agendamento: agendar-atualizacao.bat remover
if /i "%~1"=="remover" (
    powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0atualizar.ps1" -Remover
) else (
    powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0atualizar.ps1" -Instalar -Minutos 5
)
pause
