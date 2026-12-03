# SciAdv: avaliação e as 100 tarefas

Avaliação de 29/11/2026, versão 0.5 instalada.

## Avaliação franca

O que existe funciona e tem testes. Hoje o SciAdv cobre:

- login;
- processos;
- prazos: cálculo com feriados e recesso, esteira de tarefas e baixa com comprovante;
- tarefas com revisão;
- intimações do DJEN por OAB;
- andamentos do DataJud;
- alertas com escalonamento;
- equipe e senhas.

Ainda **não é um produto que um escritório adote**. Os motivos, em ordem de gravidade:

1. **Cada computador tem o seu próprio banco.** Um escritório de 4 a 35 pessoas precisa que todos vejam os mesmos processos, prazos e tarefas. Hoje, se a Helena e a Luísa instalarem, cada uma vê um escritório diferente. Isso pede um servidor central, na nuvem ou num computador do escritório, e é a base de quase tudo abaixo.
2. **Não existe cliente como cadastro.** O cliente é só um nome dentro do processo. Faltam contatos, documentos, atendimentos e histórico.
3. **Não há dinheiro.** Faltam honorários, contratos, contas a receber, despesas do processo e timesheet. É o que paga o software.
4. **Não há documentos.** Faltam upload, modelos de peças com preenchimento automático e pasta por processo.
5. **A agenda é uma lista de 14 dias**, sem visão de calendário, edição nem conflitos. A do SciLifeSpectrum é muito melhor e dá para portar.
6. **Distribuição.** O instalador não é assinado (o SmartScreen avisa), não se atualiza sozinho e não faz backup.
7. **Fontes de publicações.** Só o DJEN. Faltam os diários estaduais que ainda não migraram e a importação da carteira por OAB.

Legenda: **[SLP]** indica que dá para aproveitar código do SciLifeSpectrum (SLP-Mother).
Prioridade: **P0**, sem isso não serve para um escritório; **P1**, essencial no primeiro mês de uso; **P2**, diferencial.

## Base e infraestrutura

1. ✅ **P0**: banco central do escritório. Modo servidor (um computador do escritório ou nuvem) e modo cliente (os demais apps apontam para ele).
2. ✅ **P0**: primeiro acesso: criar o escritório de verdade (nome, CNPJ, sócio) em vez da demonstração.
3. ✅ **P0**: convite de usuário por e-mail ou código, com primeiro acesso definindo a senha.
4. ✅ **P0**: backup automático diário do banco, com restauração pela tela de configurações.
5. ✅ **P0**: atualização automática do app (electron-updater com as releases do GitHub). (Pronta no app; depende de as releases ficarem acessíveis sem login.)
6. ✅ **P1**: assinatura de código do instalador, para eliminar o aviso do SmartScreen. (Pronta: pfx, Azure Trusted Signing ou serviço na nuvem; falta comprar o certificado, ver docs/ASSINATURA-DE-CODIGO.md.)
7. ✅ **P1**: corrigir a falha "não foi possível desinstalar o app antigo" ao atualizar por cima. (Validar no próximo instalador.)
8. ✅ **P1**: unificar a instalação: remover a 0.3 por máquina e migrar os atalhos. (Validar no próximo instalador.)
9. ✅ **P1**: registro de erros com envio opcional (Sentry ou arquivo para suporte).
10. ✅ **P1**: tela "Sobre", com versão, pasta de dados, logs e botão "abrir pasta".
11. ✅ **P1**: exportação completa dos dados (LGPD e portabilidade) em ZIP.
12. ✅ **P1**: criptografia dos arquivos anexados em repouso. **[SLP]** crypto-vault
13. ✅ **P2**: modo offline com sincronização quando o servidor voltar.
14. ✅ **P2**: versão web (o mesmo Next) para acesso fora do escritório.
15. ✅ **P2**: app de celular para notificações e consulta (PWA). **[SLP]** PWA

## Segurança e acesso

16. ✅ **P0**: perfis de permissão configuráveis (quem vê financeiro, quem exclui, quem dá baixa).
17. ✅ **P1**: autenticação em dois fatores (TOTP).
18. ✅ **P1**: bloqueio por inatividade e encerramento de sessão em outros dispositivos.
19. ✅ **P1**: recuperação de senha pelo sócio administrador.
20. ✅ **P1**: tela de auditoria (quem fez o quê, quando), lendo `audit.*`.
21. ✅ **P2**: login com Google ou Microsoft.
22. ✅ **P2**: política de senha do escritório (tamanho, troca periódica).

