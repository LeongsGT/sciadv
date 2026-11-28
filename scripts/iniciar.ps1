# Inicia o SciAdv em modo de desenvolvimento: banco (PGlite), API e web.
# Chamado por "Iniciar SciAdv.cmd". Compativel com Windows PowerShell 5.1.
#
# Variaveis opcionais:
#   SCIADV_SEM_NAVEGADOR=1   nao abre o navegador (usado em testes)

$ErrorActionPreference = 'Stop'
$raiz = Split-Path $PSScriptRoot -Parent
Set-Location $raiz
$Host.UI.RawUI.WindowTitle = 'SciAdv'
$url = 'http://localhost:3000'
$portas = @(3000, 3001, 5433)

function Escrever-Etapa($texto) { Write-Host "`n> $texto" -ForegroundColor Cyan }
function Parar-ComErro($texto) {
    Write-Host "`nERRO: $texto" -ForegroundColor Red
    if (-not $env:SCIADV_SEM_NAVEGADOR) { Read-Host 'Pressione Enter para fechar' | Out-Null }
    exit 1
}

function Testar-Web {
    try { Invoke-WebRequest $url -UseBasicParsing -TimeoutSec 3 | Out-Null; return $true } catch { return $false }
}

# Processos do proprio SciAdv que ficaram para tras (ex.: janela fechada no X).
function Obter-ProcessosNasPortas {
    foreach ($p in $portas) {
        Get-NetTCPConnection -LocalPort $p -State Listen -ErrorAction SilentlyContinue | ForEach-Object {
            $proc = Get-CimInstance Win32_Process -Filter "ProcessId=$($_.OwningProcess)" -ErrorAction SilentlyContinue
            [pscustomobject]@{
                Porta   = $p
                Pid     = $_.OwningProcess
                Nome    = $proc.Name
                Comando = $proc.CommandLine
                DoSciAdv = ($proc.Name -eq 'node.exe') -and (
                    $proc.CommandLine -like "*$raiz*" -or $proc.CommandLine -like '*servidor-dev.mjs*' -or
                    $proc.CommandLine -like '*dist/main*' -or $proc.CommandLine -like '*dist\main*')
            }
        }
    }
}

Write-Host 'SciAdv - ambiente de desenvolvimento' -ForegroundColor White

# 1. Pre-requisitos ---------------------------------------------------------------
Escrever-Etapa 'Verificando Node.js e pnpm'
$node = Get-Command node -ErrorAction SilentlyContinue
if (-not $node) { Parar-ComErro 'Node.js nao encontrado. Instale a versao 22 ou mais nova em https://nodejs.org' }
$versaoNode = [int]((node -v).TrimStart('v').Split('.')[0])
if ($versaoNode -lt 22) { Parar-ComErro "Node.js $(node -v) e antigo demais. Instale a versao 22 ou mais nova." }

if (-not (Get-Command pnpm -ErrorAction SilentlyContinue)) {
    Write-Host 'pnpm nao encontrado; ativando pelo corepack do Node...'
    corepack enable pnpm
    if (-not (Get-Command pnpm -ErrorAction SilentlyContinue)) {
        Parar-ComErro 'Nao foi possivel ativar o pnpm. Rode: npm install -g pnpm'
    }
}
Write-Host "Node $(node -v), pnpm $(pnpm -v)"

# 2. Ja esta rodando? Portas ocupadas? ----------------------------------------------
$ocupadas = @(Obter-ProcessosNasPortas)
if ($ocupadas.Count -gt 0) {
    if ((Testar-Web) -and ($ocupadas | Where-Object { $_.Porta -eq 3000 -and $_.DoSciAdv })) {
        $completo = @($ocupadas | Where-Object { $_.DoSciAdv }).Count -eq $portas.Count
        if ($completo) {
            Write-Host "`nO SciAdv ja esta rodando em $url" -ForegroundColor Green
            if (-not $env:SCIADV_SEM_NAVEGADOR) { Start-Process $url }
            exit 0
        }
    }
    $alheios = @($ocupadas | Where-Object { -not $_.DoSciAdv })
    if ($alheios.Count -gt 0) {
        $lista = ($alheios | ForEach-Object { "porta $($_.Porta): $($_.Nome) (PID $($_.Pid))" }) -join "`n  "
        Parar-ComErro "Outro programa esta usando portas do SciAdv:`n  $lista`nFeche-o e tente de novo."
    }
    Escrever-Etapa 'Encerrando processos do SciAdv que ficaram abertos'
    $ocupadas | Select-Object -ExpandProperty Pid -Unique | ForEach-Object {
        Stop-Process -Id $_ -Force -ErrorAction SilentlyContinue
    }
    Start-Sleep -Seconds 1
}

# 3. Dependencias e configuracao ----------------------------------------------------
if (-not (Test-Path (Join-Path $raiz 'node_modules'))) {
    Escrever-Etapa 'Instalando dependencias (so na primeira vez, leva alguns minutos)'
    pnpm install
    if ($LASTEXITCODE -ne 0) { Parar-ComErro 'pnpm install falhou. Veja as mensagens acima.' }
}

$envs = @(
    @{ Exemplo = 'apps/api/.env.example'; Destino = 'apps/api/.env' },
    @{ Exemplo = 'apps/web/.env.example'; Destino = 'apps/web/.env.local' }
)
foreach ($e in $envs) {
    if (-not (Test-Path $e.Destino)) {
        Copy-Item $e.Exemplo $e.Destino
        Write-Host "Criado $($e.Destino) a partir do exemplo"
    }
}

# 4. Abre o navegador quando o web responder ------------------------------------------
if (-not $env:SCIADV_SEM_NAVEGADOR) {
    Start-Job -ArgumentList $url -ScriptBlock {
        param($endereco)
        for ($i = 0; $i -lt 180; $i++) {
            try {
                Invoke-WebRequest $endereco -UseBasicParsing -TimeoutSec 3 | Out-Null
                Start-Process $endereco
                return
            } catch { Start-Sleep -Seconds 1 }
        }
    } | Out-Null
}

# 5. Sobe tudo ---------------------------------------------------------------------
Escrever-Etapa "Iniciando banco, API e web. O navegador abre sozinho em $url"
Write-Host 'Para encerrar, feche esta janela ou pressione Ctrl+C.' -ForegroundColor DarkGray
try {
    pnpm dev
} finally {
    # Ctrl+C nem sempre derruba os processos filhos no Windows.
    Obter-ProcessosNasPortas | Where-Object { $_.DoSciAdv } | Select-Object -ExpandProperty Pid -Unique |
        ForEach-Object { Stop-Process -Id $_ -Force -ErrorAction SilentlyContinue }
    Get-Job | Remove-Job -Force -ErrorAction SilentlyContinue
}
