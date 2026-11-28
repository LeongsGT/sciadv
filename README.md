# SciAdv

Gestão jurídica para escritórios de 4 a 35 advogados: intimações, prazos, delegação e alertas.
Este repositório contém o MVP (Fase 1) descrito no PRD.

## Estrutura

```
apps/
  web/        Next.js 16 (App Router, Cache Components, Tailwind 4): Cockpit "Meu dia" e Processos
  api/        NestJS 12 (ESM): contexto de escritório, Cockpit, processos, cálculo de prazos
packages/
  prazos/     Motor de contagem de prazos (CPC/CLT/Juizados), TypeScript puro e testado
db/           Migrations PostgreSQL com RLS, seeds, dados de demonstração e servidor de dev
```

| Pacote | Depende de | Testes |
| --- | --- | --- |
| `@sciadv/prazos` | nada | 13 casos (vitest) |
| `@sciadv/api` | `@sciadv/prazos`, PostgreSQL | nenhum ainda; verificada por chamadas HTTP |
| `@sciadv/web` | API | build + typecheck + lint |
| `@sciadv/db` | PGlite | 32 verificações de RLS, sigilo, travas e auditoria |

## App de desktop (Windows)

O SciAdv é distribuído como app próprio do Windows: instalador `SciAdv-Setup-<versão>.exe` nas releases do GitHub, com janela, ícone e atalhos próprios, no mesmo formato do Sci Life Spectrum (Electron + electron-builder/NSIS). O app embute banco, API e web e não precisa de Node instalado. Os dados ficam em `%APPDATA%\SciAdv`.

Para gerar o instalador localmente:

```powershell
node scripts/montar-desktop.mjs
```

```powershell
Set-Location apps/desktop; node scripts/gerar-icone.mjs; .\node_modules\.bin\electron-builder --win --publish never
```

O `.exe` sai em `apps/desktop/release`. Na nuvem, toda tag `v*` gera e publica o instalador automaticamente (`.github/workflows/release.yml`).

## Rodar localmente

Pelo terminal: Node 22+ e pnpm 11. Com o lançador abaixo, nenhum requisito: ele baixa o que faltar. Não precisa de Docker.

### Com dois cliques (Windows)

Abra **`Iniciar SciAdv.cmd`** na raiz do projeto. Ele:

1. usa o Node 22+ instalado ou, se não houver, baixa uma cópia portátil oficial de nodejs.org (SHA-256 conferido, guardada em `%LOCALAPPDATA%\SciAdv\runtime`) e ativa o pnpm pelo corepack;
2. instala as dependências na primeira vez e cria os arquivos `.env` a partir dos exemplos;
3. encerra processos do SciAdv que tenham ficado abertos de uma execução anterior;
4. sobe banco, API e web e abre o navegador em `http://localhost:3000` quando estiver pronto.

Se o SciAdv já estiver rodando, ele só abre o navegador. Se outro programa estiver usando as portas 3000, 3001 ou 5433, ele avisa qual é e não mexe nele. Para encerrar, feche a janela. A lógica fica em `scripts/iniciar.ps1`.

### Pelo terminal

```powershell
pnpm install
```

```powershell
Copy-Item apps/api/.env.example apps/api/.env; Copy-Item apps/web/.env.example apps/web/.env.local
```

```powershell
pnpm dev
```

`pnpm dev` sobe três processos juntos:

- **Banco** em `localhost:5433`: PGlite (Postgres 17 em WASM) recriado a cada início com migrations, seeds e o escritório de demonstração de `db/dev/demo.sql`.
- **API** em `http://localhost:3001` (`GET /saude`, `GET /cockpit`, `GET /processos?busca=`, `POST /prazos/calcular`).
- **Web** em `http://localhost:3000`.

Para ver o sistema como outro usuário da demo, troque `SCIADV_DEV_USUARIO_ID` em `apps/web/.env.local` (os ids estão comentados no arquivo).

Outros comandos:

| Comando | O que faz |
| --- | --- |
| `pnpm test` | Testes do motor de prazos e verificação do banco |
| `pnpm typecheck` | TypeScript em todos os pacotes |
| `pnpm lint` | ESLint do web |
| `pnpm build` | Build de todos os pacotes |
| `pnpm db:verificar` | Só a verificação do schema |

## Como as peças se encaixam

- **Isolamento por escritório:** cada requisição da API abre uma transação, assume o papel `sciadv_app` e define `app.tenant_id` e `app.user_id` (`apps/api/src/banco/banco.service.ts`). A Row-Level Security do Postgres faz o resto. Detalhes em [db/README.md](db/README.md).
- **Prazos:** a API busca no banco os feriados e suspensões do tribunal (`ref.eventos_aplicaveis`) e chama o motor de `packages/prazos`, que devolve o vencimento, a memória de cálculo e os marcos D-4/D-2/D-1.
- **Web:** só Server Components buscam dados (`src/lib/api.ts`, marcado `server-only`). Com Cache Components ligado, toda busca sem cache fica dentro de `<Suspense>`.

## Provisório (não usar em produção)

- **Autenticação:** a API aceita `x-escritorio-id` e `x-usuario-id` por cabeçalho quando `AUTH_MODE=dev`, e se recusa a iniciar assim com `NODE_ENV=production`. O login real (e-mail/senha, Google/Microsoft, 2FA) é o próximo passo do M1.
- **Regras de prazo e calendário:** implementadas a partir do CPC, da CLT e da Lei 11.419, mas pendentes de validação por Legal Ops com a suíte de 300 casos.
- **Banco de dev:** o PGlite tem uma única sessão (`PG_POOL_MAX=1`). Para testar concorrência, use o `docker-compose.yml`.
