# Atualiza o projeto pelo GitHub (git pull) e, se as dependencias mudarem, roda npm install.
# O servidor roda com "node --watch", entao ele reinicia sozinho quando o codigo muda.
#
# Uso:
#   .\atualizar.ps1              -> verifica e atualiza agora
#   .\atualizar.ps1 -Instalar    -> agenda para rodar a cada N minutos (sem precisar de admin)
#   .\atualizar.ps1 -Remover     -> remove o agendamento
param(
    [switch]$Instalar,
    [switch]$Remover,
    [int]$Minutos = 5
)

$ErrorActionPreference = 'Stop'
$Projeto = $PSScriptRoot
$NomeTarefa = 'guesty-prefilter - atualizar'
$Log = Join-Path $Projeto 'atualizar.log'

function Write-Log([string]$msg) {
    $linha = '{0:yyyy-MM-dd HH:mm:ss}  {1}' -f (Get-Date), $msg
    Add-Content -Path $Log -Value $linha -Encoding utf8
    Write-Host $linha
}

if ($Remover) {
    Unregister-ScheduledTask -TaskName $NomeTarefa -Confirm:$false -ErrorAction SilentlyContinue
    Write-Host "Agendamento '$NomeTarefa' removido."
    return
}

if ($Instalar) {
    $git = (Get-Command git -ErrorAction SilentlyContinue).Source
    if (-not $git) { throw 'git nao encontrado. Instale o Git for Windows (git-scm.com) e rode de novo.' }

    $ps = (Get-Command powershell.exe).Source
    $argsPs = "-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File `"$PSCommandPath`""
    # conhost --headless roda sem abrir janela nenhuma
    $acao = New-ScheduledTaskAction -Execute 'conhost.exe' -Argument "--headless `"$ps`" $argsPs" -WorkingDirectory $Projeto
    $gatilho = New-ScheduledTaskTrigger -Once -At (Get-Date).AddMinutes(1) -RepetitionInterval (New-TimeSpan -Minutes $Minutos)
    $config = New-ScheduledTaskSettingsSet -StartWhenAvailable -MultipleInstances IgnoreNew `
        -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -ExecutionTimeLimit (New-TimeSpan -Minutes 10)
    Register-ScheduledTask -TaskName $NomeTarefa -Action $acao -Trigger $gatilho -Settings $config `
        -Description 'git pull do guesty-prefilter + npm install quando as dependencias mudam' -Force | Out-Null
    Write-Host "Agendado: '$NomeTarefa' a cada $Minutos minutos."
    Write-Host "Log: $Log"
    return
}

# ---------- Atualizacao ----------
# git e npm escrevem avisos no stderr; aqui o que vale e o codigo de saida
$ErrorActionPreference = 'Continue'
Set-Location $Projeto

# Mantem o log pequeno
if ((Test-Path $Log) -and (Get-Item $Log).Length -gt 200KB) {
    Get-Content $Log -Tail 500 | Set-Content $Log -Encoding utf8
}

try {
    git fetch --quiet origin 2>&1 | Out-Null
    if ($LASTEXITCODE -ne 0) { Write-Log '[ERRO] git fetch falhou (sem internet?)'; exit 1 }

    $local = (git rev-parse HEAD).Trim()
    $remoto = (git rev-parse '@{u}').Trim()
    if ($local -eq $remoto) { exit 0 }   # nada novo: sai em silencio

    $mudados = git diff --name-only $local $remoto
    $saida = git pull --ff-only --quiet 2>&1
    if ($LASTEXITCODE -ne 0) {
        Write-Log "[ERRO] git pull falhou (alguem mexeu nos arquivos deste PC?): $saida"
        exit 1
    }
    Write-Log ("Atualizado {0} -> {1}" -f $local.Substring(0,7), $remoto.Substring(0,7))

    if ($mudados -match '^package(-lock)?\.json$') {
        Write-Log 'Dependencias mudaram: rodando npm install...'
        $npm = npm install --no-audit --no-fund 2>&1
        if ($LASTEXITCODE -ne 0) { Write-Log "[ERRO] npm install falhou: $($npm | Select-Object -Last 5)" }
        else { Write-Log 'npm install ok.' }
    }
}
catch {
    Write-Log "[ERRO] $($_.Exception.Message)"
    exit 1
}
