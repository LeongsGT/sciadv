# Inicia o SciAdv em modo de desenvolvimento: banco (PGlite), API e web.
# Chamado por "Iniciar SciAdv.cmd". Compativel com Windows PowerShell 5.1.
#
# Se o Node.js 22+ nao estiver instalado, baixa uma copia portatil oficial (nodejs.org),
# confere o SHA-256 e guarda em %LOCALAPPDATA%\SciAdv\runtime. Nada e instalado no Windows.
#
# Variaveis opcionais:
#   SCIADV_SEM_NAVEGADOR=1          nao abre o navegador (usado em testes)
#   SCIADV_FORCAR_NODE_PORTATIL=1   usa o Node portatil mesmo com Node instalado (testes)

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

# Node 22 LTS portatil em %LOCALAPPDATA%\SciAdv\runtime; baixa na primeira vez.
function Obter-NodePortatil {
    $base = Join-Path $env:LOCALAPPDATA 'SciAdv\runtime'
    $arq = if ($env:PROCESSOR_ARCHITECTURE -eq 'ARM64') { 'arm64' } else { 'x64' }

    $existente = Get-ChildItem $base -Directory -Filter "node-v22.*-win-$arq" -ErrorAction SilentlyContinue |
        Where-Object { Test-Path (Join-Path $_.FullName 'node.exe') } |
        Sort-Object Name -Descending | Select-Object -First 1
    if ($existente) { return $existente.FullName }

    Escrever-Etapa 'Node.js 22 nao encontrado: baixando copia portatil de nodejs.org (so na primeira vez)'
    [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
    $ProgressPreference = 'SilentlyContinue'
    try {
        # No PowerShell 5.1 o array do JSON chega como um objeto só; atribuir antes desenrola.
        $indice = @(Invoke-RestMethod 'https://nodejs.org/dist/index.json')
        $versao = ($indice | ForEach-Object { $_ } |
            Where-Object { $_.version -like 'v22.*' -and $_.lts } | Select-Object -First 1).version
        if (-not $versao) { throw 'versao 22 LTS nao encontrada no indice' }
        $nome = "node-$versao-win-$arq"
        $temp = Join-Path $env:TEMP "$nome.zip"
        Write-Host "Baixando $nome.zip..."
        Invoke-WebRequest "https://nodejs.org/dist/$versao/$nome.zip" -OutFile $temp -UseBasicParsing
        $somas = (Invoke-WebRequest "https://nodejs.org/dist/$versao/SHASUMS256.txt" -UseBasicParsing).Content
        $esperado = ($somas -split "`n" | Where-Object { $_ -match "  $nome\.zip$" }) -replace '\s.*$', ''
        $obtido = (Get-FileHash $temp -Algorithm SHA256).Hash
        if (-not $esperado -or $obtido -ne $esperado.ToUpper()) {
            Remove-Item $temp -Force -ErrorAction SilentlyContinue
            throw 'o arquivo baixado nao confere com o SHA-256 publicado por nodejs.org'
        }
        Write-Host 'Assinatura SHA-256 conferida. Extraindo...'
        New-Item -ItemType Directory -Force $base | Out-Null
        Expand-Archive $temp -DestinationPath $base -Force
        Remove-Item $temp -Force
        return (Join-Path $base $nome)
    } catch {
        Parar-ComErro "Nao foi possivel baixar o Node.js ($($_.Exception.Message)). Verifique a internet ou instale o Node 22 em https://nodejs.org"
    }
}

# 1. Pre-requisitos ---------------------------------------------------------------
Escrever-Etapa 'Verificando Node.js e pnpm'
$versaoNode = 0
if (Get-Command node -ErrorAction SilentlyContinue) {
    $versaoNode = [int]((node -v).TrimStart('v').Split('.')[0])
}
$portatil = $env:SCIADV_FORCAR_NODE_PORTATIL -or $versaoNode -lt 22
if ($portatil) {
    $dirNode = Obter-NodePortatil
    $env:PATH = "$dirNode;$env:PATH"
    $env:COREPACK_ENABLE_DOWNLOAD_PROMPT = '0'
    # pnpm na versao fixada em package.json (packageManager), via corepack do Node portatil.
    if (-not (Test-Path (Join-Path $dirNode 'pnpm.cmd'))) {
        & (Join-Path $dirNode 'corepack.cmd') enable pnpm
        if ($LASTEXITCODE -ne 0) { Parar-ComErro 'Nao foi possivel ativar o pnpm no Node portatil.' }
    }
} elseif (-not (Get-Command pnpm -ErrorAction SilentlyContinue)) {
    Write-Host 'pnpm nao encontrado; ativando pelo corepack do Node...'
    $env:COREPACK_ENABLE_DOWNLOAD_PROMPT = '0'
    corepack enable pnpm
    if (-not (Get-Command pnpm -ErrorAction SilentlyContinue)) {
        Parar-ComErro 'Nao foi possivel ativar o pnpm. Rode: npm install -g pnpm'
    }
}
Write-Host "Node $(node -v)$(if ($portatil) { ' (portatil)' }), pnpm $(pnpm -v)"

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
