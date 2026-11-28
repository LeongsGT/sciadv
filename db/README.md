# Banco de dados do SciAdv (MVP)

PostgreSQL 16+ com isolamento por escritório via Row-Level Security. Cobre os módulos M1 a M8 do PRD do MVP.

```
db/
  migrations/   0001 a 0012, aplicadas em ordem
  seeds/        tribunais, tipos de prazo globais, feriados nacionais 2026–2027
  dev/          demo.sql: escritório de demonstração (só desenvolvimento)
  scripts/      aplicar.mjs e servidor-dev.mjs (pnpm db:dev, porta 5433)
  tests/        verificar-schema.mjs: aplica tudo num Postgres em memória e testa as garantias
```

Para verificar: `pnpm db:verificar` na raiz. São 32 verificações rodando no PGlite (Postgres 17 em WASM); não precisa de Docker.

## Schemas

| Schema | Conteúdo | Quem acessa |
| --- | --- | --- |
| `ref` | Tribunais, comarcas, órgãos, calendário forense | Leitura pela API e pelos workers; escrita só por migração |
| `ingest` | Capturas brutas, publicações e movimentações deduplicadas, saúde das fontes | Só workers |
| `app` | Tudo que é do escritório: usuários, processos, intimações, prazos, tarefas, agenda, alertas | API (com RLS) e workers |
| `auth` | Senhas, 2FA, identidades Google/Microsoft | Ninguém direto; a API chama 2 funções `SECURITY DEFINER` |
| `audit` | Trilha de auditoria imutável | Inserção só por trigger; leitura por sócio e coordenador |

## Modelo principal

```mermaid
erDiagram
  escritorios ||--o{ usuarios : tem
  escritorios ||--o{ oabs : monitora
  escritorios ||--o{ processos : tem
  processos ||--o{ processo_partes : tem
  processos ||--o{ processo_acessos : "sigilo interno"
  processos ||--o{ andamentos : timeline
  processos ||--o{ documentos : anexos
  publicacoes ||--o{ intimacoes : "copiada por escritório"
  movimentacoes ||--o{ andamentos : "copiada por escritório"
  intimacoes |o--o{ prazos : origina
  processos ||--o{ prazos : tem
  tipos_prazo |o--o{ prazos : classifica
  prazos ||--o{ prazo_marcos : "D-4 D-2 D-1"
  documentos |o--o| prazos : comprovante
  prazos |o--o{ esteiras : dispara
  esteira_modelos ||--o{ esteira_modelo_etapas : define
  esteiras ||--o{ tarefas : etapas
  tarefas |o--o{ tarefas : "depende de"
  tarefas ||--o{ comentarios : tem
  processos ||--o{ eventos : agenda
  eventos ||--o{ evento_participantes : tem
  usuarios ||--o{ alertas : recebe
  alertas ||--o{ alerta_entregas : canais
  calendario_eventos }o--|| tribunais : abrange
```

`publicacoes`, `movimentacoes` e `processos_monitorados` ficam em `ingest` e são compartilhadas: se dois escritórios (autor e réu) monitoram o mesmo processo, ele é consultado na fonte uma vez só. Depois o worker copia a publicação para `app.intimacoes` de cada escritório, já com o teor. Assim a API lê tudo sob RLS e nunca acessa `ingest`.

## Como a API usa o banco

Cada requisição abre uma transação e define o contexto antes de qualquer consulta:

```sql
select set_config('app.tenant_id', $1, true),   -- escritório do token
       set_config('app.user_id',   $2, true),   -- usuário do token
       set_config('app.ip',        $3, true);
```

O `true` limita os valores à transação, o que funciona com PgBouncer em modo transaction. Sem `app.tenant_id`, nenhuma tabela de `app` devolve linhas.

Papéis de banco:

- **`sciadv_app`** (API): sujeito a RLS em todas as tabelas. Não pode apagar prazos, intimações nem andamentos (eles são cancelados ou arquivados). Não lê `auth` nem `ingest`.
- **`sciadv_worker`** (captura, fan-out, alertas, escalonamento): tem `BYPASSRLS` porque trabalha entre escritórios. Usa uma credencial separada, que nunca vai para a API.

## Garantias que ficam no banco

