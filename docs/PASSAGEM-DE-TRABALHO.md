# Passagem de trabalho do SciAdv

Este documento existe para que **outra IA** (Antigravity, Gemini, Codex, outra sessão do Claude)
continue o trabalho sem o histórico da conversa em que o backlog foi sendo construído. Ele é
autossuficiente: leia a seção 1 inteira antes de escrever a primeira linha de código.

Escrito em 07/12/2026, com o repositório no commit `9366c50`.

---

## 1. O que você precisa saber antes de tocar no código

### 1.1 Regras do dono do projeto, não negociáveis

1. **Tudo em português**: código, nomes de variável, comentários, mensagens de erro, rótulos de
   tela, testes, documentação e mensagem de commit. As mensagens de erro são escritas **para o
   advogado ler**, não para o programador: dizem o que aconteceu e o que fazer.
2. **Não gere nem instale o instalador** até o backlog inteiro estar ✅. Existe um item só para
   isso (101, no `docs/BACKLOG-2.md`) e ele é o último de todos.
3. **Nunca afirme número, prazo ou regra jurídica que não se possa verificar.** Se a base não
   sustenta o cálculo, o sistema diz que não tem base — não devolve um número inventado. Tabela de
   referência (custas, honorários da OAB, faixas do IRPF) nasce vazia ou só com valor publicamente
   verificável. Isto já foi violado e corrigido várias vezes; é a regra mais importante do produto.
4. **Pacote novo só se foi publicado há mais de duas semanas** (o `pnpm` impõe por
   `minimumReleaseAge`). Em geral: não acrescente dependência; este projeto escreve utilitário à
   mão de propósito (zip, CRC32, PNG, medida de imagem).
