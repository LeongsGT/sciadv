# Briefing para o Antigravity: OCR, portal do cliente e app de celular

Você vai implementar três itens do backlog do SciAdv (`docs/BACKLOG.md`), em paralelo com outra
pessoa que está fazendo o bloco Financeiro (itens 87, 88 e 89) no branch `main`. Depois, o seu
trabalho será revisado e juntado ao `main`.

## Onde trabalhar

- Pasta: `C:\Users\carls\SciAdv-antigravity` (git worktree). **Não edite `C:\Users\carls\SciAdv`**:
  é a pasta do outro trabalho.
- Branch: `antigravity/ocr-portal-pwa`. Faça um commit por item, com mensagem em português.
  Pode dar push do branch. **Não** faça merge no `main`, não abra release, não crie tag.
- Antes de começar: `pnpm install` na raiz da pasta.
- **Não gere nem instale o instalador** (`electron-builder`, `montar-desktop`): só quando os 100
  itens estiverem prontos.

## Os três itens, nesta ordem

### 1. Item 80: OCR de documentos digitalizados

- Hoje, `apps/api/src/documentos/texto.ts` extrai o texto de PDF, docx, ODT e txt. PDF que é só
  imagem fica com status `sem_texto`. A extração roda em `documentos.service.ts`, junto da
  extração pendente.
- Faça o OCR (português) desses documentos e também de imagens (`image/png`, `image/jpeg`) para
  a busca dentro dos documentos.
- Sugestão: `tesseract.js` com o idioma `por`. O processamento precisa ser local, sem mandar o
  arquivo para fora: o app roda no computador do escritório, inclusive offline. Os dados de idioma
  precisam ir junto do app, sem baixar de CDN na hora. Se isso for inviável, explique no commit e
  deixe o OCR desligável por configuração.
- O OCR é lento: rode em segundo plano, como a extração pendente, e nunca dentro da requisição de
  upload.
- Status novo `ocr` (ou equivalente) no lugar de `sem_texto` quando der certo. Na tela do
  documento, mostre "Texto reconhecido por OCR".
- Teste e2e com uma imagem pequena gerada no próprio teste (texto conhecido) que depois é
  encontrada pela busca.

### 2. Item 94: portal do cliente para acompanhar o processo

- Página pública, fora do login do escritório, onde o cliente vê os **seus** processos:
  - número, classe e vara;
  - andamentos públicos;
  - próximas audiências;
  - documentos que o advogado marcou como "compartilhar com o cliente".
- Acesso por link com token longo e aleatório, gerado pelo advogado na ficha do cliente, com
  validade e com botão de revogar. Opcionalmente, um código de 6 dígitos enviado por e-mail
  (o envio de e-mail já existe em `apps/api/src/notificacoes`).
- **Segurança, o mais importante:**
  - nada com `sigilo_interno`;
  - nada de anotações internas, financeiro, prazos internos ou outros clientes;
  - token guardado só como hash (sha-256);
  - limite de tentativas;
  - cada acesso registrado na auditoria;
  - teste e2e provando que um token não enxerga processo de outro cliente nem de outro escritório.
- No web, rota fora do grupo `(principal)`, por exemplo `apps/web/src/app/portal/[token]`, com
  visual simples e legível no celular.

### 3. Item 15: app de celular (PWA) para notificações e consulta

- Manifest, ícones e service worker no `apps/web`, para dar para "instalar" no celular.
- Notificações web push dos alertas que já existem (`apps/api/src/alertas` e `notificacoes`),
  com chave VAPID gerada e guardada na configuração do escritório, nunca no código.
- Consulta rápida no celular: Meu dia, prazos, agenda.
- O service worker **não** pode guardar em cache respostas da API com dados de clientes. Pode
  guardar só arquivos estáticos.

## Como o projeto funciona (leia antes de codar)

- **Monorepo e dependências**
  - pnpm 11 com `minimumReleaseAge`: escolha versões publicadas há mais de 2 semanas.
  - Pacote que precise rodar script de instalação vai em `allowBuilds` no `pnpm-workspace.yaml`.
- **Web: Next.js 16**
  - `cacheComponents` ligado: use `connection()` em páginas dinâmicas.
  - Tipos `PageProps` e `RouteContext` vêm de `next typegen`.
  - Proxy em `proxy.ts`.
  - O lint proíbe:
    - JSX dentro de try/catch;
    - setState dentro de useEffect;
    - mudar o DOM dentro do componente;
    - exportar de `route.ts` o que não for handler.
- **API: NestJS 12 em ESM.**
- **Banco: PGlite**
  - **Uma conexão por vez:** nunca abra `comoSistema` ou `comEscritorio` dentro de outra conexão
    aberta. Também nunca chame serviço externo (e-mail, push) com a conexão aberta: leia, feche
    e depois chame.
  - RLS por escritório.
  - Papéis `sciadv_app` e `sciadv_worker`; o worker não lê `audit.logs`.
  - Funções `SECURITY DEFINER` quando precisar furar o RLS de forma controlada (o portal vai
    precisar).
- **Migrações:** `db/migrations`. A **0030 é do Financeiro** e a **0040 das Integrações**: use **0031 a 0039**.
  Rode `pnpm db:verificar`.
- **Auditoria:** `audit.evento(escritorio, usuario, acao, detalhe)` aceita uma lista fechada de
  ações; a versão mais recente está em `0041_acesso_plataforma.sql` (no main). Para ações novas, recrie a
  função na sua migração com a lista completa mais as suas.
- **Testes**
  - `apps/api/test/api.e2e.test.ts`, com ambiente falso em `test/ambiente.ts` (SMTP, DJEN,
    DataJud e Anthropic falsos).
  - Coloque os seus testes num `describe('ocr, portal e celular')` novo, logo antes de
    `describe('convite de usuário'`.
  - O teste roda o `dist/main.js`: faça `pnpm --filter @sciadv/api build` antes de `pnpm test`.
- **Tudo verde antes de cada commit:** `pnpm --filter @sciadv/prazos build`, `pnpm typecheck`,
  `pnpm lint`, `pnpm test` e `pnpm db:verificar`.
- **Textos da interface:** em português, simples, para advogado, sem jargão técnico.
- **Ao terminar cada item:** marque-o com ✅ no `docs/BACKLOG.md`. Exemplo:
  `80. ✅ **P2**: OCR ...`.

## Para evitar conflito com o Financeiro

O outro trabalho mexe em:

- `apps/api/src/financeiro/*`
- `apps/web/src/app/(principal)/financeiro/*`
- migração 0030

Não edite esses arquivos. Em arquivos compartilhados, faça mudanças pequenas e localizadas:

- `app.module.ts`
- `apps/web/src/lib/api.ts`
- o arquivo de testes e2e
- `BACKLOG.md`

## Ao terminar

Deixe no último commit um resumo:

- o que ficou pronto;
- o que não deu para fazer e por quê;
- dependências novas e suas versões;
- como testar na mão.
