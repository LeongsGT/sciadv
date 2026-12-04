# Como contribuir com o SciAdv

Guia rápido para quem vai mexer no código. Leia também:

- [docs/ARQUITETURA.md](docs/ARQUITETURA.md): como o sistema é montado e as armadilhas conhecidas;
- [docs/decisoes](docs/decisoes/README.md): por que é assim.

## Preparar

Requisitos: Node 22 ou mais novo e pnpm 11.

```powershell
pnpm install
```

```powershell
pnpm dev
```

`pnpm dev` sobe três coisas:

- o banco em memória, com a demonstração;
- a API;
- a web em http://localhost:3000.

Para entrar, use `helena@demo.sciadv.test` com a senha `sciadv123` (sócia). Há outras contas na tela de entrada.

## Antes de enviar

Os mesmos passos do CI:

| O quê | Comando |
|---|---|
| Tipos e lint | `pnpm typecheck` e `pnpm lint` |
| Todos os testes | `pnpm test` |
| Navegador (Playwright) | `pnpm --filter @sciadv/api build`, `pnpm --filter @sciadv/web build` e `pnpm --filter @sciadv/e2e e2e` |
| Código morto e dependências sem uso | `pnpm exec knip` |
| Cobertura (falha abaixo do piso) | `pnpm --filter @sciadv/prazos cobertura`, `pnpm --filter @sciadv/web exec vitest run --coverage`, `pnpm --filter @sciadv/api cobertura` |
| Mutação do motor de prazos | `pnpm --filter @sciadv/prazos mutacao` |

## Onde fica cada coisa

| Mudança | Onde |
|---|---|
| Tabela, coluna, política de acesso | migração nova em `db/migrations/` (nunca edite uma publicada) |
| Regra de negócio, rota, rotina | `apps/api/src/<área>/` |
| Tipo de resposta usado pela tela | `packages/contratos/src/index.ts` (e declare o retorno da rota com ele) |
| Chamada da API na interface | `apps/web/src/lib/api/<área>.ts` |
| Tela | `apps/web/src/app/(principal)/<tela>/page.tsx` |
| Formulário (Server Action) | `apps/web/src/app/acoes/<área>.ts` |
| Ajuda da tela | `apps/web/src/lib/ajuda-conteudo.ts` |
| Cálculo de prazo | `packages/prazos/src/` (com caso de referência e teste) |

## Regras da casa

- **Português na interface, nos nomes e nos comentários.** O texto da tela é para advogados: frases curtas e sem jargão técnico.
- **Tabela nova.** Precisa de:
  - RLS: `enable` e `force row level security`;
  - a política `isolamento_escritorio`;
  - os `grant` para `sciadv_app` e, se uma rotina usar, para `sciadv_worker`.
- **Uma conexão por vez.** Na API, nunca abra uma transação dentro de outra, nem chame a internet com a transação aberta: leia, feche, chame, grave.
- **Teste junto com a função.**
  - Rota nova ganha teste de ponta a ponta no arquivo `apps/api/test/e2e-<área>.test.ts` da área.
  - O teste cria os próprios dados: não conte com o que outro arquivo criou, porque os arquivos rodam em paralelo.
  - Tela nova entra na lista de acessibilidade (`apps/e2e/testes/acessibilidade.spec.ts`).
- **Dependência nova.**
  - Só versões com 2 semanas de publicadas.
  - Pacote com script de instalação precisa de `allowBuilds`.
  - Prefira não adicionar.
- **Commits:** mensagem em português, dizendo o que muda para quem usa.

## Release

Antes de criar a tag `vX.Y.Z`:

1. `node db/scripts/registrar-versao.mjs vX.Y.Z --atual` e faça commit de `db/versoes/vX.Y.Z.json`.
2. Acrescente a entrada da versão em `apps/web/src/lib/novidades.ts`.
3. Se o texto dos termos mudou, mude `TERMOS_VERSAO` em `apps/api/src/infra/implantacao.ts`.