5. **Não mexa nos PRs do Dependabot** (#1 a #3) sem o dono.
6. Toda mensagem de commit termina com:
   `Co-Authored-By: Claude Opus 5 <noreply@anthropic.com>`
   (troque pelo seu próprio crédito se você não é o Claude — mas **mantenha** uma linha de crédito).

### 1.2 O repositório

Monorepo `pnpm` em `C:\Users\carls\SciAdv`:

| Pasta | O que é |
|---|---|
| `apps/api` | NestJS 12, ESM. Toda a regra de negócio e o SQL. |
| `apps/web` | Next.js 16, App Router, Server Components e Server Actions, `cacheComponents`. |
| `apps/e2e` | Playwright: testes de navegador contra a API e a web de produção. |
| `apps/desktop` | empacotamento para Windows. |
| `packages/contratos` | tipos compartilhados entre API e web. |
| `packages/prazos` | cálculo de prazo (puro, 89 testes). |
| `db/` | migrações numeradas, seeds e dados de demonstração. A última é `0069_documentos_protocolo.sql`. |
| `docs/` | `ARQUITETURA.md` (leia a seção "Armadilhas conhecidas"), `BACKLOG*.md`. |

### 1.3 O padrão de um módulo novo na API

Três arquivos por assunto:

- **`X.ts` puro** — as regras, sem NestJS e sem `pg`. É onde vão os cálculos, e é o que se testa em
  unidade. Exemplos bons: `apps/api/src/processos/carimbo.ts`,
  `apps/api/src/modelos/blocos.ts`, `apps/api/src/financeiro/financeiro4.ts`.
- **`X.controller.ts`** — HTTP, validação e SQL. `@Controller('assunto')`,
  `@UseGuards(ContextoGuard)`, `BancoService` no construtor, comentário de bloco no topo citando o
  número do item do backlog.
- **`X.service.ts`** — só quando há trabalho fora da requisição (rotina, e-mail, serviço externo).

**Registre o controller em `apps/api/src/app.module.ts`** (lista explícita de `controllers` e
`providers`). O Nest **não** descobre controller sozinho neste projeto: sem o registro, todo
endpoint responde 404 e o teste não prova nada.

Acesso a dados:
- Na requisição: `this.banco.comEscritorio(ctx, async (c) => ...)`, com
  `@Contexto() ctx: ContextoRequisicao`. **Nunca** filtre `escritorio_id` à mão — a RLS faz isso.
- Fora da requisição (rotina): `this.banco.comoSistema((c) => ...)`, que **atravessa** a RLS. Use
  só quando a tarefa é mesmo entre escritórios, e filtre pela coluna da própria linha.
- Permissão extra: `await exigirPermissao(c, 'financeiro' | 'relatorios' | 'configuracoes' | ..., 'mensagem ao usuário')`
  de `../seguranca/senha.js`. Papel de gestão: `exigirGestor(papel)` de `../auth/contexto.js`.

Validação: helpers de `apps/api/src/validacao.ts`. **Confira as assinaturas antes de usar** (já
custaram retrabalho nesta sessão):

```ts
texto(v, 'o campo', { obrigatorio = true, max = 2000 })   // devolve string | null; corta espaços
uuid(v, 'o campo', { obrigatorio = true })
data(v, 'o campo', { obrigatorio = true })
umDe(v, 'o campo', ['a', 'b'] as const, { obrigatorio = true })  // o NOME vem antes das opções
```

Não existe opção `opcional`; é `obrigatorio: false`.

Arquivos: `guardarArquivo(escritorioId, corpo, 'o que é')` de `apps/api/src/arquivos.ts` recebe o
corpo com `arquivoNome`, `arquivoBase64` e `mime`, e devolve `{ nome, chave, mime, tamanho, sha256 }`.
Leitura: `lerArquivo(chave)`. Tudo cifrado em disco com AES-256-GCM.

### 1.4 O padrão de uma tela nova na web

- Cliente: `apps/web/src/lib/api/<assunto>.ts`, usando `chamar` de `./nucleo`, com as interfaces do
  payload e um objeto exportado. **Registre** em `apps/web/src/lib/api/index.ts` (import + spread),
  e reexporte **só** os tipos que alguma tela importa — o `knip` reprova tipo reexportado sem uso.
- Ações: `apps/web/src/app/acoes/<assunto>.ts` com `'use server'`, helpers `tentar`, `txt` e o tipo
  `Estado` de `./_apoio`, chamando `api.*`, depois `refresh()` de `next/cache`, devolvendo
  `{ ok: 'mensagem que conta o que aconteceu' }`. Registre com `export * from './<assunto>'` em
  `apps/web/src/app/acoes/index.ts`.
- Tela: `apps/web/src/app/(principal)/<assunto>/page.tsx`, abas por `searchParams` (`?aba=`),
  `<Suspense fallback={<Carregando />}>`, estados de `@/components/estado`, formulários com
  `FormAcao` de `@/components/formularios`, classes `campo` e `rotuloCampo` de `@/lib/estilos`.
  Molde bom e recente: `apps/web/src/app/(principal)/arquivo-fisico/page.tsx`.
- Menu: array `navegacao` em `apps/web/src/app/(principal)/layout.tsx`.
- Ajuda da tela (F1): acrescente a entrada em `apps/web/src/lib/ajuda-conteudo.ts`, **do caminho
  mais específico para o mais geral**.
- Novidades da versão: `apps/web/src/lib/novidades.ts`.

### 1.5 Armadilhas que já custaram tempo neste projeto

**Banco**

- **RLS: `WITH CHECK` não protege `DELETE`.** Quem manda no `DELETE` é o `USING`; `WITH CHECK` só
  vale para `INSERT` e `UPDATE`. Se a política de gestão tem `using (true)`, qualquer papel apaga a
  linha. A correção é uma política `as restrictive for delete` **separada** — separada porque um
  `using` restritivo geral tiraria também o `SELECT`. Veja o fim de `0069_documentos_protocolo.sql`.
- **Chave estrangeira entre tabelas de inquilino é composta**: `(escritorio_id, x)` apontando para
  um alvo que tenha `unique (escritorio_id, id)`. Uma FK simples aceita o id de **outro escritório**
  e fura o isolamento. Já aconteceu.
- `unique nulls not distinct (colunas)` — a palavra-chave vem **antes** da lista.
- `audit.evento()` tem **lista fechada** de ações, reescrita a cada migração (a versão vigente está
  no fim de `0069`). Ação nova exige recriar a função com a lista inteira + o nome novo, senão
  estoura `Evento de auditoria desconhecido`.
- `app.alertas.tipo` é texto livre — alerta novo não precisa de migração.
- `gen_random_bytes` **não existe** (sem pgcrypto). Use `gen_random_uuid()`.
- `current_date + $1` sem cast estoura no PGlite: escreva `current_date + $1::int`.
- `jsonb` **reordena as chaves** do objeto. Comparar `JSON.stringify` de um jsonb lido com um objeto
  novo nunca fecha; ordene as chaves antes de qualquer hash.
- `cifrar`/`decifrar` (`apps/api/src/cifra.ts`) recebem e devolvem **texto**, não `Buffer`; a coluna
  cifrada é `text`.
- Funções do schema `portal` (páginas abertas) rodam por `comoSistema` → papel `sciadv_worker`.
  Precisam de `grant usage on schema portal` **e** `grant execute` para `sciadv_app` **e**
  `sciadv_worker`.
- O banco local (PGlite) aceita **uma conexão por vez** (`PG_POOL_MAX=1`).
- **Filial não é tabela**: no SciAdv a filial é outro escritório do mesmo grupo, e a RLS já separa.

**Web e testes**

- Regra de lint `react-hooks/error-boundaries`: **não construa JSX dentro de `try`/`catch`**. Faça o
  `await` no try e devolva o JSX fora, ou deixe o erro subir para `(principal)/error.tsx`.
- `FormAcao` **exige** `children`: botão sem campos usa `<FormAcao ...>{null}</FormAcao>`.
- Em `bg-destaque` e `bg-critico` o texto é `text-superficie`, **não** `text-white` (contraste
  reprova no tema escuro).
- Ler armazenamento do navegador no inicializador de `useState` dá erro de hidratação; `setState`
  em efeito é reprovado pelo compilador do React. O jeito certo é `useSyncExternalStore` com
  `getServerSnapshot`.
- Moeda em pt-BR usa **espaço não separável**: expressão regular com espaço normal não casa.
- `semTour(page)` é chamada em cerca de cem telas na varredura de acessibilidade. **Nunca** ponha
  espera dentro dela: estoura o orçamento de tempo da varredura inteira.
- O tour é marca de uso por usuário no servidor: um teste que precise dele tem de reabri-lo por
  F1 → "Refazer o tour".
- Teste e2e da API sobe `dist/main.js`: rode `nest build` antes, senão dá 404 em tudo.
- **Não rode `nest build` enquanto um Playwright está rodando** — você quebra o build que ele usa.

---

## 2. O estado real, medido no commit `9366c50`

| Arquivo | Itens | ✅ feitos | 🟡 parciais | pendentes |
|---|---|---|---|---|
| `docs/BACKLOG.md` | 100 | 100 | 0 | 0 |
| `docs/BACKLOG-2.md` | 100 | 78 | 21 | **1** |
| `docs/BACKLOG-3.md` | 101 | 86 | 8 | **7** |
| `docs/BACKLOG-4.md` | 200 | 99 | 22 | **79** |
| **total** | **501** | **363** | **51** | **87** |

Verificação de hoje, toda verde: 861 testes de API (cobertura 93,0% de linhas), 89 de prazos, 65 de
navegador, `db:verificar`, lint, knip, tipos e build. Sete jobs de CI verdes.

**O 🟡 é uma marca honesta**, não um rascunho: significa que a parte que o SciAdv consegue fazer
está feita e testada, e o que falta depende de algo fora dele (credenciamento em tribunal, conta de
desenvolvedor, homologação em órgão). Cada 🟡 traz entre parênteses o que exatamente falta. **Não
"termine" um 🟡 inventando o que falta.**

---

## 2.1 Quadro de distribuição: quem pega o quê

Os pacotes estão descritos na seção 4. Este quadro é a ordem e o paralelismo recomendados.

| Ordem | Pacote | Itens | Esforço | Pode correr junto com | Precisa de reconhecimento antes? |
|---|---|---|---|---|---|
| 1 | **B — Blocos de modelo** | 430 | pequeno | qualquer um | não, está mapeado |
| 2 | **A — Assinatura** | 419, 420 | grande | F, G | não, está mapeado |
| 3 | **C — Integridade e lixeira** | 427, 428, 429, 433, 434 | grande | F | não, está mapeado |
| 4 | **E — Jurimetria** | 435–439, 446 | grande | F, H | não, está mapeado |
| 5 | **F — Interface** | 449–466 | médio, divisível | todos | só 449 e 450 estão mapeados |
| 6 | **G — Importadores** | 467–476 | grande | F, H | sim, e precisa de arquivo real de exemplo |
| 7 | **H — Servidor** | 477–488 | grande | F, G | sim |
| 8 | **I — Licença** | 489–500 | médio | F | sim |
| 9 | **D — OCR melhor** | 426 | risco alto | — | 🟡 feito: busca na foto e tabela; endireitamento até ~3° (ver o item 426) |
| 10 | **J — Instalador** | 101 | — | nada | só com o dono, e por último |

**Comece pelo B.** É o único em que o trabalho difícil já está feito e testado, e falta só integrar
— serve para a IA nova aprender as convenções do projeto num commit pequeno e de pouco risco.

### Regras de convivência entre várias IAs

Se mais de uma estiver trabalhando ao mesmo tempo:

1. **Uma migração por vez.** O arquivo é único e sequencial. Quem precisar de tabela nova avisa e
   escreve sozinho; os outros esperam ou trabalham sem banco.
2. **Quatro arquivos são gargalo** e devem ser editados por uma IA só, de cada vez:
   `apps/api/src/app.module.ts`, `apps/web/src/lib/api/index.ts`,
   `apps/web/src/app/acoes/index.ts` e `apps/web/src/app/(principal)/layout.tsx`.
   Se o combinado for "não toque nesses", então **quem coordena** faz o registro — e saiba que **sem
   o registro no `app.module.ts` todo endpoint responde 404 e os testes não provam nada**. Dar as
   duas instruções juntas ("não toque" + "deixe os testes passando") é contradição; resolva antes.
3. **Nunca dois `nest build` ou um build durante um Playwright.** Eles disputam o mesmo `dist/` e o
   resultado é falha que parece bug do código.
4. Cada IA fica nos **seus** arquivos. Dividir por item do backlog, não por camada.

### Como escrever a tarefa para outra IA

O que funcionou melhor nesta sessão, e vale copiar:

- Dê o **contexto que você já levantou** (tabelas, arquivos, armadilhas) em vez de mandar
  descobrir. Economiza turno e evita que ela refaça a sua investigação com menos informação.
- Dê **o contrato exato** quando for um módulo puro: as assinaturas das funções, o que cada campo
  significa, e as regras que precisam estar cobertas por teste.
- Liste **os arquivos que ela pode criar ou editar, e só esses.**
- Termine sempre com: *"diga onde esta especificação está errada ou ambígua, e o que ficou de fora —
  quero saber, não quero que você contorne em silêncio"*. Foi isso que devolveu os melhores achados.
- Para revisão, **não dê a sua conclusão junto do código.** Pedir "revise esta implementação, que
  está pronta" devolve concordância. Pedir "procure defeitos; se não achar num arquivo, diga isso"
  devolve defeitos.

---

## 3. O que nenhuma IA resolve (precisa de ato do dono)

Não gaste turno nestes. Eles estão travados por cadastro, contrato ou credenciamento:

| Item | Trava |
|---|---|
| 232 | Domicílio Judicial Eletrônico: credenciamento no CNJ |
| 287 | PJe pelo MNI: credenciamento do sistema no tribunal + certificado do advogado |
| 282, 285 | Agenda e Drive do Google/Microsoft: registrar o SciAdv como aplicativo |
| 300 | App nas lojas: contas de desenvolvedor Google Play e Apple |
| 401 | Open Finance: ser instituição participante registrada no Banco Central |
| 408 | NFS-e: cada prefeitura tem um webservice próprio; precisa dos dados do município |
| 419 (parte A3) | Token/smartcard fica na máquina da pessoa; não há como assinar com A3 do lado do servidor |
| 101, 491, 496, 500 | Instalador final, cobrança do próprio produto, página pública, contrato e SLA |

Quando a tarefa toca um destes, o certo é **entregar o que é possível e marcar 🟡 dizendo a trava**.

---

## 4. Os pacotes de trabalho

Em ordem de prioridade. Cada pacote cabe num commit. **Um pacote por vez**: a migração é um arquivo
só e as tabelas se cruzam; duas IAs escrevendo ao mesmo tempo se atropelam.

### Pacote A — Assinatura própria e ICP-Brasil (itens 419 e 420) · P1

**O que já existe** (não reconstrua):
- `apps/api/src/documentos/icp.ts`: `lerCertificado(pfx, senha)` e `assinarPdf()` com A1 `.pfx` e
  PAdES básico (`ETSI.CAdES.detached`), via `@signpdf/signpdf` + `@signpdf/signer-p12`. Endpoint
  `POST documento/:id/assinar-icp` em `apps/api/src/documentos/acervo.controller.ts`.
- Assinatura por serviço de fora (ZapSign): `apps/api/src/documentos/zapsign.ts` e
  `assinaturas.ts`; tabela `app.assinaturas` com `provedor in ('zapsign','manual','sciadv')`.
- **A migração `0069` já criou o schema do 420**: `app.assinatura_signatarios` (um link por
  signatário, com `token_hash`, `expira_em`, `estado`, `ip`, `agente`, `sha256_assinado`, `rubrica`)
  e `app.validacoes_documento` (código público `XXXX-XXXX-XXXX`, `sha256`, `conferencias`,
  `revogado_em`). Os eventos `documento_assinado_sciadv`, `documento_validado` e
  `assinatura_recusada` já estão liberados em `audit.evento`.

**O que falta fazer**:
1. Funções no schema `portal` para a página aberta: abrir a assinatura pelo hash do token, registrar
   o aceite e conferir o código de validação. Siga **exatamente** o padrão de
   `db/migrations/0043_ocr_portal_celular.sql` (`portal.link`, `portal.dados`, `portal.documento`):
   `security definer`, `set search_path = pg_catalog, app`, `revoke all from public`,
   `grant execute` para `sciadv_app` **e** `sciadv_worker`.
2. API: criar a assinatura própria (gera um token por signatário, devolve o link **uma única vez**),
   a página aberta de assinar (sem `ContextoGuard`, por `banco.semEscritorio`), e a de validar.
   Força bruta: `EstadoService` com `bloqueio`/`falha`, como em
   `apps/api/src/clientes/portal.controller.ts`.
3. Ao assinar, grave a **prova do ato**: IP, agente, data e o `sha256` do PDF naquele momento. A
   restrição do banco já exige o hash quando o estado é `assinado` — assinatura sem o hash do
   documento não prova nada, porque o PDF pode ter mudado depois.
4. Páginas web fora de `(principal)`: `assinar/[token]` e `validar/[codigo]`, com
   `robots: { index: false, follow: false }`. Molde: `apps/web/src/app/portal/[token]/page.tsx`.
5. Para o 419, o que é possível de verdade: **carimbo do tempo** (TSA) e, principalmente,
   **verificação** de PDF assinado, que hoje não existe (só há criação). A3 fica 🟡 com a trava
   escrita.

**Cuidados**: o token nunca é guardado, só o `sha256` dele. A página de validação mostra o
**mínimo** — se mostrasse o documento, o código virava um link de acesso ao acervo. O campo
`mostrar_signatarios` da tabela existe para o escritório decidir isso.

**Pronto quando**: assinar pelo link funciona ponta a ponta no teste e2e, a validação pública
confere e **recusa** documento alterado, o axe passa nas duas páginas abertas, e os itens 419 (🟡) e
420 (✅) estão marcados no backlog com a nota entre parênteses.

### Pacote B — Blocos de modelo (item 430) · P2 · **o mais barato de todos**

`apps/api/src/modelos/blocos.ts` **já está escrito e testado** (28 testes, com ciclo, profundidade,
teto de tamanho e marca visível de bloco faltante). Falta só:

1. Migração com a tabela de blocos (`nome` único por escritório, `conteudo`), RLS no padrão.
2. Chamar `resolverBlocos` em `apps/api/src/modelos/preencher.ts` **antes** de `resolverCondicoes` e
   de `preencher` — um bloco pode conter `{{cliente.nome}}`, que o motor de campos resolve depois.
   Some os `erros`/`faltando` das duas etapas para a tela.
3. Acrescentar `escritorio.endereco` à lista `CAMPOS` de `preencher.ts` (hoje não existe, e é
   justamente o exemplo do item: "mudar o endereço num lugar e valer em todos os modelos").
4. CRUD de blocos e a tela, com `ondeUsado` avisando antes de apagar bloco em uso.

**Pronto quando**: trocar o endereço num bloco muda todos os modelos que o citam, e apagar um bloco
em uso avisa onde ele é usado.

### Pacote C — Integridade, lixeira, duplicados, exportação e link com senha (427, 428, 429, 433, 434) · P2

**427 — conferência de integridade dos arquivos.** `app.documentos.sha256` **já existe desde a
primeira migração**. Falta só a rotina que relê o arquivo e compara. Molde pronto:
`OperacaoService.integridade()` em `apps/api/src/infra/operacao.ts` (semanal, guarda o resultado,
avisa os sócios por `avisarSocios`). Registre em `ROTINAS` (`apps/api/src/infra/rotinas.service.ts`)
e dispare no vigia (`apps/api/src/alertas/vigia.service.ts`). Note que a tag do AES-GCM já detecta
corrupção na decifragem, mas hoje a falha é atribuída a "chave errada" em `arquivos.ts` — distinga
as duas coisas.

**428 — lixeira.** O estado atual, por tabela:
- `app.documentos`: já tem `excluido_em`/`excluido_por` e todas as consultas filtram. Falta **prazo
  de guarda** e **restaurar**.
- `app.lancamentos`: tem `cancelado_em`, que é outra coisa (cancelar não é apagar por engano).
- `app.processos` e `app.pessoas`: **não têm nem a ação de apagar**. Precisam de
  `excluido_em`/`excluido_por` novos, mais o filtro em todas as consultas que já existem.

**A decisão de projeto já está tomada: lixeira por coluna, não por tabela com a linha em `jsonb`.**
Coluna mantém as chaves estrangeiras e a RLS; o jsonb perderia as duas. Não refaça essa escolha.

**429 — duplicados.** Nada existe. Mesclar cliente ou processo sem perder histórico mexe em muitas
chaves estrangeiras: levante **todas** as tabelas que apontam para `app.pessoas` e `app.processos`
antes de desenhar. A mesclagem tem de ser registrada em auditoria e, de preferência, reversível.

**433 — exportação de um processo.** Reaproveite `ZipEmDisco`
(`apps/api/src/exportacao/zip-em-disco.ts`, utilitário próprio, sem dependência) e o padrão de
`apps/api/src/exportacao/exportacao.controller.ts`. O parente mais próximo é o pacote de protocolo
em `apps/api/src/processos/visoes.controller.ts`. **Atenção à lista `FORA`** desse controller: há um
teste que falha se qualquer `dados/config_*` entrar no zip, porque essas tabelas guardam credencial.

**434 — link de documento com prazo e senha.** O padrão de token já existe (portal do cliente, canal
de denúncia): `randomBytes(32).toString('base64url')`, guardado só como `sha256`, com `expira_em` e
`revogado_em`. A senha usa `scrypt` — veja `conferirSenha` em `apps/api/src/auth/token.ts`. Registre
quem abriu. Não existe hoje link por documento avulso nem link com senha.

### Pacote D — OCR melhor (item 426) · P2 · **risco alto, deixe para depois**

Hoje: `apps/api/src/documentos/ocr.ts` usa **tesseract.js em WebAssembly, local**, e devolve
**só texto plano**. Não há caixa, `hocr`, nem coordenada guardada.

O item pede três coisas de dificuldade muito diferente:
- *busca achando dentro da foto*: viável — peça `blocks`/`hocr` ao tesseract e guarde a posição.
- *tabela reconhecida como tabela*: viável a partir das caixas, com heurística de colunas.
- *documento torto endireitado*: **aqui está o risco.** Exige biblioteca de imagem, e este projeto
  **não tem nenhuma** — tudo é feito à mão em `Buffer` (o PNG é montado com deflate e CRC32
  próprios). Acrescentar dependência colide com a regra 4 da seção 1.1.

Recomendação: entregue os dois primeiros e marque 426 como 🟡 dizendo que o endireitamento exigiria
biblioteca de imagem. **Não** force uma rotação caseira sem medir o resultado.

### Pacote E — Jurimetria (435 a 439, e 446) · P1

**Metade do 435 já existe.** Leia antes de desenhar:
- `app.processo_fases` (`db/migrations/0059_indicadores.sql`): histórico de fase com gatilho que
  fecha uma e abre a outra. **O histórico dos processos antigos é sintético** (o backfill usou
  `atualizado_em`), então o início daquelas linhas é falso.
- `apps/api/src/relatorios/indicadores.controller.ts`: `GET relatorios/fases` (média e mediana por
  fase) e `GET relatorios/jurimetria` (tempo até a sentença por vara e tribunal, com média, mediana,
  menor e maior). **Falta** cruzar vara × classe de ação × fase, e um critério de amostra mínima.

**Dois problemas de dados que você precisa encarar de frente:**

1. **Não existe base externa.** O item pede "o que o escritório viveu **e** o que o DataJud mostra",
   mas o DataJud é consultado processo a processo pelo número CNJ, só dos processos do próprio
   escritório (`apps/api/src/andamentos/datajud.ts`). "O que o DataJud mostra" hoje é a mesma
   amostra, só com os movimentos oficiais em vez da fase digitada. A API do CNJ **permitiria**
   consulta agregada por órgão e classe; isso não está implementado. Ou você constrói essa consulta
   (e testa contra o servidor falso do ambiente de teste), ou marca 🟡 com a limitação escrita.
   **Não apresente a amostra própria como se fosse base externa.**
2. **`dataAjuizamento` vem do DataJud e está sendo descartado.** Não existe coluna de data de
   distribuição em `app.processos`, e hoje a "entrada" é a data em que o escritório cadastrou o
   processo. Gravar esse campo é barato e conserta a base de **qualquer** medição de tempo — faça
   isso primeiro, em `apps/api/src/andamentos/andamentos.service.ts`.

**E a demonstração não sustenta estatística**: `db/dev/demo.sql` tem **4 processos**, nenhum
andamento, nenhum encerrado. A tela nasceria vazia. Para o pacote ser demonstrável, acrescente
seeds com processos encerrados e andamentos espalhados no tempo — e o histórico de fase tem de ser
**inserido direto** em `app.processo_fases`, porque o gatilho sempre usa `now()`.

Para 437 e 438 (chance de êxito e valor esperado), a regra 3 da seção 1.1 manda: mostre o
**intervalo** e **quantos casos** sustentam o número, e diga que não há base quando a amostra é
pequena. Um número solto aqui é o pior resultado possível — o advogado decide se pega a causa com
base nele.

### Pacote F — Interface e produtividade (449 a 466) · P0 e P1 · 18 itens

Os dois P0 são os mais valiosos do backlog inteiro em relação ao esforço — e **menores do que o
texto do backlog sugere**, porque boa parte já está feita. Conferi no código:

- **449, busca única.** A paleta de comando **já existe**: `apps/web/src/components/comando.tsx`
  (atalho de teclado, lista de atalhos de tela) chamando `buscarGlobal` em
  `apps/web/src/app/acoes/configuracoes.ts:95`. Hoje ela varre **cliente, processo e tarefa**, mais
  os atalhos de tela. O item pede seis tipos, então **faltam três: prazo, documento e pessoa**
  (contato). Documento já tem busca por conteúdo (`GET documentos/busca`, `tsvector` na coluna
  `busca`), então é ligar. **Não reescreva a paleta** — acrescente as três fontes a `buscarGlobal`,
  com limite por tipo como os que já estão lá, e cuide para o `Promise.all` não ficar lento (hoje
  ele já busca `api.tarefas('todas')` e filtra no cliente, o que não escala; vale um endpoint de
  busca no servidor).
- **450, atalhos de teclado.** A agenda já tem os seus (T, ←, →, D, S, M, A, N) e a paleta já tem o
  dela. Falta o conjunto global e **a lista na tela**, que é metade do item: atalho que ninguém
  descobre não existe.

Os outros (desfazer, edição em massa, filtros salvos, tela cheia de leitura, rascunho que não se
perde, modo leve, acessibilidade AA em **todas** as telas) são independentes entre si — bons para
dividir entre várias IAs, **desde que cada uma fique em arquivos distintos**. O 455 (marca do
escritório no app) reaproveita o timbre que acabou de ser feito: `apps/web/src/components/timbre.tsx`
e a tabela `app.timbre`.

**Os demais itens deste pacote eu não mapeei**: faça o reconhecimento antes de desenhar, como em
449 e 450, porque a chance de a base já existir é alta.

### Pacote G — Importadores e implantação (467 a 476) · P0 e P1

Dois P0 (Astrea, Projuris/ADVBOX). **Já existe mais do que parece**, conferido no código:
`apps/api/src/equipe/importar-outros.controller.ts` (importar de outros sistemas, com `lerTabela` e
`lerZip`), `apps/api/src/clientes/importar.controller.ts` e `importacao.ts`, mais as telas
`(principal)/clientes/importar` e `(principal)/processos/importar`. Leia os três antes de escrever
qualquer coisa: o caminho de ler planilha, conferir a prévia e gravar já está pronto.

O item 470 pede conferência da importação, o 471 um ensaio que não grava nada, e o 475 desfazer a
importação inteira — desenhe os três **juntos** com os importadores, não depois.

**Este pacote depende de ter em mão o formato de exportação de cada sistema.** Sem um arquivo real
de exemplo, o mapeamento de campos é chute. Peça o arquivo ao dono antes de começar.

### Pacote H — Servidor e operação (477 a 488) · P1

Serviço do Windows, terminal remoto, segunda cópia externa em outro provedor, troca de servidor
guiada, suporte remoto autorizado pelo sócio. Há bastante base: `apps/api/src/infra/`
(`operacao.ts`, `copia-externa`, `anexos-nuvem`), a tela `/servidor` e o painel de rotinas.
**Precisa de reconhecimento.** Cuidado: várias dessas tarefas tocam o empacotamento em
`apps/desktop`, e **o item 101 proíbe gerar o instalador** — implemente e teste sem gerar.

### Pacote I — Licença e lado comercial (489 a 500) · P0 e P1

Licença e assentos, ativação sem internet permanente, painel do operador, recursos por plano,
telemetria opcional. Os dois P0 (489, 490) são pré-requisito de qualquer venda. 491, 496 e 500
dependem do dono (seção 3). **Precisa de reconhecimento.**

### Pacote J — O instalador (item 101) · P0 · **por último, e só com o dono**

Regra explícita do dono: **só quando todo o backlog estiver ✅.** Quando chegar a hora, desinstale a
versão anterior antes de instalar a nova.

---

## 5. Como verificar antes de entregar

Rode, nesta ordem, e **tudo** tem de passar:

```
pnpm db:verificar
pnpm --filter @sciadv/api run cobertura      # suíte completa + portão de cobertura (~3 min)
pnpm --filter @sciadv/prazos test
pnpm -r run typecheck
pnpm lint
pnpm knip
pnpm --filter @sciadv/web run build
pnpm --filter @sciadv/api exec nest build
pnpm --filter @sciadv/e2e exec playwright test   # ~9 min, inclui a varredura de acessibilidade
```

Toda tela nova entra na lista `TELAS` de `apps/e2e/testes/acessibilidade.spec.ts` (ela analisa com o
axe nos temas claro e escuro, e reprova violação `serious` ou `critical`).

**Teste afirma o que a regra quer dizer, não a última chamada de função.** E conferência de tela é
no **estado em que a tela fica**, não na mensagem da ação: a tela se redesenha e a mensagem passa.

Se um teste falhar por problema real da tela ou da API, **não afrouxe o teste para ele passar** —
conserte o problema ou relate.

---

## 6. Como fechar o trabalho

1. Marque o item no backlog: `✅` quando está inteiro, `🟡` quando falta algo que depende de fora —
   e nos dois casos escreva **entre parênteses** o que foi feito e, no 🟡, exatamente o que falta e
   por quê.
2. Documente as decisões em `docs/ARQUITETURA.md`, na seção da área. Escreva o **porquê**, não o
   quê: "a procuração vencida é calculada e não rotulada, porque um gatilho noturno apagaria o
   motivo pelo qual ela saiu de vigente".
3. Acrescente a ajuda da tela (`ajuda-conteudo.ts`) e a linha de novidades (`novidades.ts`).
4. Commit em português, explicando as decisões e **o que ficou de fora**. Termine com a linha de
   crédito (seção 1.1, regra 6).
5. Depois do push, acompanhe o CI (`gh run list`, `gh run view <id> --json jobs`). São sete jobs:
   `postgres`, `verificar` (ubuntu e windows), `navegador` (ubuntu e windows), `docker`, `qualidade`.

---

## 7. Uma nota sobre como este trabalho rende melhor

Duas coisas aprendidas nesta sessão, que valem mais que qualquer detalhe técnico acima:

**A revisão só serve se for independente.** O que pegou os três defeitos graves do último commit foi
entregar a um revisor **o código e não a conclusão de quem o escreveu**. Um dos defeitos era o item
431 não funcionar: a tabela, a tela e o cadastro existiam, mas nenhum chamador passava o padrão ao
gerador de PDF, e o item estava a ponto de ser marcado como pronto. Se o pedido tivesse sido
"revise esta implementação, que está pronta", a resposta teria sido concordância.

**Peça que contestem a especificação.** Os melhores achados vieram de pedir explicitamente: "diga
onde esta especificação está errada ou ambígua; quero saber, não quero que você contorne em
silêncio". Isso devolveu, entre outras coisas, que a lista de poderes do art. 105 do CPC tem dez
itens e não sete — num produto jurídico, afirmar o contrário seria dizer o que a lei não diz.
