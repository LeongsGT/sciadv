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

Isso é feito pelo `apps/desktop/instalador.nsh`, não pelo instalador pronto do electron-builder, e a
razão está escrita lá: o caminho padrão renomeia todos os arquivos da instalação antiga (eram quase 18 mil até a 0.8.5) um a
um para uma pasta temporária e, se **um** deles estiver em uso, desfaz tudo e tenta mais quatro
vezes antes de mostrar "Falha ao desinstalar os arquivos do aplicativo antigo: 2". Era o que
acontecia aqui: ou falhava, ou demorava demais.

#### Caminho comprido demais (vindo da 0.7.0)

A 0.7.0 gravava arquivos de cache da interface em caminhos como
`...\.next\server\route-cache\APP_PAGE\<64 letras>\$\relatorios\indicadores.segments\...`, que
chegam aos **260 caracteres** — o limite antigo de nome de arquivo do Windows. Nem o `RMDir` do
NSIS nem o `rd` do Prompt de Comando apagam um arquivo assim: param nele e deixam o resto para
trás. O instalador então ficava parado numa caixa de erro que não aparecia na tela — CPU zerada,
barra de progresso congelada.

Por isso quem apaga a pasta antiga é o `robocopy`, que vem no próprio Windows e não tem esse
limite: espelhar uma pasta vazia por cima da pasta alvo (`/MIR`) esvazia tudo em segundos, caminho
comprido incluído. Medido nesta máquina, na pasta real que travou o instalador: menos de um
segundo. O pacote atual já não gera caminhos desse tamanho (o maior dá 245 caracteres), mas quem
vem da 0.7.0 tem esses arquivos no disco, e é essa remoção que precisa dar conta deles.

#### Instalador parado, barra congelada, sem erro na tela

Antes de mexer nos arquivos, o electron-builder confere se o SciAdv está aberto — e o jeito padrão
dele é chamar o PowerShell (`Get-CimInstance`), duas vezes só para saber se o PowerShell existe e
mais uma por tentativa. Onde o PowerShell demora a iniciar, o instalador fica parado esperando:
barra congelada, CPU zerada, nenhuma mensagem. Medido na máquina de desenvolvimento: o PowerShell
levava mais de 200 segundos para abrir, e o instalador nunca terminava.

Por isso o `instalador.nsh` define `customCheckAppRunning`. Isso faz o electron-builder usar a
nossa verificação e **não chamar o PowerShell em lugar nenhum**, nem ao instalar nem ao
desinstalar: o `taskkill` faz o mesmo em menos de um segundo. Vale para qualquer computador onde o
PowerShell esteja lento ou bloqueado por política da empresa.

> Cuidado ao mexer nesse arquivo: o electron-builder procura o `instalador.nsh` **primeiro dentro
> de `apps/desktop/build/`** (a pasta `directories.buildResources`) e só depois na raiz do app. Uma
> cópia esquecida em `build/` é usada em silêncio, no lugar da nossa. `build/` é pasta gerada e
> fora do versionamento, então lá não pode existir `instalador.nsh`; há um teste em
> `apps/desktop/test/modulos.test.cjs` que falha se um aparecer.

#### Aviso escondido atrás das janelas (até a 0.8.5)

Até a 0.8.5, quem instalava por cima via primeiro um aviso "A versão X já está instalada… OK /
Cancelar". Esse aviso abria **antes** da janela do instalador, sem botão na barra de tarefas, e
podia ficar escondido atrás das outras janelas: o instalador esperava horas por um clique que
ninguém via. Aconteceu de verdade, numa instalação por cima da própria 0.8.5.

Desde a 0.9.0 não há aviso nenhum antes das telas. A versão anterior é removida na tela de
progresso, depois do clique em **Instalar** — quem desistir antes disso não perde nada. O único
aviso que sobrou (versões até a 0.3, instaladas "para todos os usuários") abre por cima de todas
as janelas. Um teste em `apps/desktop/test/modulos.test.cjs` falha se voltar a existir aviso antes
das telas sem ficar por cima.

#### Poucos arquivos (desde a 0.9.0)

Até a 0.8.5 o SciAdv instalava cerca de 780 MB em quase 18 mil arquivos, e o antivírus examina um
por um: era isso que fazia a instalação levar mais de dez minutos. Boa parte nem precisava estar
lá — só os relatórios de teste da API (`coverage/`) eram 196 MB, mais o código-fonte e os testes,
e a interface levava as próprias bibliotecas em dobro.

Agora o `scripts/montar-desktop.mjs` monta:

