# 0003. Isolamento e sigilo garantidos pelo banco (RLS)

Situação: em vigor.

## Contexto

Na mesma instalação podem conviver vários escritórios: filiais, a versão hospedada e a demonstração. Dentro de um escritório também há restrições:

- processo sigiloso;
- financeiro só para a gestão;
- carteira por área;
- correspondente externo vendo só os processos dele.

Se essas regras ficarem só no código da API, um único `where` esquecido vaza dados.

## Decisão

Toda tabela de escritório tem **Row-Level Security**:

- a política `isolamento_escritorio` compara `escritorio_id` com o contexto da transação (`app.tenant_atual()`);
- políticas **restritivas** por cima: `sigilo_interno`, `so_gestao`, `carteira`, `so_dono`.

A API abre cada pedido com `banco.comEscritorio(ctx, ...)`, que define o escritório e a pessoa e troca para o papel `sciadv_app`, sujeito à RLS. As rotinas do sistema usam `sciadv_worker` (`BYPASSRLS`) por `banco.comoSistema(...)`.

## Consequências

**O que se ganha:**

- **O banco é a última barreira.** Uma consulta mal escrita na API devolve vazio, não os dados de outro escritório.
- **Teste em dois níveis.** `db/tests/verificar-schema.mjs` testa o isolamento direto no banco, e os testes de ponta a ponta testam pela API.

**O que se paga:**

- **Políticas mal feitas custam caro.** Toda consulta passa por elas. Ver o caso da lista de lançamentos em `docs/DESEMPENHO.md`, e o uso de `(select ...)` para a condição ser avaliada uma vez por consulta.
- **Tabela nova precisa de cuidado.** Ela precisa de `enable` e `force row level security`, da política e dos `grant`. Sem isso, a API simplesmente não enxerga a tabela (o erro aparece cedo, nos testes).
- **Operações entre escritórios exigem uma função `SECURITY DEFINER` revisada**, como o login, o portal do cliente e `app.apagar_demonstracao()`.