## Clientes e contatos

23. ✅ **P0**: cadastro de clientes (PF e PJ): CPF/CNPJ com validação, contatos, endereço e observações.
24. ✅ **P0**: ficha do cliente com processos, prazos, financeiro, documentos e atendimentos.
25. ✅ **P1**: partes contrárias, advogados adversos, peritos e testemunhas como contatos reutilizáveis.
26. ✅ **P1**: busca de CEP automática.
27. ✅ **P1**: registro de atendimentos (ligação, reunião, WhatsApp) com data e responsável.
28. ✅ **P1**: aniversariantes do mês no painel.
29. ✅ **P2**: importar clientes de planilha (CSV ou Excel).
30. ✅ **P2**: conflito de interesses: avisar quando a parte contrária já foi cliente.
31. ✅ **P2**: funil de captação (lead, proposta, contrato fechado).

## Processos

32. ✅ **P0**: importar a carteira por OAB (DJEN e DataJud), sugerindo os processos encontrados.
33. ✅ **P0**: importar processos de planilha.
34. ✅ **P1**: linha do tempo unificada: andamentos, intimações, prazos, tarefas, documentos e notas.
35. ✅ **P1**: notas internas no processo, com menção a colegas (@nome) gerando alerta.
36. ✅ **P1**: etiquetas (tags) e filtros salvos na lista de processos.
37. ✅ **P1**: processos relacionados (recurso, incidente, apenso) ligados entre si.
38. ✅ **P1**: múltiplas partes e polos, com edição na ficha.
39. ✅ **P1**: processo sigiloso interno com lista de quem acessa (o banco já suporta).
40. ✅ **P1**: arquivar ou encerrar o processo, com motivo e resultado (ganho, perdido, acordo).
41. ✅ **P2**: casos (consultivo, administrativo) sem número CNJ.
42. ✅ **P2**: resumo automático dos andamentos com IA.
43. ✅ **P2**: valor provisionado e risco (provável, possível, remoto) para relatório de contingência.

## Intimações e publicações

44. ✅ **P0**: captura por nome do advogado e da sociedade, além da OAB.
45. ✅ **P1**: diários estaduais que ainda não estão no DJEN (fonte complementar).
46. ✅ **P1**: triagem em lote: marcar várias como ciência ou não relacionadas.
47. ✅ **P1**: sugestão automática de prazo pelo teor ("15 dias", "contrarrazões"), já preenchendo o tipo.
48. ✅ **P1**: destaque de intimação com audiência, criando o compromisso na agenda com um clique.
49. ✅ **P1**: contagem de intimações por dia e alerta de captura falhando.
50. ✅ **P2**: leitura do inteiro teor em PDF quando o tribunal disponibiliza.
51. ✅ **P2**: classificação da intimação com IA (decisão, despacho, sentença, audiência).

## Prazos

52. ✅ **P0**: feriados municipais e estaduais por comarca (cadastrados pelo escritório, com fonte; o SciAdv não inventa feriados locais).
53. ✅ **P0**: suspensões de expediente por portaria do tribunal (cadastro rápido e importação).
54. ✅ **P1**: dupla conferência do prazo (quem calculou e quem conferiu).
55. ✅ **P1**: prazos de Juizado e Fazenda com regras próprias, e validação das regras com Legal Ops. (Regras no motor; a validação jurídica com casos reais continua pendente.)
56. ✅ **P1**: tela "Prazos" com filtros (hoje, semana, por responsável, vencidos).
57. ✅ **P1**: reabrir um prazo baixado por engano (gestor, com justificativa).
58. ✅ **P1**: calculadora de prazos avulsa, sem processo.
59. ✅ **P2**: prazos em horas e prazos processuais penais.

## Tarefas

