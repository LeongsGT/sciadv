# SciAdv com PostgreSQL

O SciAdv vem com um banco embutido (PGlite), que não precisa de instalação e serve bem a escritórios
pequenos. Ele atende **uma conexão por vez**. Com muita gente usando ao mesmo tempo, mais as rotinas
de fundo (captura, OCR, cobranças), as telas podem ficar lentas. Nesse caso, use um **PostgreSQL de
verdade**. O código e as migrações são os mesmos; muda só a conexão (backlog 123).

## Requisitos

- PostgreSQL 15 ou mais novo. O CI testa a API inteira com a versão 18, a mesma do banco embutido.
- Um banco vazio só para o SciAdv, por exemplo `sciadv`.
- Na primeira instalação, o usuário da conexão precisa ser **superusuário**. As migrações criam os
  papéis `sciadv_app` e `sciadv_worker`, e o segundo tem `BYPASSRLS`. Se o administrador preferir
  criar os papéis antes, o usuário precisa ser membro dos dois:

  ```sql
  create role sciadv_app nologin;
  create role sciadv_worker nologin bypassrls;
  grant sciadv_app, sciadv_worker to sciadv;
  ```

## App de desktop (modo servidor)

1. Feche o SciAdv no servidor: ícone perto do relógio → Sair.
2. Abra `%APPDATA%\SciAdv\config.json` e acrescente a conexão:

   ```json
   { "modo": "servidor", "postgres": "postgres://sciadv:SENHA@127.0.0.1:5432/sciadv" }
   ```

3. Abra o SciAdv. Na abertura, ele aplica as migrações no PostgreSQL e a API passa a usar até 10
   conexões. A demonstração não é criada: o primeiro acesso cria o escritório.

**Os dados do banco embutido não passam sozinhos para o PostgreSQL.** Para trocar com o escritório
já em uso:

1. Faça a exportação completa em Configurações → Exportar dados.
2. Importe os dados no PostgreSQL, com a ajuda do suporte.

## Backup com PostgreSQL

Com PostgreSQL, quem faz o backup do banco é o próprio PostgreSQL. O SciAdv continua copiando os
**documentos** todos os dias para a pasta de backups, e a cópia externa leva os documentos e a chave
dos anexos. Para o banco, agende um `pg_dump` diário, por exemplo pelo Agendador de Tarefas:

```
pg_dump --format=custom --file=D:\Backups\sciadv-%DATE%.dump postgres://sciadv:SENHA@127.0.0.1/sciadv
```

Para restaurar, use `pg_restore --clean --dbname=...`. Faça um teste de restauração uma vez por mês,
num banco separado. Na tela Servidor e dados, o painel de saúde mostra "PostgreSQL". O teste de
restauração e a restauração pela tela ficam desligados nesse modo.

## Aplicar migrações à mão

```
SCIADV_POSTGRES_URL=postgres://sciadv:SENHA@servidor:5432/sciadv node db/scripts/migrar.mjs
```

Só um processo aplica migrações por vez (trava `pg_advisory_lock`). Pode rodar junto com a subida da
API.
