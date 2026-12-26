# Guia de TI, Instalação Corporativa e Operação do SciAdv

Este documento cobre a implantação em rede local, terminal remoto (RDP), serviço do Windows sem
usuário logado, exclusões de antivírus/firewall e execução em macOS/Linux (itens 477, 478, 479,
485 e 486 do `docs/BACKLOG-4.md`).

---

## 1. Pasta de dados e instalação silenciosa (477)

Para implantações padronizadas por equipe de TI:

- **Pasta de dados por máquina (recomendado para servidor)**: abra o SciAdv com
  `--dados "C:\ProgramData\SciAdv"` (ou `--dados=C:\ProgramData\SciAdv`), para que o banco e os
  documentos não fiquem presos ao perfil de um único usuário do Windows. É assim que o atalho do
  serviço deve ser criado (seção 3). Sem esse parâmetro, os dados vão para a pasta do usuário que
  abriu o programa.
- **Instalação silenciosa**: o instalador é NSIS e aceita `/S` (sem telas) e
  `/D=C:\Program Files\SciAdv` (pasta de instalação, sempre o último parâmetro e sem aspas).
- **O resto da configuração fica em `config.json`**, dentro da pasta de dados: `modo`
  (`servidor`, `cliente` ou `local`), `atualizacoes` (endereço das atualizações),
  `iniciarComWindows`. O arquivo é criado na primeira abertura e pode ser copiado pronto para as
  outras máquinas.

> Um `sciadv.config.json` com portas e tipo de banco chegou a ser documentado aqui, mas **não
> existe no código**: nada o lê. Porta e tipo de banco não se configuram por arquivo hoje — a
> interface é sempre a 47800 e o banco é o embutido, a não ser que se aponte um PostgreSQL pelas
> variáveis de ambiente da API (`docs/POSTGRES.md`).

---

## 1.1 Gerar o instalador e levá-lo aos outros computadores

### Gerar

Na raiz do repositório, com o pnpm instalado:

```
node scripts/montar-desktop.mjs
pnpm --filter @sciadv/desktop empacotar
```

O primeiro comando compila banco, API e web e monta `build/desktop` com tudo o que o app embute
(quem instalar **não precisa de Node nem de Postgres**). O segundo gera o instalador em
`apps/desktop/release/`:

- `SciAdv-Setup-<versão>.exe` — é este o arquivo que se leva para os outros computadores;
- `latest.yml` e `.blockmap` — só servem para a atualização automática (abaixo). Sem eles o
  instalador funciona igual.

A versão sai de `apps/desktop/package.json`. **Suba a versão antes de empacotar**, senão o
atualizador dos computadores que já têm o SciAdv não reconhece que há coisa nova.

### Instalar nos outros computadores

O mesmo `.exe` serve para todos. Na primeira abertura o SciAdv pergunta o que aquela máquina é:

- **Servidor** — guarda o banco e os documentos. Um só, e de preferência o que fica ligado.
  Escolha `C:\ProgramData\SciAdv` como pasta de dados (seção 1).
- **Cliente** — usa o servidor pela rede. Quem não quiser instalar nada pode simplesmente abrir
  `http://<ip-do-servidor>:47800` no navegador: é a mesma tela.

### Instalar por cima de uma versão anterior

O instalador substitui a versão que já estiver no computador: ele fecha o SciAdv (inclusive os
processos de banco, API e interface, e a tarefa `SciAdvServidor` quando o servidor roda como
serviço), apaga a pasta da instalação antiga e instala a nova. **Não é preciso desinstalar antes.**
Os dados do escritório ficam em outra pasta e não são tocados.

Isso é feito pelo `build/instalador.nsh`, não pelo instalador pronto do electron-builder, e a razão
está escrita lá: o caminho padrão renomeia os quase 18 mil arquivos da instalação antiga um a um
para uma pasta temporária e, se **um** deles estiver em uso, desfaz tudo e tenta mais quatro vezes
antes de mostrar "Falha ao desinstalar os arquivos do aplicativo antigo: 2". Era o que acontecia
aqui: ou falhava, ou demorava demais.

