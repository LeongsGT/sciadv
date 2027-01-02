# Registra ou remove o SciAdv como serviço: sobe no boot do Windows, sem ninguém logado (backlog 479).
#
# Uso (PowerShell como Administrador):
#   powershell -ExecutionPolicy Bypass -File servico-windows.ps1 -Acao instalar -PastaDados "C:\ProgramData\SciAdv"
#   powershell -ExecutionPolicy Bypass -File servico-windows.ps1 -Acao remover
#
# "instalar" serve também para ATUALIZAR o serviço depois de instalar uma versão nova do SciAdv.
#
# Como o serviço fica, e por quê:
#
# - Conta. Roda como LOCAL SERVICE, a conta do Windows com menos poder, e não como SYSTEM, que
#   manda no computador inteiro. O SciAdv atende a rede: se alguém explorasse uma falha dele, ganharia
#   o poder da conta em que ele roda.
# - Programa. Roda de uma cópia em Arquivos de Programas, que só administrador altera. O SciAdv comum
#   fica na pasta do usuário, onde qualquer programa pode trocar o SciAdv.exe; um serviço que subisse
#   dali entregaria a conta do serviço a quem trocasse o arquivo.
# - Dados. Só administradores e o serviço abrem a pasta. Por padrão, o que fica em C:\ProgramData é
#   legível por qualquer usuário do computador.
#
# Este arquivo é UTF-8 com BOM de propósito: sem ele, o PowerShell 5.1 lê os acentos errado.

param(
  [Parameter(Mandatory = $true)]
  [ValidateSet('instalar', 'remover')]
  [string]$Acao,

  [string]$PastaDados = 'C:\ProgramData\SciAdv',
  [string]$NomeTarefa = 'SciAdvServidor',

  # Caminho do SciAdv.exe, quando ele não estiver em um dos lugares de instalação conhecidos.
  [string]$Executavel = '',

  # NetworkService só para quem grava a cópia externa numa pasta de rede do domínio: ela se apresenta
  # na rede como o computador; a LocalService entra como anônima.
  [ValidateSet('LocalService', 'NetworkService')]
  [string]$Conta = 'LocalService'
)

$ErrorActionPreference = 'Stop'

$eu = New-Object Security.Principal.WindowsPrincipal ([Security.Principal.WindowsIdentity]::GetCurrent())
if (-not $eu.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
  throw 'Abra o PowerShell como Administrador e rode de novo.'
}

$pastaPrograma = Join-Path $env:ProgramFiles 'SciAdv Servidor'

# Contas pelo número (SID): o nome muda com o idioma do Windows ("SISTEMA", "Administradores").
$sidSistema = '*S-1-5-18'
$sidAdministradores = '*S-1-5-32-544'
$sidServico = @{ LocalService = '*S-1-5-19'; NetworkService = '*S-1-5-20' }[$Conta]

function Invoke-Icacls {
  # Quem diz se deu certo é o código de saída. Com 'Stop', o PowerShell 5.1 pararia na primeira linha
  # da saída de erro, sem a explicação.
  $ErrorActionPreference = 'Continue'
  $saida = & icacls.exe @args 2>&1
  if ($LASTEXITCODE -ne 0) { throw "Não consegui ajustar as permissões: $($saida | Select-Object -Last 2)" }
}

