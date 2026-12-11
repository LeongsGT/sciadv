# Guia de TI, Instalação Corporativa e Operação do SciAdv

Este documento cobre a implantação em rede local, terminal remoto (RDP), serviço do Windows sem
usuário logado, exclusões de antivírus/firewall e execução em macOS/Linux (itens 477, 478, 479,
485 e 486 do `docs/BACKLOG-4.md`).

---

## 1. Configuração em arquivo e instalação silenciosa (477)

Para implantações padronizadas por equipe de TI, o servidor aceita um arquivo de configuração
`sciadv.config.json` (apontado por `SCIADV_CONFIG_ARQUIVO` ou na pasta de dados da máquina):

```json
{
  "pastaDados": "C:\\ProgramData\\SciAdv",
  "portaWeb": 47801,
  "portaApi": 47800,
  "bancoTipo": "embutido"
}
```

- **Por máquina (recomendado para servidor)**: aponte `SCIADV_DADOS=C:\ProgramData\SciAdv` para que
  os dados não fiquem presos ao perfil de um único usuário do Windows.
- **Instalação silenciosa**: o instalador final (item 101, gerado somente ao encerrar o backlog)
  aceitará `/S /D=C:\Program Files\SciAdv` e lerá o `sciadv.config.json` presente na mesma pasta.

---

## 2. Terminal remoto e Desktop Remoto / RDP (478)

Em ambientes com vários usuários conectados ao mesmo servidor Windows (RDP / Terminal Services):

1. Configure `SCIADV_DADOS=C:\ProgramData\SciAdv` (pasta compartilhada da máquina, com permissão
   apenas para a conta de serviço do SciAdv).
2. Execute **uma única instância** do servidor SciAdv como serviço (seção 3).
3. Cada usuário na sessão RDP abre o navegador em `http://localhost:47801` (ou pelo endereço IP
   interno do servidor). Não suba um servidor SciAdv por sessão de usuário.
4. Para escritórios com mais de 15 pessoas simultâneas, prefira PostgreSQL dedicado em vez do banco
   embutido (`PG_POOL_MAX` > 1).

---

## 3. Servidor sem tela — Serviço do Windows (479)

O script `apps/desktop/servico-windows.ps1` registra o SciAdv para iniciar automaticamente no boot
do Windows (`SYSTEM` / `AtStartup`), sem precisar de nenhum usuário logado na área de trabalho:

```powershell
# Instalar (como Administrador)
powershell -ExecutionPolicy Bypass -File apps\desktop\servico-windows.ps1 -Acao instalar -PastaDados "C:\ProgramData\SciAdv"

# Remover
powershell -ExecutionPolicy Bypass -File apps\desktop\servico-windows.ps1 -Acao remover
```

---

## 4. Antivírus e Firewall (485)

### Portas utilizadas

| Porta | Protocolo | Uso |
|---|---|---|
| `47801` | TCP | Interface Web do SciAdv na rede local (abrir no Firewall apenas no perfil **Privado**) |
| `47800` | TCP | API interna em `127.0.0.1` (não abrir para a rede) |

Regra recomendada no Windows Firewall (PowerShell como Administrador):

```powershell
New-NetFirewallRule -DisplayName "SciAdv (Rede Local)" -Direction Inbound -Protocol TCP -LocalPort 47801 -Profile Private -Action Allow
```

### Exclusões recomendadas no antivírus

Para evitar lentidão no banco e falso positivo ao cifrar/decifrar anexos em AES-256-GCM, adicione
exclusão de varredura em tempo real para:

- `C:\ProgramData\SciAdv\banco` (ou `%LOCALAPPDATA%\SciAdv\banco`)
- `C:\ProgramData\SciAdv\arquivos`
- `C:\ProgramData\SciAdv\backups`

---

## 5. Execução em macOS e Linux (486)

O núcleo do SciAdv (API NestJS, Web Next.js, PostgreSQL/PGlite) roda nativamente em macOS e Linux:

- **Via Docker Compose** (recomendado em Linux/macOS): use o `docker-compose.yml` da raiz do
  repositório (`docker compose up -d`).
- **Via Node.js 22+ e pnpm**: `pnpm install && pnpm --filter @sciadv/api exec nest build && pnpm --filter @sciadv/web run build`.
- O acesso dos demais computadores do escritório continua sendo pelo navegador em
  `http://<ip-do-servidor>:47801`.
