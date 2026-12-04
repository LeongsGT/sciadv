# Desempenho com dados de um escritório médio

Backlog 106 e 107. Medido em 04/12/2026, Node 26, banco embutido (PGlite), no computador de desenvolvimento.

## Como medir de novo

```powershell
pnpm --filter @sciadv/api medir
```

O comando sobe a API com o banco embutido em memória, carrega `apps/api/test/desempenho/volume.sql` e mede as telas e a carga. O resultado vai para `apps/api/test/desempenho/resultado.json`.

O volume carregado:

| Dado | Quantidade |
|---|---|
| Pessoas | 5.000 |
| Processos | 5.000 |
| Andamentos | 50.000 |
| Prazos | 3.000 |
| Tarefas | 3.000 |
| Lançamentos financeiros | 10.000 |
| Apontamentos de horas | 6.000 |

## 106: tempo de resposta das telas

Cada tela foi pedida 5 vezes. Os tempos são da API, em milissegundos.

| Tela | Mediana | Máximo |
|---|---:|---:|
| Meu dia | 59 | 82 |
| Processos (lista) | 36 | 42 |
| Processos (busca) | 51 | 54 |
| Ficha do processo | 155 | 247 |
| Linha do tempo | 18 | 26 |
| Prazos abertos | 33 | 38 |
| Prazos por pessoa | 54 | 59 |
| Tarefas (todas) | 69 | 113 |
| Agenda (2 semanas) | 52 | 68 |
| Clientes | 71 | 78 |
| Ficha do cliente | 124 | 135 |
| Financeiro (resumo) | 394 | 437 |
| Financeiro (a receber) | 251 | 264 |
| DRE do ano | 80 | 138 |
| Fluxo projetado | 132 | 134 |
| Relatório de processos | 263 | 319 |
| Produtividade | 65 | 69 |
| Modo apresentação | 261 | 325 |

Todas as telas ficaram abaixo de meio segundo.

A medição achou um gargalo, já corrigido:

- **Causa.** A lista de lançamentos ("a receber") juntava os processos com `left join`. Com a política de acesso por linha, o banco comparava cada lançamento com cada processo (16 milhões de linhas descartadas).
- **Correção.** O número do processo passou a vir de uma subconsulta.
- **Efeito.** A tela foi de 1.114 ms para 251 ms.

A migração 0053 também criou dois índices que faltavam:

- `repasses(pagamento_id)`;
- `extrato_itens(lancamento_id)`.

## 107: carga com 20 pessoas ao mesmo tempo

Teste: 20 pessoas simuladas por 60 segundos.

- Cada pessoa alterna leituras de listas, aberturas de fichas e gravações (tarefas e apontamentos).
- Banco embutido: uma conexão só, e as consultas entram em fila.

| Medida | Valor |
|---|---:|
| Pedidos | 801 (13,4 por segundo) |
| Erros | 0 |
| Mediana | 105 ms |
| 95% abaixo de | 725 ms |
| Pior pedido | 1.434 ms |
| Leituras de lista (488): mediana / 95% | 59 / 525 ms |
| Fichas (240): mediana / 95% | 194 / 975 ms |
| Gravações (73): mediana / 95% | 9 / 565 ms |

**Onde trava:** o banco embutido atende uma consulta por vez. Com 20 pessoas ativas ao mesmo tempo, os tempos de cauda passam a ser de fila, não de consulta lenta: 95% dos pedidos abaixo de 0,75 s e nenhum erro. Esse é o limite prático do banco embutido.

Para escritórios com mais de cerca de 20 pessoas usando ao mesmo tempo, use o PostgreSQL. O passo a passo está em `docs/POSTGRES.md`. Lá as consultas rodam em paralelo.
