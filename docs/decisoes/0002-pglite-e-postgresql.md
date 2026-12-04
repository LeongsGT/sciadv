# 0002. Banco embutido (PGlite), com PostgreSQL como opção

Situação: em vigor.

## Contexto

O servidor do escritório é um computador comum. Instalar e manter um PostgreSQL à parte seria uma barreira para quem não tem TI. Ao mesmo tempo, o sistema precisa de recursos de banco de verdade:

- RLS, gatilhos de auditoria e funções;
- transações;
- busca por texto.

## Decisão

O banco padrão é o **PGlite**: o Postgres compilado para WebAssembly, rodando dentro do processo do banco do app (`db/scripts/servidor-dev.mjs`). Ele é o mesmo SQL e as mesmas migrações do PostgreSQL.

Para escritórios maiores, o **PostgreSQL** é uma opção (`SCIADV_POSTGRES_URL`, `docs/POSTGRES.md`). O CI roda a API inteira contra o PostgreSQL 18.

## Consequências

**O que se ganha:**

- a instalação é só o instalador;
- o banco é um diretório, fácil de copiar no backup;
- não há diferença de SQL entre as duas opções.

**O que se paga:**

- **Uma conexão por vez.**
  - A API usa `PG_POOL_MAX=1`.
  - Vale a regra de ouro: nunca abrir uma conexão dentro de outra, nem chamar a internet com a conexão aberta (`docs/ARQUITETURA.md`).
  - A medição com 20 pessoas ao mesmo tempo mostrou que esse é o limite prático (`docs/DESEMPENHO.md`): sem erros, mas com fila. Acima disso, PostgreSQL.
- **Duas formas de rodar para testar.** Por isso o CI tem o job `postgres`.
