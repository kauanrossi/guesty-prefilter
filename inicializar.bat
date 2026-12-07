@echo off
chcp 65001 >nul
setlocal EnableExtensions
title Inicializador do Projeto

REM ============================================
REM  CONFIGURACOES
REM ============================================
set "NOME_PASTA=guesty-prefilter"
set "PORTA=3000"
REM O dominio fixo do ngrok fica no .env (NGROK_DOMAIN=...). Vazio = URL aleatoria
REM ATENCAO: o mesmo dominio nao pode estar ativo em dois PCs ao mesmo tempo.
set "NGROK_DOMAIN="
REM 1 = faz git pull antes de iniciar (pega a versao mais nova do GitHub)
set "ATUALIZAR_GIT=1"
REM ============================================

timeout /t 15 /nobreak >nul

REM --- Localiza a pasta do projeto (funciona em qualquer usuario) ---
set "PROJETO="
if exist "%~dp0package.json" set "PROJETO=%~dp0"
if not defined PROJETO if exist "%USERPROFILE%\Desktop\%NOME_PASTA%\package.json" set "PROJETO=%USERPROFILE%\Desktop\%NOME_PASTA%"
if not defined PROJETO if exist "%USERPROFILE%\OneDrive\Desktop\%NOME_PASTA%\package.json" set "PROJETO=%USERPROFILE%\OneDrive\Desktop\%NOME_PASTA%"
if not defined PROJETO (
    echo [ERRO] Pasta "%NOME_PASTA%" com package.json nao encontrada.
    pause
    exit /b 1
)
if "%PROJETO:~-1%"=="\" set "PROJETO=%PROJETO:~0,-1%"
echo Projeto: %PROJETO%

REM --- Confere se o npm existe ---
where npm >nul 2>&1
if errorlevel 1 (
    echo [ERRO] npm nao encontrado. Instale o Node.js.
    pause
    exit /b 1
)

REM --- Atualiza o codigo pelo GitHub (se for um repositorio git) ---
if "%ATUALIZAR_GIT%"=="1" if exist "%PROJETO%\.git" (
    where git >nul 2>&1
    if errorlevel 1 (
        echo [AVISO] git nao encontrado. Pulando atualizacao.
    ) else (
        echo Atualizando codigo ^(git pull^)...
        git -C "%PROJETO%" pull --ff-only
        if errorlevel 1 echo [AVISO] git pull falhou. Seguindo com a versao local.
    )
)

REM --- Confere o .env (ele NAO vem do GitHub) ---
if not exist "%PROJETO%\.env" (
    if exist "%PROJETO%\.env.example" copy "%PROJETO%\.env.example" "%PROJETO%\.env" >nul
    echo [ERRO] Arquivo .env nao existia. Foi criado a partir do .env.example.
    echo        Preencha MAKE_WEBHOOK_URL e GUESTY_WEBHOOK_SECRETS e rode de novo.
    start "" notepad "%PROJETO%\.env"
    pause
    exit /b 1
)

REM --- Le o dominio do ngrok do .env ---
for /f "usebackq tokens=1,* delims==" %%a in ("%PROJETO%\.env") do if /i "%%a"=="NGROK_DOMAIN" set "NGROK_DOMAIN=%%b"
if defined NGROK_DOMAIN echo Dominio ngrok: %NGROK_DOMAIN%

REM --- Instala/atualiza dependencias ---
echo Instalando dependencias ^(npm install^)...
pushd "%PROJETO%"
call npm install --no-audit --no-fund
popd

REM --- Certificado extra (antivirus com inspecao HTTPS, ex: Kaspersky) ---
for %%c in ("%PROJETO%\certs\*.cer" "%PROJETO%\certs\*.pem") do if exist "%%~c" set "NODE_EXTRA_CA_CERTS=%%~c"
if defined NODE_EXTRA_CA_CERTS echo Certificado extra: %NODE_EXTRA_CA_CERTS%

REM --- Localiza o ngrok.exe ---
set "NGROK_EXE="
if exist "%PROJETO%\ngrok.exe" set "NGROK_EXE=%PROJETO%\ngrok.exe"
if not defined NGROK_EXE if exist "%~dp0ngrok.exe" set "NGROK_EXE=%~dp0ngrok.exe"
if not defined NGROK_EXE for /f "delims=" %%i in ('where ngrok 2^>nul') do if not defined NGROK_EXE set "NGROK_EXE=%%i"
if not defined NGROK_EXE (
    echo [ERRO] ngrok.exe nao encontrado. Coloque o ngrok.exe na pasta do projeto.
    pause
    exit /b 1
)
echo ngrok: %NGROK_EXE%

REM --- Sobe o servidor ---
echo Iniciando npm run dev...
start "Dev Server" /min /D "%PROJETO%" cmd /k npm run dev

echo Aguardando a porta %PORTA%...
set /a TENTATIVAS=0
:espera
timeout /t 2 /nobreak >nul
netstat -ano | findstr ":%PORTA% " | findstr "LISTENING" >nul
if %errorlevel%==0 goto iniciar_ngrok
set /a TENTATIVAS+=1
if %TENTATIVAS% geq 90 (
    echo [AVISO] Servidor nao subiu em 3 minutos. Iniciando ngrok mesmo assim.
    goto iniciar_ngrok
)
goto espera

:iniciar_ngrok
echo Iniciando ngrok...
if defined NGROK_DOMAIN (
    start "ngrok" /D "%PROJETO%" cmd /k ""%NGROK_EXE%" http --url=%NGROK_DOMAIN% %PORTA%"
) else (
    start "ngrok" /D "%PROJETO%" cmd /k ""%NGROK_EXE%" http %PORTA%"
)

echo Tudo iniciado.
timeout /t 3 /nobreak >nul
exit