| Parte | Como vai (0.9.0) | Agora | Antes (0.8.5) |
|---|---|---|---|
| API | um arquivo só, `api/main.mjs` (`scripts/empacotar-api.mjs`), mais os pacotes de OCR e PDF, que leem arquivos próprios do disco | 228 arquivos, 38 MB | ~8.600 arquivos, 293 MB |
| Interface | um pacote só, `web.asar`, que o `iniciar-web.cjs` ao lado sobe | 1 arquivo, 67 MB | ~8.200 arquivos, 142 MB |
| Banco | pasta `db`, sem os testes | 419 arquivos, 21 MB | 427 arquivos, 21 MB |

No total, com o Electron: **723 arquivos e 485 MB instalados** (eram 17.794 arquivos e 780 MB), e
um instalador de **144 MB** (era 195 MB). Medido nesta máquina, instalando a 0.9.0 por cima da
0.8.5: **88 segundos** (a 0.8.5 por cima da 0.7.0 levava 715), e a primeira abertura em 12
segundos. Dos 485 MB, cerca de 357 MB são o próprio Electron (o navegador embutido); diminuir isso
exigiria trocar o Electron pelo componente de páginas que já vem no Windows (WebView2).

Por que pacote e não pasta: o Electron, rodando como Node, lê de dentro de um `.asar` tudo o que um
programa pedir, mas não **começa** um programa de dentro dele — por isso o `iniciar-web.cjs` fica
do lado de fora. E a API não vai num `.asar` porque é escrita em módulos ES, que o Electron não
carrega de dentro do pacote; por isso ela é juntada num arquivo só.

Para conferir que juntar a API num arquivo não quebrou nada, a bateria de testes da API roda
contra o arquivo único com `SCIADV_TESTE_API_SCRIPT=<caminho>/main.mjs`. Na 0.9.0 o resultado foi
o mesmo da API solta.

Enquanto o instalador não for assinado (ver `docs/ASSINATURA-DE-CODIGO.md`), o Windows mostra o
aviso de "editor desconhecido" e é preciso clicar em **Mais informações → Executar assim mesmo**.
Isso não é defeito da instalação, é a falta do certificado.

### Deixar o arquivo disponível para baixar

O instalador tem cerca de 144 MB. Três caminhos, do mais simples ao mais completo:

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

O script `servico-windows.ps1` registra o SciAdv para iniciar no boot do Windows, sem precisar de
ninguém logado. Ele vem com o instalador, na pasta `resources` do SciAdv. Antes, abra o SciAdv uma
vez apontando para a pasta de dados, escolha **Servidor do escritório** e saia pelo ícone perto do
relógio:

```powershell
& "$env:LOCALAPPDATA\Programs\SciAdv\SciAdv.exe" --dados="C:\ProgramData\SciAdv"
```

Depois, no PowerShell **como Administrador**:

```powershell
# Instalar, e também atualizar depois de cada versão nova
powershell -ExecutionPolicy Bypass -File "$env:LOCALAPPDATA\Programs\SciAdv\resources\servico-windows.ps1" -Acao instalar -PastaDados "C:\ProgramData\SciAdv"

# Remover (os dados ficam)
powershell -ExecutionPolicy Bypass -File "$env:LOCALAPPDATA\Programs\SciAdv\resources\servico-windows.ps1" -Acao remover
```

Se o administrador for outra conta do Windows, troque `$env:LOCALAPPDATA` pelo caminho da pasta de
quem instalou o SciAdv (`C:\Users\<pessoa>\AppData\Local`).

Como o serviço fica:

- **Conta com pouco poder.** Roda como `LOCAL SERVICE`, e não como `SYSTEM`, que manda no computador
  inteiro. Se alguém explorasse uma falha do SciAdv pela rede, não ganharia o computador.
- **Programa protegido.** Roda de uma cópia em `C:\Program Files\SciAdv Servidor`, que só
  administrador altera. O SciAdv comum fica na pasta do usuário, onde qualquer programa poderia
  trocar o executável.
- **Dados protegidos.** Só administradores e o serviço abrem a pasta de dados. Antes, qualquer
  usuário do computador conseguia ler os arquivos do escritório em `C:\ProgramData`.
- **Volta sozinho.** Se cair, sobe de novo em até 5 minutos. Um erro na subida fica em
  `C:\ProgramData\SciAdv\logs\app.log`.
- **Não se atualiza sozinho.** Depois de instalar uma versão nova, rode o comando de instalar de novo.

**Quem já usava o serviço até a 0.9.7 deve rodar o comando de instalar de novo.** Até essa versão ele
rodava como `SYSTEM`, a partir da pasta do usuário, e o Windows o encerrava a cada 72 horas.

Se a cópia externa vai para uma **pasta de rede do domínio**, acrescente `-Conta NetworkService`: a
conta padrão entra na rede como anônima e a cópia falharia. Confira em Servidor e dados se a próxima
cópia deu certo.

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
