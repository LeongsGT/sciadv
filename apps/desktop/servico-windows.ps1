# Registra ou remove o SciAdv para subir automaticamente no boot do Windows sem usuário logado (backlog 479).
# Uso (como Administrador):
#   powershell -ExecutionPolicy Bypass -File apps\desktop\servico-windows.ps1 -Acao instalar -PastaDados "C:\ProgramData\SciAdv"
#   powershell -ExecutionPolicy Bypass -File apps\desktop\servico-windows.ps1 -Acao remover

param(
  [Parameter(Mandatory = $true)]
  [ValidateSet('instalar', 'remover')]
  [string]$Acao,

  [string]$PastaDados = 'C:\ProgramData\SciAdv',
  [string]$NomeTarefa = 'SciAdvServidor',

  # Caminho do SciAdv.exe, quando ele não estiver em um dos lugares de instalação conhecidos.
  [string]$Executavel = ''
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

# A tarefa precisa subir o SciAdv inteiro, e não só a API.
#
# Rodar apps\api\dist\main.js direto não serve: esse processo espera DATABASE_URL já apontando
# para um banco de pé, escuta só em 127.0.0.1 e não serve nenhuma tela. Quem abre o banco embutido,
# gera os segredos, liga a API e publica a interface para a rede do escritório é o próprio
# executável do SciAdv; com --oculto ele faz tudo isso sem abrir janela, que é o que um serviço
# precisa. Então a tarefa chama o executável instalado.
if ($Executavel) {
  $app = $Executavel
} else {
  $candidatos = @(
    (Join-Path $PSScriptRoot 'SciAdv.exe'),
    (Join-Path $env:LOCALAPPDATA 'Programs\SciAdv\SciAdv.exe'),
    (Join-Path ${env:ProgramFiles} 'SciAdv\SciAdv.exe')
  )
  $app = $candidatos | Where-Object { Test-Path $_ } | Select-Object -First 1
}
if (-not $app) {
  throw ("Não encontrei o SciAdv instalado. Instale o SciAdv neste computador e rode de novo, " +
         "ou indique o caminho: -Executavel 'C:\Caminho\SciAdv.exe'.")
}
$raiz = Split-Path $app -Parent

$acaoTarefa = New-ScheduledTaskAction -Execute $app -Argument '--oculto' -WorkingDirectory $raiz
$gatilho = New-ScheduledTaskTrigger -AtStartup
$principal = New-ScheduledTaskPrincipal -UserId 'SYSTEM' -LogonType ServiceAccount -RunLevel Highest
$config = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -RestartCount 3 -RestartInterval (New-TimeSpan -Minutes 1)

Register-ScheduledTask -TaskName $NomeTarefa -Action $acaoTarefa -Trigger $gatilho -Principal $principal -Settings $config -Force | Out-Null
Write-Output "Serviço '$NomeTarefa' registrado para iniciar no boot do Windows."
Write-Output "  SciAdv:        $app --oculto"
Write-Output "  Pasta de dados: $PastaDados"
Write-Output ""
Write-Output "Confira agora, sem reiniciar: Start-ScheduledTask -TaskName '$NomeTarefa' e depois abra"
Write-Output "http://localhost:47800 neste computador. Se a tela não abrir, veja os registros em"
Write-Output "$PastaDados\logs e chame o suporte antes de contar com o serviço." 