function Stop-SciAdvServico {
  if (Get-ScheduledTask -TaskName $NomeTarefa -ErrorAction SilentlyContinue) {
    # Desligada antes de parar: o gatilho de repetição a levantaria de novo no meio da troca.
    Disable-ScheduledTask -TaskName $NomeTarefa | Out-Null
    Stop-ScheduledTask -TaskName $NomeTarefa -ErrorAction SilentlyContinue
  }
  # Só os processos da cópia do serviço: um SciAdv aberto por alguém neste computador continua.
  for ($i = 0; $i -lt 20; $i++) {
    $vivos = @(Get-CimInstance Win32_Process -Filter "Name='SciAdv.exe'" |
      Where-Object { $_.ExecutablePath -and $_.ExecutablePath.StartsWith("$pastaPrograma\", [StringComparison]::OrdinalIgnoreCase) })
    if ($vivos.Count -eq 0) { return }
    $vivos | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
    Start-Sleep -Milliseconds 500
  }
  throw 'O serviço do SciAdv não parou. Reinicie o computador e rode de novo.'
}

if ($Acao -eq 'remover') {
  $havia = [bool](Get-ScheduledTask -TaskName $NomeTarefa -ErrorAction SilentlyContinue)
  Stop-SciAdvServico
  if ($havia) { Unregister-ScheduledTask -TaskName $NomeTarefa -Confirm:$false }
  if (Test-Path (Join-Path $pastaPrograma 'SciAdv.exe')) { Remove-Item -Recurse -Force $pastaPrograma }
  if ($havia) {
    Write-Output "Serviço '$NomeTarefa' removido. Os dados do escritório não foram apagados."
  } else {
    Write-Output "Serviço '$NomeTarefa' não estava instalado."
  }
  exit 0
}

# --- Conferências, antes de mexer em qualquer coisa ------------------------------------------------

$PastaDados = [IO.Path]::GetFullPath($PastaDados).TrimEnd('\')

# É no config.json que fica a escolha "servidor do escritório". Sem ela o serviço não teria o que
# servir. Exigir o arquivo também protege de um caminho digitado errado: as permissões da pasta
# inteira são refeitas logo abaixo.
$arquivoConfig = Join-Path $PastaDados 'config.json'
$modo = $null
if (Test-Path $arquivoConfig) { $modo = (Get-Content $arquivoConfig -Raw -Encoding UTF8 | ConvertFrom-Json).modo }

if ($Executavel) {
  $app = $Executavel
} else {
  $candidatos = @(
    (Join-Path $PSScriptRoot '..\SciAdv.exe'),
    (Join-Path $PSScriptRoot 'SciAdv.exe'),
    (Join-Path $env:LOCALAPPDATA 'Programs\SciAdv\SciAdv.exe'),
    (Join-Path $env:ProgramFiles 'SciAdv\SciAdv.exe')
  )
  $app = $candidatos | Where-Object { Test-Path $_ } | Select-Object -First 1
}
if (-not $app -or -not (Test-Path $app)) {
  throw ("Não encontrei o SciAdv instalado. Instale o SciAdv neste computador e rode de novo, " +
         "ou indique o caminho: -Executavel 'C:\Caminho\SciAdv.exe'.")
}
$app = (Resolve-Path $app).ProviderPath
$origem = Split-Path $app -Parent
if ($origem -eq $pastaPrograma) { throw 'Indique o SciAdv instalado, e não a cópia do próprio serviço.' }

if ($modo -ne 'servidor') {
  throw ("A pasta $PastaDados ainda não está configurada como servidor do escritório. Abra o SciAdv uma vez " +
         "apontando para ela, escolha 'Servidor do escritório', saia pelo ícone perto do relógio e rode de novo:`n`n" +
         "  & `"$app`" --dados=`"$PastaDados`"")
}
if ((Get-Item $PastaDados -Force).Attributes -band [IO.FileAttributes]::ReparsePoint) {
  throw "A pasta $PastaDados é um atalho para outro lugar. Indique a pasta de verdade."
}

# --- Cópia do programa -----------------------------------------------------------------------------

Stop-SciAdvServico
& robocopy.exe $origem $pastaPrograma /MIR /R:2 /W:2 /NFL /NDL /NJH /NJS /NP | Out-Null
if ($LASTEXITCODE -ge 8) { throw "A cópia do SciAdv para $pastaPrograma falhou (robocopy $LASTEXITCODE)." }
# As permissões vêm de Arquivos de Programas, e não da pasta de onde o programa foi copiado.
Invoke-Icacls $pastaPrograma /reset /T /C /Q

# --- Pasta de dados: só administradores e o serviço ------------------------------------------------

Invoke-Icacls $PastaDados /inheritance:r /grant:r "${sidSistema}:(OI)(CI)F" "${sidAdministradores}:(OI)(CI)F" "${sidServico}:(OI)(CI)M" /Q
Get-ChildItem $PastaDados -Force | ForEach-Object { Invoke-Icacls $_.FullName /reset /T /C /Q /L }

# --- Tarefa ----------------------------------------------------------------------------------------

# O executável sobe banco, API e interface. --servico: sem janela nenhuma, e um erro encerra o
# programa em vez de abrir uma caixa de mensagem que ninguém veria. --dados: a pasta do escritório,
# porque a conta do serviço tem o seu próprio perfil, vazio.
$acaoTarefa = New-ScheduledTaskAction -Execute (Join-Path $pastaPrograma 'SciAdv.exe') `
  -Argument "--servico --oculto --dados=`"$PastaDados`"" -WorkingDirectory $pastaPrograma

# No boot e, por garantia, a cada 5 minutos: se o serviço caiu, volta; se está de pé, nada acontece
# (MultipleInstances IgnoreNew).
$gatilhos = @(
  (New-ScheduledTaskTrigger -AtStartup),
  (New-ScheduledTaskTrigger -Once -At (Get-Date).AddMinutes(5) -RepetitionInterval (New-TimeSpan -Minutes 5))
)

# RequiredPrivilege tira da conta os poderes que o SciAdv não usa. O principal é o de se passar por
# outra conta (SeImpersonatePrivilege), caminho conhecido de LOCAL SERVICE até SYSTEM.
$principal = New-ScheduledTaskPrincipal -UserId $sidServico.TrimStart('*') -LogonType ServiceAccount `
  -RunLevel Limited -RequiredPrivilege 'SeChangeNotifyPrivilege'

# ExecutionTimeLimit zero: o padrão do Windows encerra a tarefa depois de 72 horas.
$config = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -StartWhenAvailable `
  -MultipleInstances IgnoreNew -ExecutionTimeLimit ([TimeSpan]::Zero)

Register-ScheduledTask -TaskName $NomeTarefa -Action $acaoTarefa -Trigger $gatilhos -Principal $principal -Settings $config -Force | Out-Null

Write-Output "Serviço '$NomeTarefa' registrado. Ele sobe no boot do Windows, sem ninguém logado."
Write-Output "  Programa:       $pastaPrograma"
Write-Output "  Pasta de dados: $PastaDados (só administradores e o serviço abrem)"
Write-Output "  Conta:          $Conta"
Write-Output ""
Write-Output "Confira agora, sem reiniciar: Start-ScheduledTask -TaskName '$NomeTarefa' e, em um ou dois"
Write-Output "minutos, abra http://localhost:47800 neste computador. Se a tela não abrir, veja os registros"
Write-Output "em $PastaDados\logs e chame o suporte antes de contar com o serviço."
Write-Output ""
Write-Output "O serviço não se atualiza sozinho: depois de instalar uma versão nova do SciAdv, rode este"
Write-Output "comando de novo."
