# Decisões de arquitetura

Por que o SciAdv é montado como é (backlog 219). Cada decisão tem:

- o contexto;
- o que foi decidido;
- o que se ganha e o que se paga.

Mudou uma decisão? Não apague nem reescreva o arquivo. Crie outro e marque o antigo como "substituída por".

| Nº | Decisão | Situação |
|---|---|---|
| [0001](0001-servidor-no-escritorio.md) | Servidor no próprio escritório, num app de desktop | Em vigor |
| [0002](0002-pglite-e-postgresql.md) | Banco embutido (PGlite), com PostgreSQL como opção | Em vigor |
| [0003](0003-rls-no-banco.md) | Isolamento e sigilo garantidos pelo banco (RLS) | Em vigor |
| [0004](0004-api-separada-da-interface.md) | API separada da interface; só a API fala com o banco | Em vigor |
| [0005](0005-motor-de-prazos-isolado.md) | Motor de prazos isolado, determinístico e testado à parte | Em vigor |
| [0006](0006-dependencias-com-atraso.md) | Dependências só depois de 2 semanas publicadas | Em vigor |
| [0007](0007-migracoes-imutaveis.md) | Migrações imutáveis depois de publicadas | Em vigor |
