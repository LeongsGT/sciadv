# 0007. Migrações imutáveis depois de publicadas

Situação: em vigor.

## Contexto

Cada escritório atualiza o app no seu ritmo. Um banco instalado já rodou o texto exato das migrações da versão dele. Se uma migração publicada for editada, o banco instalado e um banco novo ficam diferentes sem que ninguém perceba.

## Decisão

- **Migrações só crescem.** São aplicadas em ordem, uma vez, e registradas em `public.sciadv_migracoes`. Corrigir é criar uma migração nova.
- **Escrita repetível.** `create ... if not exists`, `drop ... if exists` antes de recriar.
- **Registro a cada release.** `db/scripts/registrar-versao.mjs` guarda o hash de cada arquivo do banco em `db/versoes/`.
- **Teste de atualização.** `db/tests/atualizacao.mjs` (backlog 202):
  - falha se um arquivo publicado mudar;
  - atualiza um banco de cada versão publicada, com dados, até a atual.
- **Demonstração apagada não volta.** Os arquivos de demonstração (`db/dev`) não rodam depois que o escritório apagou a demonstração.

## Consequências

**O que se ganha:**

- atualizar é seguro em qualquer versão de origem;
- o CI pega a edição acidental de uma migração antiga.

**O que se paga:**

- o histórico de migrações só cresce, e ler o schema atual pede olhar várias delas;
- erro numa migração publicada se corrige com outra migração, nunca editando.
