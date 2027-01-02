# Teste de verdade do serviço do Windows (servico-windows.ps1): instala, confere conta, permissões e
# poderes, abre a tela de entrada, atualiza, derruba e espera voltar, e remove. Precisa de
# administrador e mexe no computador: roda só no GitHub (servico.yml).
param([Parameter(Mandatory = $true)][string]$App)

$ErrorActionPreference = 'Stop'
if ($env:GITHUB_ACTIONS -ne 'true') { throw 'Este teste instala um serviço no computador: roda só no GitHub Actions.' }

$script = Join-Path (Split-Path $App -Parent) 'resources\servico-windows.ps1'
$dados = 'C:\ProgramData\SciAdv'
$tarefa = 'SciAdvServidor'
$programa = Join-Path $env:ProgramFiles 'SciAdv Servidor'
$SID_SERVICO = 'S-1-5-19'

function Conferir([bool]$Ok, [string]$Nome) {
  if ($Ok) { Write-Output "ok    $Nome"; return }
  Get-ChildItem "$dados\logs" -Filter *.log -ErrorAction SilentlyContinue | ForEach-Object { Write-Output "--- $($_.Name)"; Get-Content $_.FullName -Tail 25 }
  Get-ScheduledTaskInfo $tarefa -ErrorAction SilentlyContinue | Format-List | Out-String | Write-Output
  throw "FALHA $Nome"
}
# 'Continue' aqui dentro: com 'Stop', o PowerShell 5.1 pararia o teste na primeira linha que o script
# escrevesse na saída de erro, e há um caso em que a recusa é o esperado.
function Rodar {
  $ErrorActionPreference = 'Continue'
  & powershell.exe -NoProfile -ExecutionPolicy Bypass -File $script @args 2>&1 | Out-String
  $global:codigo = $LASTEXITCODE
}
function Processos { @(Get-CimInstance Win32_Process -Filter "Name='SciAdv.exe'") }
function Responde { try { (Invoke-WebRequest 'http://127.0.0.1:47800/entrar' -UseBasicParsing -TimeoutSec 5).Content -match 'SciAdv' } catch { $false } }
function Esperar([scriptblock]$Ate, [int]$Segundos) {
  $fim = (Get-Date).AddSeconds($Segundos)
  while ((Get-Date) -lt $fim) { if (& $Ate) { return $true }; Start-Sleep 2 }
  return $false
}
function Quem([string]$Caminho) {
  (Get-Acl $Caminho).GetAccessRules($true, $true, [Security.Principal.SecurityIdentifier]) | ForEach-Object { $_.IdentityReference.Value } | Sort-Object -Unique
}

# 1. Pasta que não é do SciAdv: recusa sem mexer nas permissões dela.
$alheia = Join-Path $env:RUNNER_TEMP 'pasta-alheia'
New-Item -ItemType Directory $alheia -Force | Out-Null
$antes = (Get-Acl $alheia).Sddl
Rodar -Acao instalar -PastaDados $alheia -Executavel $App | Out-Null
Conferir ($codigo -ne 0 -and (Get-Acl $alheia).Sddl -eq $antes) 'pasta sem config.json é recusada e fica como estava'

# 2. Instala e sobe.
New-Item -ItemType Directory $dados -Force | Out-Null
[IO.File]::WriteAllText("$dados\config.json", '{"modo":"servidor","porta":47800}')
Write-Output (Rodar -Acao instalar -PastaDados $dados -Executavel $App)
Conferir ($codigo -eq 0) 'instala'
Start-ScheduledTask $tarefa
Conferir (Esperar { Responde } 240) 'a tela de entrada abre em http://127.0.0.1:47800'

# 3. Conta, programa e poderes.
$p = @(Processos)
$donos = $p | ForEach-Object { (Invoke-CimMethod -InputObject $_ -MethodName GetOwnerSid).Sid } | Sort-Object -Unique
Conferir ($p.Count -ge 4 -and "$donos" -eq $SID_SERVICO) "os $($p.Count) processos rodam como LOCAL SERVICE ($donos)"
Conferir (-not ($p | Where-Object { -not $_.ExecutablePath.StartsWith($programa) })) 'todos saem da cópia em Arquivos de Programas'