A maior parte das permissões por papel (o que o estagiário pode fazer etc.) fica na API. O banco garante o que não pode falhar mesmo com bug na aplicação:

| Garantia | Onde | Requisito |
| --- | --- | --- |
| Um escritório nunca lê nem grava dados de outro | Política `isolamento_escritorio` em todas as tabelas de `app`, com `FORCE ROW LEVEL SECURITY`; FKs compostas `(escritorio_id, id)` impedem referências cruzadas | RNF-03 |
| Processo sigiloso e tudo que pende dele só aparecem para os designados | Política `RESTRICTIVE` `sigilo_interno` em `processos` e em 11 tabelas filhas | RF-M3.6 |
| Prazo só vira "cumprido" com comprovante de protocolo do mesmo processo | Trigger `prazos_trava_evidencia` + CHECKs | RF-M5.7 |
| Baixa sem comprovante e reabertura só por sócio ou coordenador, com justificativa | Mesmo trigger; o papel é lido de `app.usuarios`, nunca enviado pela API | RF-M5.7 |
| Vencimento diferente do calculado exige justificativa | CHECK em `prazos` | RF-M5.5 |
| Auditoria de prazos, marcos, tarefas, usuários, acessos, OABs e triagem | Trigger `audit.registrar`; `audit.logs` recusa UPDATE, DELETE e TRUNCATE | RNF-05 |
| Concluir uma etapa libera a próxima da esteira | Trigger `tarefas_liberar_etapa` | RF-M6.3 |
| Alerta crítico não pode ser desligado | CHECK em `preferencias_alerta` | RF-M8.2 |
| Número CNJ sempre válido (dígito verificador módulo 97) | Domínio `app.numero_cnj` | RF-M2.2 |

## Decisões de modelagem

- **O cálculo de prazos fica na aplicação, não no banco.** O motor é uma biblioteca TypeScript testada com a suíte de casos de Legal Ops. O banco guarda o resultado (`vencimento_calculado`), a data em vigor (`data_vencimento`), a `memoria_calculo` em JSON e a `versao_motor`. `ref.eventos_aplicaveis()` entrega ao motor os feriados e suspensões de um tribunal e comarca.
- **Recálculo (RF-M5.8):** quando entra uma suspensão nova em `ref.calendario_eventos`, o worker procura prazos `aberto` cujo intervalo `data_inicio_contagem`–`data_vencimento` cruza o período, recalcula e preenche `recalculado_em`.
- **Marcar um processo como sigiloso** exige inserir o acesso do usuário em `app.processo_acessos` antes de ligar `sigiloso_interno`. Do contrário, a própria atualização é recusada, porque o usuário deixaria de ver a linha.
- **Cadastro de escritório:** a API gera o uuid, define `app.tenant_id` com ele, insere o escritório e o primeiro usuário e chama `app.semear_escritorio()`, que cria os 6 modelos de esteira.
- **Login** acontece antes de existir tenant. Por isso `auth.dados_login(email)` e `auth.usuario_por_identidade(provedor, sujeito)` são `SECURITY DEFINER` e devolvem só o necessário.
- **Segredos** (refresh token do Google, segredo TOTP) são gravados já cifrados pela aplicação com chave do KMS (`bytea`). O banco nunca vê o valor em claro.
- **No MVP, cada e-mail pertence a um único escritório** (índice único em `lower(email)`). Um usuário em vários escritórios exigirá uma tabela de vínculo.

## Pendências antes do piloto

- [ ] Legal Ops validar `seeds/0002_tipos_prazo.sql` e `seeds/0003_calendario_nacional.sql` (todos com `verificado_por` vazio).
- [ ] Cadastrar feriados estaduais, municipais, Carnaval e Corpus Christi por tribunal das comarcas dos pilotos.
- [ ] Preencher `ref.tribunais.sistema` depois do teste de cobertura dos provedores.
- [ ] Escolher a ferramenta de migração da API (ex.: node-pg-migrate) e aplicar estes arquivos com ela; hoje `db/scripts/aplicar.mjs` só serve para PGlite.
- [ ] Rodar a mesma verificação contra o PostgreSQL gerenciado (RDS/Aurora) com os papéis de login reais.