Mesmo assim, instalar o SciAdv escreve cerca de 780 MB em quase 18 mil arquivos, e o antivírus
examina cada um: conte alguns minutos, e mais em disco mecânico. Reduzir essa contagem de arquivos
é outra conversa (empacotar as bibliotecas da API e da interface), ainda não feita.

Quem instala à mão vê um aviso antes, dizendo qual versão será substituída, porque a remoção
começa antes das telas do instalador — cancelar nesse aviso não remove nada. Na atualização
automática não há aviso: ela roda em silêncio, dentro da janela de atualização do escritório.

Enquanto o instalador não for assinado (ver `docs/ASSINATURA-DE-CODIGO.md`), o Windows mostra o
aviso de "editor desconhecido" e é preciso clicar em **Mais informações → Executar assim mesmo**.
Isso não é defeito da instalação, é a falta do certificado.

### Deixar o arquivo disponível para baixar

O instalador tem cerca de 186 MB. Três caminhos, do mais simples ao mais completo:

1. **Pasta compartilhada da rede ou pendrive.** Serve quando todos os computadores são do mesmo
   escritório. Não atualiza sozinho: cada máquina reinstala por cima quando você avisar.
2. **Endereço na internet** (Amazon S3, Cloudflare R2, Backblaze B2 ou qualquer servidor web),
   com os três arquivos — `.exe`, `latest.yml` e `.blockmap` — na mesma pasta e **leitura
   pública**. Depois aponte cada computador para esse endereço, no `config.json` da pasta de
   dados:

   ```json
   { "atualizacoes": "https://arquivos.seu-dominio.com.br/sciadv/" }
   ```

   Com isso o SciAdv passa a se atualizar sozinho, respeitando a janela de atualização do
   escritório (nada se instala no meio do expediente).
3. **Release do GitHub.** O repositório é privado, e o atualizador não faz login: para este
   caminho é preciso um repositório **público** contendo só os instaladores. É a decisão que
   falta no item 102 do `docs/BACKLOG-2.md`.

Seja qual for o caminho, os três arquivos precisam estar acessíveis **sem senha** para a
atualização automática funcionar. Um endereço que peça login faz o app desistir em silêncio e
continuar na versão antiga.

---

## 2. Terminal remoto e Desktop Remoto / RDP (478)

Em ambientes com vários usuários conectados ao mesmo servidor Windows (RDP / Terminal Services):

1. Configure `SCIADV_DADOS=C:\ProgramData\SciAdv` (pasta compartilhada da máquina, com permissão
   apenas para a conta de serviço do SciAdv).
2. Execute **uma única instância** do servidor SciAdv como serviço (seção 3).
3. Cada usuário na sessão RDP abre o navegador em `http://localhost:47800` (ou pelo endereço IP
   interno do servidor, na mesma porta). A 47801 é só para o túnel de acesso de fora e escuta
   apenas em 127.0.0.1 — não é por ela que a equipe entra. Não suba um servidor SciAdv por sessão de usuário.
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
| `47800` | TCP | Interface Web do SciAdv na rede local, no modo servidor: escuta em todos os endereços (abrir no Firewall apenas no perfil **Privado**) |
| `47801` | TCP | Acesso de fora do escritório, para o túnel apontar. Escuta só em `127.0.0.1`: **não abrir** — abrir não dá acesso a ninguém e só aumenta a exposição |

Regra recomendada no Windows Firewall (PowerShell como Administrador):

```powershell
New-NetFirewallRule -DisplayName "SciAdv (Rede Local)" -Direction Inbound -Protocol TCP -LocalPort 47800 -Profile Private -Action Allow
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
  `http://<ip-do-servidor>:47800`.