60. ✅ **P1**: quadro kanban arrastável. **[SLP]** focus
61. ✅ **P1**: tarefas recorrentes (toda segunda, todo dia 5).
62. ✅ **P1**: checklist dentro da tarefa.
63. ✅ **P1**: modelos de esteira editáveis pelo escritório (hoje fixos por tipo de prazo).
64. ✅ **P1**: comentários na tarefa, com histórico.
65. ✅ **P2**: cronômetro na tarefa alimentando o timesheet.

## Agenda

66. ✅ **P0**: calendário com visões de dia, semana, mês e ano, eventos sobrepostos lado a lado, linha do "agora" e atalhos de teclado. **[SLP]** CalendarView
67. ✅ **P0**: clicar no horário para criar e clicar no evento para ver, editar ou cancelar. **[SLP]** EventEditorModal
68. ✅ **P0**: prazos fatais e tarefas com data no calendário.
69. ✅ **P1**: aviso de conflito de horário entre participantes. **[SLP]** conflicts.ts
70. ✅ **P1**: lembretes (1 dia antes, 2 horas antes) com som e notificação do Windows. **[SLP]** AlertSoundSelector
71. ✅ **P1**: sincronização com Google Agenda e Outlook. **[SLP]** GoogleSyncWidget
72. ✅ **P1**: compromissos recorrentes. **[SLP]** shiftSeries
73. ✅ **P2**: disponibilidade da equipe para marcar reunião. **[SLP]** availability.ts
74. ✅ **P2**: reserva de salas do escritório.

## Documentos

75. ✅ **P0**: anexar documentos ao processo e ao cliente, com pasta, versão e visualização de PDF.
76. ✅ **P1**: modelos de peças e contratos com campos automáticos ({{cliente.nome}}, {{processo.numero}}).
77. ✅ **P1**: geração de procuração e contrato de honorários a partir do cliente.
78. ✅ **P1**: busca dentro dos documentos (texto do PDF).
79. ✅ **P2**: assinatura eletrônica dos contratos.
80. ✅ **P2**: OCR de documentos digitalizados.

## Financeiro

81. ✅ **P0**: contratos de honorários (fixo, êxito, mensal, por ato) vinculados ao cliente e ao processo.
82. ✅ **P0**: contas a receber com parcelas, vencimento, baixa e inadimplência.
83. ✅ **P1**: despesas do processo (custas, cópias, deslocamento) reembolsáveis pelo cliente.
84. ✅ **P1**: contas a pagar do escritório e fluxo de caixa.
85. ✅ **P1**: timesheet por advogado, cliente e processo.
86. ✅ **P1**: recibo e relatório de prestação de contas em PDF.
87. ✅ **P2**: emissão de boleto e PIX por integração (Asaas, Inter etc.).
88. ✅ **P2**: divisão de honorários entre sócios e correspondentes.
89. ✅ **P2**: nota fiscal de serviço.

## Comunicação e alertas

90. ✅ **P0**: notificação do Windows para alerta crítico, mesmo com o app minimizado (bandeja do sistema).
91. ✅ **P1**: e-mail diário com os prazos do dia para cada responsável.
92. ✅ **P1**: WhatsApp para o cliente com o andamento traduzido em linguagem simples.
93. ✅ **P1**: preferências de alerta por usuário (o que recebe, por qual canal, horário de silêncio).
94. ✅ **P2**: portal do cliente para acompanhar o processo.

## Relatórios e painel

95. ✅ **P1**: painel do sócio: produtividade por advogado, prazos cumpridos no prazo e carteira por área.
96. ✅ **P1**: relatório de processos por cliente (PDF e Excel).
97. ✅ **P1**: relatório financeiro mensal (recebido, a receber, inadimplência).
98. ✅ **P2**: indicadores de êxito por área, vara e juiz.

## Qualidade e uso

99. ✅ **P1**: tema claro, além do escuro, e tamanho de fonte ajustável.
100. ✅ **P1**: tour de primeiro uso e ajuda contextual em cada tela.

## Ordem sugerida

1. **Agenda** (66–68). É rápida, porque o código do SciLifeSpectrum já existe. **Começa agora.**
2. **Clientes** (23–24) e **documentos** (75).
3. **Banco central** (1–3), **backup** (4) e **atualização automática** (5). Este é o passo que transforma o app em ferramenta de equipe.
4. **Financeiro** (81–82).
5. **Notificações do Windows** (90) e **e-mail diário** (91).
