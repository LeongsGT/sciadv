# Registra ou remove o SciAdv para subir automaticamente no boot do Windows sem usuário logado (backlog 479).
# Uso (como Administrador):
#   powershell -ExecutionPolicy Bypass -File apps\desktop\servico-windows.ps1 -Acao instalar -PastaDados "C:\ProgramData\SciAdv"
#   powershell -ExecutionPolicy Bypass -File apps\desktop\servico-windows.ps1 -Acao remover

param(
  [Parameter(Mandatory = $true)]
  [ValidateSet('instalar', 'remover')]
  [string]$Acao,

  [string]$PastaDados = 'C:\ProgramData\SciAdv',
  [string]$NomeTarefa = 'SciAdvServidor'
)

$ErrorActionPreference = 'Stop'

if ($Acao -eq 'remover') {
  if (Get-ScheduledTask -TaskName $NomeTarefa -ErrorAction SilentlyContinue) {
    Stop-ScheduledTask -TaskName $NomeTarefa -ErrorAction SilentlyContinue
    Unregister-ScheduledTask -TaskName $NomeTarefa -Confirm:$false
    Write-Output "Serviço '$NomeTarefa' removido com sucesso."
  } else {
    Write-Output "Serviço '$NomeTarefa' não estava instalado."
  }
  exit 0
}

if (-not (Test-Path $PastaDados)) {
  New-Item -ItemType Directory -Path $PastaDados -Force | Out-Null
}

$raiz = Resolve-Path (Join-Path $PSScriptRoot '..\..')
$node = (Get-Command node -ErrorAction Stop).Source
$apiMain = Join-Path $raiz 'apps\api\dist\main.js'
if (-not (Test-Path $apiMain)) {
  throw "Build da API não encontrado em $apiMain. Rode 'pnpm --filter @sciadv/api exec nest build' antes."
}

$acaoTarefa = New-ScheduledTaskAction -Execute $node -Argument "`"$apiMain`"" -WorkingDirectory $raiz
$gatilho = New-ScheduledTaskTrigger -AtStartup
$principal = New-ScheduledTaskPrincipal -UserId 'SYSTEM' -LogonType ServiceAccount -RunLevel Highest
$config = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -RestartCount 3 -RestartInterval (New-TimeSpan -Minutes 1)

Register-ScheduledTask -TaskName $NomeTarefa -Action $acaoTarefa -Trigger $gatilho -Principal $principal -Settings $config -Force | Out-Null
Write-Output "Serviço '$NomeTarefa' registrado para iniciar no boot do Windows (pasta de dados: $PastaDados)."