$t = Get-ScheduledTask $tarefa
Conferir ($t.Settings.ExecutionTimeLimit -eq 'PT0S') 'sem limite de 72 horas'
# Os poderes que o Windows dá de fato a uma tarefa igual a esta, e não só os que pedimos.
$arq = "$dados\logs\poderes.txt"
$a = New-ScheduledTaskAction -Execute 'cmd.exe' -Argument "/c whoami /priv > `"$arq`""
Register-ScheduledTask 'SciAdvPoderes' -Action $a -Principal $t.Principal -Force | Out-Null
Start-ScheduledTask 'SciAdvPoderes'
Conferir (Esperar { (Test-Path $arq) -and (Get-Item $arq).Length -gt 0 } 30) 'leu os poderes da conta'
$poderes = Get-Content $arq -Raw
Unregister-ScheduledTask 'SciAdvPoderes' -Confirm:$false
Write-Output $poderes
Conferir ($poderes -match 'SeChangeNotify' -and $poderes -notmatch 'SeImpersonate|SeAssignPrimaryToken') 'não pode se passar por outra conta'

# 4. Permissões.
$permitidos = 'S-1-5-18', 'S-1-5-19', 'S-1-5-32-544'
foreach ($c in $dados, "$dados\config.json", "$dados\banco", "$dados\segredo-sessao") {
  $fora = Quem $c | Where-Object { $_ -notin $permitidos }
  Conferir (-not $fora) "só administradores e o serviço abrem $c $fora"
}
$escrita = (Get-Acl "$programa\SciAdv.exe").GetAccessRules($true, $true, [Security.Principal.SecurityIdentifier]) |
  Where-Object { $_.FileSystemRights -band [Security.AccessControl.FileSystemRights]::WriteData } | ForEach-Object { $_.IdentityReference.Value }
Conferir (-not ($escrita | Where-Object { $_ -notin 'S-1-5-18', 'S-1-5-32-544' -and $_ -notlike 'S-1-5-80-*' })) "só administrador altera o SciAdv.exe do serviço ($escrita)"

# 5. Configuração estragada: sai e registra, em vez de ficar preso numa janela que ninguém vê.
Disable-ScheduledTask $tarefa | Out-Null; Stop-ScheduledTask $tarefa; Processos | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
[IO.File]::WriteAllText("$dados\config.json", '{"modo":"local"}')
Enable-ScheduledTask $tarefa | Out-Null; Start-ScheduledTask $tarefa
Conferir (Esperar { (Get-Content "$dados\logs\app.log" -Raw -Encoding UTF8) -match 'configurada como servidor do escrit' } 60) 'configuração errada vai para o registro'
Conferir (Esperar { @(Processos).Count -eq 0 } 30) 'e o programa sai em vez de ficar preso'
[IO.File]::WriteAllText("$dados\config.json", '{"modo":"servidor","porta":47800}')

# 6. Atualizar com o serviço de pé: mesmos dados.
Start-ScheduledTask $tarefa
Conferir (Esperar { Responde } 120) 'sobe de novo com a configuração certa'
$segredo = Get-Content "$dados\segredo-sessao" -Raw
Rodar -Acao instalar -PastaDados $dados -Executavel $App | Out-Null
Conferir ($codigo -eq 0) 'instala por cima do serviço de pé'
Start-ScheduledTask $tarefa
Conferir ((Esperar { Responde } 120) -and (Get-Content "$dados\segredo-sessao" -Raw) -eq $segredo) 'volta com os mesmos dados'

# 7. Queda: volta sozinho pelo gatilho de 5 minutos.
Processos | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
Conferir (-not (Responde)) 'derrubado de propósito'
Conferir (Esperar { Responde } 420) 'volta sozinho depois de cair'

# 8. Remover.
Write-Output (Rodar -Acao remover)
Conferir ($codigo -eq 0 -and -not (Get-ScheduledTask $tarefa -ErrorAction SilentlyContinue) -and -not (Test-Path $programa)) 'remove a tarefa e a cópia do programa'
Conferir (Test-Path "$dados\banco") 'os dados do escritório ficam'
Write-Output 'serviço do Windows: tudo certo'
