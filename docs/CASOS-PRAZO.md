# Casos de referência do cálculo de prazos

Backlog 109. Cada caso abaixo foi calculado à mão, dia a dia, e o motor (`packages/prazos`, versão 0.2.0) chega exatamente nas mesmas datas: o teste `packages/prazos/test/casos.test.ts` confere isso a cada mudança.

Falta a conferência de um advogado. Para cada caso, confirme a data de vencimento ou anote a correta. Quando um caso for conferido, preencha `conferidoPor` (nome, OAB e data) em `packages/prazos/test/casos/referencia.json`; se a data mudar, o caso muda e o motor é corrigido até o teste passar.

Calendário usado: feriados nacionais de 2026 e 2027, Carnaval tratado como dia sem expediente, recesso de 20/12 a 20/01 (CPC, art. 220; CLT, art. 775-A). Feriados locais e pontos facultativos de cada tribunal entram pelo calendário do tribunal no sistema.

| Caso | Situação | Rito | Prazo | Disponibilização / intimação | Publicação | Início | Vencimento | Conta | Conferido por |
|---|---|---|---|---|---|---|---|---|---|
| C01 | Comum, 15 dias úteis, sem feriado | Comum (CPC) | 15 úteis | disp. 02/03/2026 | 03/03/2026 | 04/03/2026 | **24/03/2026** | Disponibilizado seg 02/03; publicado ter 03/03; conta de qua 04/03; 15º dia útil ter 24/03. |  |
| C02 | Comum, 15 dias úteis, Sexta-feira Santa e Tiradentes no caminho | Comum (CPC) | 15 úteis | disp. 01/04/2026 | 02/04/2026 | 06/04/2026 | **27/04/2026** | Disponibilizado qua 01/04; publicado qui 02/04; sex 03/04 é feriado, conta de seg 06/04; pula 21/04; 15º dia útil seg 27/04. |  |
| C03 | Disponibilização na véspera de feriado | Comum (CPC) | 5 úteis | disp. 30/04/2026 | 04/05/2026 | 05/05/2026 | **11/05/2026** | Disponibilizado qui 30/04; sex 01/05 é feriado, publicado seg 04/05; conta de ter 05/05; 5º dia útil seg 11/05. |  |
| C04 | Disponibilização na sexta antes de feriado na segunda | Comum (CPC) | 5 úteis | disp. 04/09/2026 | 08/09/2026 | 09/09/2026 | **15/09/2026** | Disponibilizado sex 04/09; seg 07/09 é feriado, publicado ter 08/09; conta de qua 09/09; 5º dia útil ter 15/09. |  |
| C05 | Consciência Negra (feriado nacional desde 2024) no meio do prazo | Comum (CPC) | 5 úteis | disp. 17/11/2026 | 18/11/2026 | 19/11/2026 | **26/11/2026** | Disponibilizado ter 17/11; publicado qua 18/11; conta de qui 19/11; pula sex 20/11; 5º dia útil qui 26/11. |  |
| C06 | Em dobro (Fazenda, Defensoria, MP: CPC arts. 180, 183, 186) | Comum (CPC) | 15 úteis em dobro | disp. 03/08/2026 | 04/08/2026 | 05/08/2026 | **16/09/2026** | Disponibilizado seg 03/08; publicado ter 04/08; conta de qua 05/08; 15 × 2 = 30 dias úteis, pulando 07/09; 30º dia útil qua 16/09. |  |
| C07 | Dias corridos com vencimento em feriado | Comum (CPC) | 10 corridos | intim. 25/05/2026 | 25/05/2026 | 26/05/2026 | **05/06/2026** | Publicado seg 25/05; conta de ter 26/05; 10º dia corrido qui 04/06 (Corpus Christi); prorroga para sex 05/06. |  |
| C08 | Dias corridos terminando no domingo antes de feriado | Comum (CPC) | 7 corridos | intim. 23/10/2026 | 23/10/2026 | 26/10/2026 | **03/11/2026** | Publicado sex 23/10; conta de seg 26/10; 7º dia corrido dom 01/11; seg 02/11 é Finados; prorroga para ter 03/11. |  |
| C09 | Comum, prazo atravessando o recesso | Comum (CPC) | 15 úteis | disp. 15/12/2026 | 16/12/2026 | 17/12/2026 | **10/02/2027** | Disponibilizado ter 15/12; publicado qua 16/12; conta qui 17/12 e sex 18/12 (2); suspenso de 20/12 a 20/01; retoma qui 21/01; pula o Carnaval 08 e 09/02/2027; 15º dia útil qua 10/02/2027. |  |
| C10 | Publicação na véspera do recesso: começa em 21/01 | Comum (CPC) | 5 úteis | disp. 17/12/2026 | 18/12/2026 | 21/01/2027 | **27/01/2027** | Disponibilizado qui 17/12; publicado sex 18/12; 21/12 em diante está suspenso; conta de qui 21/01/2027; 5º dia útil qua 27/01/2027. |  |
| C11 | Indisponibilidade do sistema no dia do vencimento | Comum (CPC) | 15 úteis | disp. 02/03/2026 | 03/03/2026 | 04/03/2026 | **25/03/2026** | Mesmo prazo do C01 (vence ter 24/03), mas o PJe ficou fora do ar em 24/03; prorroga para qua 25/03 (Lei 11.419/06, art. 10, § 2º). |  |
| C12 | Trabalhista, 8 dias úteis atravessando o recesso (CLT, art. 775-A) | Trabalhista | 8 úteis | disp. 15/12/2026 | 16/12/2026 | 17/12/2026 | **28/01/2027** | Disponibilizado ter 15/12; publicado qua 16/12; conta 17/12 e 18/12 (2); suspenso até 20/01; retoma qui 21/01; 8º dia útil qui 28/01/2027. |  |
| C13 | Juizado Especial, 10 dias úteis, dobro pedido é recusado | Juizado Especial | 10 úteis em dobro | disp. 05/10/2026 | 06/10/2026 | 07/10/2026 | **21/10/2026** | Disponibilizado seg 05/10; publicado ter 06/10; conta de qua 07/10; pula 12/10; 10º dia útil qua 21/10. O dobro não se aplica (Lei 9.099/95) e o motor avisa. |  |
| C14 | Juizado da Fazenda Pública: sem dobro nem para a Fazenda | Juizado da Fazenda | 10 úteis em dobro | disp. 03/08/2026 | 04/08/2026 | 05/08/2026 | **18/08/2026** | Disponibilizado seg 03/08; publicado ter 04/08; conta de qua 05/08; 10 dias úteis sem dobro; 10º dia útil ter 18/08. |  |
| C15 | Penal, intimação na sexta: começa na segunda (Súmula 310/STF) | Penal | 5 corridos | intim. 06/03/2026 | 06/03/2026 | 09/03/2026 | **13/03/2026** | Intimado sex 06/03; conta de seg 09/03; 5 dias corridos: 09 a 13/03; vence sex 13/03. |  |
| C16 | Penal: o recesso não suspende, mas o vencimento no recesso vai para o primeiro dia útil | Penal | 5 corridos | intim. 16/12/2026 | 16/12/2026 | 17/12/2026 | **21/01/2027** | Intimado qua 16/12; conta de qui 17/12; 5º dia corrido seg 21/12, já no recesso (sem expediente); vai para qui 21/01/2027. |  |
| C17 | Penal: prazo que corre inteiro dentro do recesso | Penal | 10 corridos | intim. 18/12/2026 | 18/12/2026 | 21/12/2026 | **21/01/2027** | Intimado sex 18/12; conta de seg 21/12 (dia útil no calendário, o recesso não suspende); 10 dias corridos: 21 a 30/12; vence qua 30/12, no recesso; vai para qui 21/01/2027. |  |
| C18 | Carnaval: disponibilização na sexta antes | Comum (CPC) | 5 úteis | disp. 13/02/2026 | 18/02/2026 | 19/02/2026 | **25/02/2026** | Disponibilizado sex 13/02; seg 16 e ter 17/02 são Carnaval; publicado qua 18/02; conta de qui 19/02; 5º dia útil qua 25/02. |  |

## Pontos que mais pedem o olho do advogado

- **C07 e C08**: prazo em dias corridos que começa no primeiro dia útil após a publicação (CPC, art. 224, § 3º) e vencimento prorrogado quando cai em dia sem expediente.
- **C11**: indisponibilidade do sistema no dia do vencimento prorroga para o dia útil seguinte (Lei 11.419/06, art. 10, § 2º). Na prática depende da certidão de indisponibilidade do tribunal.
- **C16 e C17**: no penal, o recesso não suspende o prazo (CPP, art. 798), mas o vencimento que cai no recesso vai para o primeiro dia útil depois dele. Confirme se é esse o entendimento seguido no foro do escritório.
- **C18**: Carnaval tratado como dia sem expediente. Quarta-feira de Cinzas conta como dia útil (expediente à tarde); se o tribunal decretar ponto facultativo o dia todo, ele precisa entrar no calendário do tribunal.
